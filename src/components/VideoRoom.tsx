"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { RECORD_PROMPT_MINUTES } from "@/lib/booking-rules";
import type Meeting from "@cloudflare/realtimekit";
import type { RTKParticipant } from "@cloudflare/realtimekit";

// 1:1 video call on Cloudflare RealtimeKit (lib/realtime.ts): the site gives each of them a pass to the session's
// meeting (api/rooms/[id]/join), and Cloudflare carries their video and sound, so calls connect on any network.
// The artist does a complete look on their own face while the learner watches and asks questions, so the artist's camera
// fills the screen for both of them and the other camera sits in a corner. The call doesn't end itself at the booked
// time: the artist finishes the look however long it takes, and isn't paid more for it (the user, 2026-12-15), with a
// notice five minutes before the booked end and another at it. It ends when either of them presses Leave and ends it
// (the user, 2026-12-19: "the call is open when one person joins and ends when either deliberately leaves";
// api/rooms/[id]/leave), once it has started and the other person has been in the room, or their minutes to join are
// over: before that, Leave only steps out, and they can come back in. A dropped connection isn't leaving: past the booked
// end it's over once the artist has been gone REJOIN_MINUTES (the site says so when the room checks in,
// api/rooms/[id]/signal, every few seconds).
// Cloudflare records the call in its cloud (api/rooms/[id]/recording), the artist large and the learner smaller, both
// voices, from when the artist presses Start recording until they press Stop recording, leave, or the session is over
// (the user, 2026-12-18: "a button that the artist can click to start recording and to end the recording so its not
// indefinite"). The call carries on after Stop, and Start again records another part. Until the artist first presses
// Start, a reminder shows once it's time: both of them are here, or the learner isn't coming. A learner who said they
// can't make it, or isn't there when the minutes to join are up, gets it as a recording (the user, 2026-12-13): the artist
// records the look on their own, and the learner can't come in after that (the user, 2026-12-19: "locked for both").
// Nothing recorded for them counts as neither
// joining (lib/bookings.ts); both there with nothing recorded, the learner can report it (the user, 2026-12-18). The
// learner sees whether it's recording now.
// The artist is also asked in a pop-up, while it isn't recording (the user, 2026-12-19): when the learner joins, or right
// away when the artist joins and the learner is already there; again every time they're both back after either one
// dropped out (each part is then joined into one video, worker/video-worker.ts); and, for a learner who isn't here,
// RECORD_PROMPT_MINUTES after the start, to record the look for them instead. A learner who said they can't make it: at
// the start time. The pop-up has the Start recording button in it.

type Join = {
  role: "expert" | "learner";
  otherName: string;
  /** The other person's account: their video is theirs in the meeting. */
  otherId: string;
  startsAt: string;
  endsAt: string;
  /** When the minutes to join are up. */
  graceEndsAt: string;
  /** The learner said they can't make it. */
  learnerAway: boolean;
  /** The learner had joined before (this time or an earlier one). */
  learnerJoined: boolean;
  /** Both agreed to it being recorded. */
  recording: boolean;
  /** It's being recorded now. */
  recordingNow: boolean;
  /** Something of it was recorded before this visit. */
  recordedBefore: boolean;
  /** Whether pressing Leave now ends the session for both of them (lib/bookings.ts leaveEnds). */
  leaveEnds: boolean;
  /** This person's pass to the meeting. */
  pass: string;
};

/** A time of day in this person's clock: "10:15 AM". */
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** When the five-minute notice shows. */
const WARN_MS = 5 * 60_000;
/** How often the room checks in with the site. */
const CHECK_IN_MS = 5000;
/** How soon the artist's room asks again for a recording that didn't start. */
const RETRY_RECORDING_MS = 10_000;
/** After Stop recording, how long the room trusts it over a check-in that still says it's going (Cloudflare finishing). */
const STOP_SETTLE_MS = 30_000;
/** What Cloudflare's call package says when a camera or microphone can't be used. */
const BLOCKED = new Set(["DENIED", "SYSTEM_DENIED", "COULD_NOT_START", "NO_DEVICES_AVAILABLE", "CANCELED"]);
/** How long the camera and microphone have to start before the room says they can't be used. */
const MEDIA_WAIT_MS = 8000;

/** A countdown's time: "4:05", or "1:04:05" from an hour. */
function clock(ms: number) {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** Shown when the artist stops a recording; taken down when they start recording again. */
const STOPPED_NOTICE = "Recording stopped. It’ll be on the session page shortly. Press Start recording to record more.";

export function VideoRoom({ bookingId, backHref }: { bookingId: string; backHref: string }) {
  const localVideo = useRef<HTMLVideoElement>(null);
  const remoteVideo = useRef<HTMLVideoElement>(null);
  const meeting = useRef<Meeting | null>(null);
  const info = useRef<Join | null>(null);
  // The other person is in the meeting now, and has been since this page opened.
  const otherHere = useRef(false);
  // Their connection to the meeting: a new one is them back after dropping out. A reload can bring the new one in before
  // the old one has gone, so they may never be seen away.
  const otherConn = useRef<string | null>(null);
  const seenOther = useRef(false);
  const recordingRef = useRef(false);
  // The artist pressed Start recording and hasn't pressed Stop since: their room keeps it going, asking again if it didn't
  // start or stopped by itself. Each press counts up `recPress`, so an answer to an earlier ask or check-in doesn't undo it.
  const wantRecording = useRef(false);
  const recPress = useRef(0);
  const stoppedAt = useRef(0);
  const lastAsked = useRef(0);
  // Something was recorded during this visit: the pop-up when they're both back says to carry on.
  const recordedOnce = useRef(false);
  const promptBox = useRef<HTMLDialogElement>(null);
  // Leave asks first when it ends the session for both (the site says whether it would, as the room checks in), and while
  // it's ending, this room doesn't take Cloudflare closing the meeting for the other person ending it.
  const leaveBox = useRef<HTMLDialogElement>(null);
  const ending = useRef(false);

  const [phase, setPhase] = useState<"setup" | "waiting" | "connected" | "ended" | "error">("setup");
  const [error, setError] = useState<string | null>(null);
  const [joinInfo, setJoinInfo] = useState<Join | null>(null);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [otherCamOn, setOtherCamOn] = useState(true);
  // In the meeting, so the microphone and camera buttons work.
  const [inCall, setInCall] = useState(false);
  const [recording, setRecordingState] = useState(false);
  // Anything of the session recorded yet, this visit or an earlier one: the artist's reminder goes once they've started
  // it, and the end screen says a recording is coming only if there is one.
  const [everRecorded, setEverRecorded] = useState(false);
  // The artist's button while a press is on its way, and what went wrong if it didn't work.
  const [recBusy, setRecBusy] = useState<"starting" | "stopping" | null>(null);
  const [recError, setRecError] = useState("");
  const [remaining, setRemaining] = useState<string>("");
  const [notice, setNotice] = useState("");
  // The browser didn't let the other person's sound play by itself: a tap turns it on.
  const [soundBlocked, setSoundBlocked] = useState(false);
  // How the call ended: they stepped out (and can come back in), they ended it for both ("ended"), or it's over: the
  // other person ended it (`endedBy`, 'artist' or 'learner'), or its time ran out.
  // How the call ended, and when (`at`), to say whether they can still come back in (the minutes to join).
  const [ended, setEnded] = useState<{ by: "leaving" | "ended" | "over"; endedBy?: string | null; at?: number }>({ by: "leaving" });
  // Pressing Leave now ends the session for both, and the box asking them to say so is open, or is being answered.
  const [leaveEndsNow, setLeaveEndsNow] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [leaveBusy, setLeaveBusy] = useState(false);
  // Too late to come in (a learner the artist is recording it for): the error says so, with the way back to the session.
  const [errorLate, setErrorLate] = useState(false);
  // The other person has been in the call during this visit (seenOther, for what's shown).
  const [sawOther, setSawOther] = useState(false);
  // Stops checking in with the room once this person has left it, so they no longer count as being there.
  const stopPolling = useRef<() => void>(() => {});
  // Time for the artist to record the look on their own, for a learner who isn't coming: they cancelled (from the start
  // time), or didn't join within the minutes to join.
  const [recordDue, setRecordDue] = useState(false);
  // The artist's pop-up asking them to press Start recording: both here for the first time, both back after a drop
  // with something already recorded, the learner not here RECORD_PROMPT_MINUTES in, or the learner cancelled.
  const [prompt, setPrompt] = useState<"first" | "again" | "missing" | "away" | null>(null);

  const setRecording = useCallback((on: boolean) => {
    recordingRef.current = on;
    setRecordingState(on);
    if (on) {
      recordedOnce.current = true;
      setEverRecorded(true);
      // Recording now (from the pop-up or the button above): nothing to ask.
      setPrompt(null);
    }
  }, []);

  /**
   * The artist's room asks for the recording while the artist wants it going and it isn't: it didn't start, or stopped
   * by itself. At most every RETRY_RECORDING_MS.
   */
  const askRecording = useCallback(async () => {
    const j = info.current;
    if (!j || j.role !== "expert" || !j.recording || !wantRecording.current || recordingRef.current) return;
    if (Date.now() - lastAsked.current < RETRY_RECORDING_MS) return;
    lastAsked.current = Date.now();
    const press = recPress.current;
    const r = await fetch(`/api/rooms/${bookingId}/recording`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "start" }),
    }).catch(() => null);
    const body = (await r?.json().catch(() => null)) as { recording?: boolean } | null;
    // They pressed Stop meanwhile: this answer is out of date.
    if (press !== recPress.current) return;
    const on = !!body?.recording;
    setRecording(on);
    setRecError(on ? "" : "The recording didn’t start. We’re trying again.");
    // Recording again: "Recording stopped" is no longer true (other notices, such as the time being up, stay).
    if (on) setNotice((n) => (n === STOPPED_NOTICE ? "" : n));
  }, [bookingId, setRecording]);

  /** The artist's Start recording: recorded from now until they press Stop, leave, or the session is over. */
  const startRecording = useCallback(async () => {
    wantRecording.current = true;
    recPress.current += 1;
    lastAsked.current = 0;
    setRecBusy("starting");
    await askRecording();
    setRecBusy(null);
  }, [askRecording]);

  /** The artist's Stop recording: the call carries on, and Start records another part. */
  const stopRecording = useCallback(async () => {
    wantRecording.current = false;
    recPress.current += 1;
    const press = recPress.current;
    setRecBusy("stopping");
    setRecError("");
    const r = await fetch(`/api/rooms/${bookingId}/recording`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "stop" }),
    }).catch(() => null);
    setRecBusy(null);
    if (press !== recPress.current) return;
    if (!r?.ok) {
      setRecError("The recording didn’t stop. Press Stop recording again.");
      return;
    }
    stoppedAt.current = Date.now();
    setRecording(false);
    setNotice(STOPPED_NOTICE);
  }, [bookingId, setRecording]);

  /** Shows the other person's camera and plays their voice, as they are now in the meeting. */
  const showOther = useCallback((p: RTKParticipant | null) => {
    const el = remoteVideo.current;
    if (!el) return;
    if (!p) {
      el.srcObject = null;
      return;
    }
    const tracks = [p.videoEnabled ? p.videoTrack : null, p.audioEnabled ? p.audioTrack : null].filter((t): t is MediaStreamTrack => !!t);
    const now = el.srcObject instanceof MediaStream ? el.srcObject.getTracks() : [];
    if (tracks.length !== now.length || tracks.some((t) => !now.includes(t))) el.srcObject = tracks.length ? new MediaStream(tracks) : null;
    setOtherCamOn(p.videoEnabled);
    void el.play().catch((err: Error) => {
      // The browser won't play their sound until this person taps something: their picture plays muted until then.
      if (err.name !== "NotAllowedError" || el.muted) return;
      el.muted = true;
      setSoundBlocked(true);
      void el.play().catch(() => {});
    });
  }, []);

  // Leaving, ending it, or the session is over: the artist's room stops the recording, and stops checking in with the room.
  const endCall = useCallback(
    (by: "leaving" | "ended" | "over", endedBy?: string | null) => {
      stopPolling.current();
      wantRecording.current = false;
      const j = info.current;
      if (j?.role === "expert" && recordingRef.current) {
        void fetch(`/api/rooms/${bookingId}/recording`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "stop" }),
          keepalive: true,
        }).catch(() => {});
      }
      setRecording(false);
      void meeting.current?.leave().catch(() => {});
      meeting.current = null;
      setInCall(false);
      setConfirmLeave(false);
      setEnded({ by, endedBy, at: Date.now() });
      setPhase("ended");
    },
    [bookingId, setRecording],
  );

  /**
   * Leave, said yes to in the box when it ends the session for both: the site ends it (api/rooms/[id]/leave), and the
   * other person's room sees it's over. If the site says it didn't end (they can still come back in), it's stepping out.
   */
  const endForBoth = useCallback(async () => {
    ending.current = true;
    setLeaveBusy(true);
    const r = await fetch(`/api/rooms/${bookingId}/leave`, { method: "POST" }).catch(() => null);
    const body = (await r?.json().catch(() => null)) as { ended?: boolean } | null;
    setLeaveBusy(false);
    endCall(body?.ended ? "ended" : "leaving");
  }, [bookingId, endCall]);

  // Join + meeting + checking in. Written to survive being mounted twice (React dev mode, reconnects): every await checks
  // whether this mount has already been torn down.
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let mine: Meeting | null = null;
    stopPolling.current = () => {
      stopped = true;
      clearTimeout(timer);
    };

    (async () => {
      const res = await fetch(`/api/rooms/${bookingId}/join`, { method: "POST" }).catch(() => null);
      if (stopped) return;
      if (!res?.ok) {
        const body = await res?.json().catch(() => ({}));
        setError(body?.error ?? "We couldn’t open this session. Reload this page to try again.");
        setErrorLate(!!body?.late);
        setPhase("error");
        return;
      }
      const j: Join = await res.json();
      if (stopped) return;
      info.current = j;
      setJoinInfo(j);
      setLeaveEndsNow(!!j.leaveEnds);
      // Already going (the artist is back after a dropped call, say): they'd started it, so their room keeps it going.
      wantRecording.current = j.role === "expert" && j.recordingNow;
      setRecording(j.recordingNow);
      if (j.recordedBefore) setEverRecorded(true);

      let m: Meeting;
      try {
        const { default: RealtimeKitClient } = await import("@cloudflare/realtimekit");
        m = await RealtimeKitClient.init({ authToken: j.pass, defaults: { audio: true, video: true } });
      } catch {
        if (stopped) return;
        setError("We couldn’t connect you to the session. Reload this page to try again.");
        setPhase("error");
        return;
      }
      mine = m;
      // The camera and microphone: refused, or not started after a few seconds.
      const blocked = () => BLOCKED.has(m.self.mediaPermissions.video ?? "") || BLOCKED.has(m.self.mediaPermissions.audio ?? "");
      const started = () => !!m.self.videoTrack && !!m.self.audioTrack;
      for (let waited = 0; waited < MEDIA_WAIT_MS && !stopped && !blocked() && !started(); waited += 250) await new Promise((r) => setTimeout(r, 250));
      if (stopped) {
        void m.leave().catch(() => {});
        return;
      }
      if (blocked() || !started()) {
        void m.leave().catch(() => {});
        setError("We couldn’t use your camera or microphone. Allow access in your browser’s address bar, then reload this page.");
        setPhase("error");
        return;
      }
      meeting.current = m;
      const showSelf = () => {
        if (localVideo.current) localVideo.current.srcObject = m.self.videoTrack ? new MediaStream([m.self.videoTrack]) : null;
      };
      showSelf();
      m.self.on("videoUpdate", showSelf);
      // Pinned, the artist is the large one in the recording.
      if (j.role === "expert") m.self.on("roomJoined", () => void m.self.pin().catch(() => {}));

      // The other person, as they come and go. They may be in another tab too: the latest is shown.
      const other = () => [...m.participants.joined.values()].filter((p) => p.customParticipantId === j.otherId).pop() ?? null;
      // They're both here and it isn't recording: the artist is asked to press Start recording.
      const askToRecord = () => {
        if (j.role === "expert" && j.recording && !recordingRef.current) setPrompt(recordedOnce.current || j.recordedBefore ? "again" : "first");
      };
      const refresh = () => {
        const p = other();
        const was = otherConn.current;
        otherConn.current = p?.id ?? null;
        otherHere.current = !!p;
        showOther(p);
        // Here now on a connection that wasn't here a moment ago: the first time, or back after either one dropped out.
        if (p && p.id !== was) askToRecord();
        if (p) {
          seenOther.current = true;
          setSawOther(true);
          // They came after all: no longer a recording for someone who isn't here.
          setRecordDue(false);
          setPhase("connected");
        } else setPhase((ph) => (ph === "connected" ? "waiting" : ph));
      };
      m.participants.joined.on("participantJoined", (p: RTKParticipant) => {
        p.on("videoUpdate", refresh);
        p.on("audioUpdate", refresh);
        refresh();
      });
      m.participants.joined.on("participantLeft", refresh);
      m.self.on("roomLeft", ({ state }: { state: string }) => {
        // Cloudflare closed the meeting, or the connection is gone for good: the session is over. Who ended it, if someone
        // did, from the site. Not while this person is ending it themselves (endForBoth says how it went).
        if (stopped || ending.current || !(state === "ended" || state === "failed" || state === "kicked")) return;
        void fetch(`/api/rooms/${bookingId}/signal`, { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .then((x: { endedBy?: string | null } | null) => !ending.current && endCall("over", x?.endedBy))
          .catch(() => !ending.current && endCall("over"));
      });
      // This person's own connection dropped and came back: with the other person here, that's both back too.
      m.meta.on("socketConnectionUpdate", (s) => {
        if (!stopped && s.state === "connected" && s.reconnected && other()) askToRecord();
      });

      try {
        await m.join();
      } catch {
        if (stopped) return;
        setError("We couldn’t connect you to the session. Reload this page to try again.");
        setPhase("error");
        return;
      }
      if (stopped) return;
      for (const p of m.participants.joined.values()) {
        p.on("videoUpdate", refresh);
        p.on("audioUpdate", refresh);
      }
      setInCall(true);
      setPhase("waiting");
      refresh();

      // Checking in: how the site knows who's here, and when the session is over.
      const poll = async () => {
        if (stopped) return;
        try {
          const press = recPress.current;
          const r = await fetch(`/api/rooms/${bookingId}/signal`, { cache: "no-store" });
          if (r.ok && !stopped) {
            const { over, recording: on, endedBy, leaveEnds } = (await r.json()) as {
              over?: boolean;
              recording?: boolean;
              endedBy?: string | null;
              leaveEnds?: boolean;
            };
            if (over) {
              if (!ending.current) endCall("over", endedBy);
              return;
            }
            setLeaveEndsNow(!!leaveEnds);
            // Not an answer from before the artist's last press, nor Cloudflare still finishing one just stopped.
            const settling = j.role === "expert" && !wantRecording.current && Date.now() - stoppedAt.current < STOP_SETTLE_MS;
            if (press === recPress.current && !(on && settling)) {
              setRecording(!!on);
              if (!on) void askRecording();
            }
          } else if (r.status === 404 && !stopped) {
            // Settled while this page was open: the session is over.
            if (!ending.current) endCall("over");
            return;
          }
        } catch {
          /* network blip: keep checking in */
        }
        if (!stopped) timer = setTimeout(poll, CHECK_IN_MS);
      };
      void poll();
    })();

    return () => {
      stopped = true;
      clearTimeout(timer);
      void mine?.leave().catch(() => {});
      if (meeting.current === mine) meeting.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookingId]);

  // Countdown to the booked end, with a notice five minutes before and another at it. Past it, how long it's run over:
  // the artist finishes the look, for no more money either way (the user, 2026-12-15).
  useEffect(() => {
    if (!joinInfo) return;
    const artist = joinInfo.role === "expert";
    const name = joinInfo.otherName;
    let warned = false;
    let timeUp = false;
    const tick = () => {
      const ms = Date.parse(joinInfo.endsAt) - Date.now();
      if (ms <= 0) {
        if (!timeUp) {
          timeUp = true;
          setNotice(artist ? "The booked time is up. Keep going until the look is finished." : `The booked time is up. ${name} will finish the look, at no extra cost.`);
        }
        setRemaining(`Over by ${clock(-ms)}`);
        return;
      }
      if (!warned && ms <= WARN_MS) {
        warned = true;
        setNotice(
          artist
            ? "5 minutes of booked time left. If the look needs longer, keep going until it’s finished."
            : `5 minutes of booked time left. If the look needs longer, ${name} will finish it, at no extra cost.`,
        );
      }
      setRemaining(`${clock(ms)} left`);
    };
    const t = setInterval(tick, 1000);
    tick();
    return () => clearInterval(t);
  }, [joinInfo]);

  // The learner can't make it, or isn't here when the minutes to join are up (the user, 2026-12-13): the artist carries
  // on and records the look for them, pressing Start recording (the user, 2026-12-18). From the start when they said so,
  // otherwise from the end of those minutes.
  useEffect(() => {
    if (!joinInfo || joinInfo.role !== "expert" || !joinInfo.recording) return;
    const at = Date.parse(joinInfo.learnerAway ? joinInfo.startsAt : joinInfo.graceEndsAt);
    const go = () => {
      // Here, or here earlier (a dropped call): not missing.
      if (otherHere.current || seenOther.current || joinInfo.learnerJoined) return;
      setRecordDue(true);
    };
    const t = setTimeout(go, Math.max(0, at - Date.now()));
    return () => clearTimeout(t);
  }, [joinInfo]);

  // The learner isn't here: RECORD_PROMPT_MINUTES after the start the artist is asked to record the look for them, or at
  // the start when they said they can't make it. Once the artist is in the call, so right away when they join later.
  useEffect(() => {
    if (!joinInfo || joinInfo.role !== "expert" || !joinInfo.recording || !inCall) return;
    const at = Date.parse(joinInfo.startsAt) + (joinInfo.learnerAway ? 0 : RECORD_PROMPT_MINUTES * 60_000);
    const t = setTimeout(() => {
      // Here, or here earlier (a dropped call: they're asked again when both are back), or already recording.
      if (recordingRef.current || otherHere.current || seenOther.current || joinInfo.learnerJoined) return;
      setPrompt(joinInfo.learnerAway ? "away" : "missing");
    }, Math.max(0, at - Date.now()));
    return () => clearTimeout(t);
  }, [joinInfo, inCall]);

  // The pop-up opens as a dialog over the call, and closes when it's answered (or with Esc).
  useEffect(() => {
    const box = promptBox.current;
    if (!box) return;
    if (prompt && !box.open) box.showModal();
    if (!prompt && box.open) box.close();
  }, [prompt]);

  // The box asking whether to end the session for both, the same way.
  useEffect(() => {
    const box = leaveBox.current;
    if (!box) return;
    if (confirmLeave && !box.open) box.showModal();
    if (!confirmLeave && box.open) box.close();
  }, [confirmLeave]);

  async function toggle(kind: "audio" | "video") {
    const self = meeting.current?.self;
    if (!self) return;
    const next = kind === "audio" ? !micOn : !camOn;
    try {
      if (kind === "audio") await (next ? self.enableAudio() : self.disableAudio());
      else await (next ? self.enableVideo() : self.disableVideo());
    } catch {
      return;
    }
    if (kind === "audio") setMicOn(next);
    else setCamOn(next);
  }

  if (phase === "ended") {
    const out = ended.by !== "leaving";
    const me = joinInfo?.role === "expert" ? "artist" : "learner";
    // Stepped out before the session had properly begun for both (lib/bookings.ts leaveEnds): back in until the minutes to
    // join are up, as anyone can.
    const rejoin =
      joinInfo && (ended.at ?? 0) < Date.parse(joinInfo.graceEndsAt)
        ? `You can come back in until ${timeOf(joinInfo.graceEndsAt)}.`
        : "You can come back in while the session is on.";
    const why =
      ended.by === "ended"
        ? "You ended the session for both of you."
        : ended.by === "over"
          ? ended.endedBy && ended.endedBy !== me && joinInfo
            ? `${joinInfo.otherName} left, so the session has ended.`
            : "The session has ended."
          : rejoin;
    return (
      <div className="container-page max-w-[560px] py-16 flex flex-col gap-4">
        <h1 className="display text-[34px]">{out ? "That’s a wrap" : "You’ve left the session"}</h1>
        <p className="text-ink-2">
          {why}
          {everRecorded ? " The recording will be on the session page shortly." : ""}
        </p>
        <div className="flex gap-2">
          {!out && <button className="btn btn-primary" onClick={() => location.reload()}>Rejoin</button>}
          <Link href={backHref} className={`btn ${out ? "btn-primary" : "btn-secondary"}`}>Session details</Link>
        </div>
      </div>
    );
  }

  // The artist's camera is the big one: for the learner that's the other person, for the artist their own.
  const artistIsRemote = joinInfo?.role !== "expert";
  const MAIN = "absolute inset-3 overflow-hidden rounded-2xl bg-black/40";
  const CORNER =
    "absolute right-6 bottom-6 z-10 aspect-[4/3] w-[32%] max-w-[240px] overflow-hidden rounded-xl bg-black/60 shadow-lg ring-1 ring-white/20";
  // The artist starts and stops the recording (the user, 2026-12-18): a reminder until they first press Start, once it's
  // time: both of them are here, or the learner isn't coming.
  const artistRecords = joinInfo?.role === "expert" && joinInfo.recording;
  const reminder =
    joinInfo && artistRecords && inCall && !recording && !everRecorded
      ? phase === "connected"
        ? `Press Start recording when you begin the look, so ${joinInfo.otherName} can rewatch it.`
        : recordDue
          ? `${joinInfo.otherName} ${joinInfo.learnerAway ? "can’t make it" : "didn’t join in time"}, so record the look for them: press Start recording and do it as planned.`
          : ""
      : "";

  return (
    // Exactly the screen below the site header (64px, 72px from md, plus its border), so the controls never scroll away.
    // data-call-room: while it shows, the page is just the header and the call, no footer (globals.css).
    <div data-call-room="" className="flex h-[calc(100dvh-65px)] min-h-[520px] flex-col bg-ink text-white md:h-[calc(100dvh-73px)]">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-small">
        <p className="font-semibold">{joinInfo ? `Session with ${joinInfo.otherName}` : "Getting ready…"}</p>
        <div className="flex items-center gap-3">
          {joinInfo?.recording &&
            (artistRecords ? (
              // Red while it records, so the button is also the sign that it is.
              <button
                type="button"
                onClick={() => void (recording ? stopRecording() : startRecording())}
                disabled={!inCall || recBusy !== null}
                className={`btn btn-sm ${recording ? "bg-red-700 text-white hover:bg-red-800" : "bg-white text-ink hover:bg-blush-100"}`}
              >
                <span aria-hidden className={recording ? "size-2.5 rounded-[2px] bg-white" : "size-2.5 rounded-full bg-red-600"} />
                {recBusy === "starting" ? "Starting…" : recBusy === "stopping" ? "Stopping…" : recording ? "Stop recording" : "Start recording"}
              </button>
            ) : (
              <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1" aria-live="polite">
                <span className={`size-2.5 rounded-full ${recording ? "bg-red-500" : "bg-white/40"}`} aria-hidden />
                {recording ? "Recording" : "Not recording"}
              </span>
            ))}
          <span className="tabular-nums" aria-live="off">{remaining}</span>
        </div>
      </div>
      {reminder && (
        <p role="status" className="flex items-center justify-center gap-2 bg-blush-100 px-4 py-2 text-center text-small font-semibold text-ink">
          <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-red-600" />
          {reminder}
        </p>
      )}
      {recError && (
        <p role="alert" className="bg-white px-4 py-2 text-center text-small font-semibold text-red-800">
          {recError}
        </p>
      )}
      <p role="status" className={notice ? "bg-white px-4 py-2 text-center text-small font-semibold text-ink" : "sr-only"}>
        {notice}
      </p>

      {phase === "error" ? (
        errorLate ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-4 p-6">
            <p className="flex items-center gap-2 font-semibold" role="status">
              <span aria-hidden className="size-2.5 rounded-full bg-red-500" />
              Recording in progress
            </p>
            <p className="max-w-[480px] text-center text-white/90">{(error ?? "").replace(/^Recording in progress: /, "")}</p>
            <Link href={backHref} className="btn btn-primary">Session details</Link>
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center gap-4 p-6">
            <p className="notice notice-error max-w-[480px]" role="alert">{error}</p>
            <Link href={`${backHref}?trouble=1#trouble`} className="text-small font-semibold text-white underline underline-offset-4">
              Still stuck? Tell our team
            </Link>
          </div>
        )
      ) : (
        <div className="relative min-h-0 flex-1">
          <div className={artistIsRemote ? MAIN : CORNER}>
            <video ref={remoteVideo} autoPlay playsInline className="size-full object-cover" aria-label={`${joinInfo?.otherName ?? "The other person"}’s camera`} />
            {phase !== "connected" ? (
              <p
                className={`absolute inset-0 flex items-center justify-center text-center text-white/90 ${artistIsRemote ? "p-6" : "p-3 text-label"}`}
                role="status"
              >
                {phase === "setup"
                  ? "Starting your camera…"
                  : recordDue && recording
                    ? `Recording for ${joinInfo?.otherName ?? "the learner"}`
                    : joinInfo?.role === "expert" && joinInfo.learnerAway
                      ? `${joinInfo.otherName} can’t make it. Record the look for them.`
                      : recordDue
                        ? `${joinInfo?.otherName ?? "The learner"} didn’t join in time`
                        : `Waiting for ${joinInfo?.otherName ?? "the other person"} to join…`}
              </p>
            ) : (
              !otherCamOn && (
                <p className={`absolute inset-0 flex items-center justify-center text-center text-white/90 ${artistIsRemote ? "p-6" : "p-3 text-label"}`}>
                  {joinInfo ? `${joinInfo.otherName}’s camera is off` : "Their camera is off"}
                </p>
              )
            )}
            {soundBlocked && phase === "connected" && (
              <button
                type="button"
                className="btn btn-primary absolute top-3 left-1/2 z-20 -translate-x-1/2"
                onClick={() => {
                  const v = remoteVideo.current;
                  if (!v) return;
                  v.muted = false;
                  void v.play().then(() => setSoundBlocked(false), () => {});
                }}
              >
                Turn on sound
              </button>
            )}
            <span className="absolute bottom-3 left-3 rounded-full bg-black/60 px-3 py-1 text-label">{joinInfo?.otherName}</span>
          </div>
          <div className={artistIsRemote ? CORNER : MAIN}>
            <video ref={localVideo} autoPlay playsInline muted className="size-full object-cover -scale-x-100" aria-label="Your camera" />
            <span className="absolute bottom-3 left-3 rounded-full bg-black/60 px-3 py-1 text-label">You</span>
          </div>
        </div>
      )}

      <div className="flex justify-center gap-3 p-4">
        <button onClick={() => void toggle("audio")} className="btn bg-white/10 text-white hover:bg-white/20" disabled={!inCall}>
          {micOn ? "Mute" : "Unmute"}
        </button>
        <button onClick={() => void toggle("video")} className="btn bg-white/10 text-white hover:bg-white/20" disabled={!inCall}>
          {camOn ? "Camera off" : "Camera on"}
        </button>
        <button onClick={() => (leaveEndsNow && inCall ? setConfirmLeave(true) : endCall("leaving"))} className="btn bg-red-700 text-white hover:bg-red-800">
          Leave
        </button>
      </div>
      <p className="pb-3 text-center text-label text-white/70">
        Trouble with the call?{" "}
        <Link href={`${backHref}?trouble=1#trouble`} target="_blank" className="font-semibold text-white underline underline-offset-4">
          Tell our team<span className="sr-only"> (opens in a new tab)</span>
        </Link>
      </p>

      {/* The artist's pop-up: press Start recording (see `prompt`). Start recording in it starts it, as the button above does. */}
      <dialog
        ref={promptBox}
        aria-labelledby="rec-prompt-h"
        aria-describedby="rec-prompt-p"
        onClose={() => setPrompt(null)}
        className="m-auto w-[calc(100%-32px)] max-w-[420px] rounded-[22px] bg-card p-6 text-ink shadow-xl backdrop:bg-black/60 md:p-7"
      >
        {prompt && joinInfo && (
          <>
            <p className="flex items-center gap-2 text-small font-semibold text-red-700">
              <span aria-hidden className="size-2.5 rounded-full bg-red-600" />
              Recording is off
            </p>
            <h2 id="rec-prompt-h" className="display mt-2 text-[22px] leading-tight">
              {prompt === "first" ? `${joinInfo.otherName} is here` : prompt === "again" ? "You’re both back" : `Record the look for ${joinInfo.otherName}`}
            </h2>
            <p id="rec-prompt-p" className="mt-2 text-ink-2">
              {prompt === "first"
                ? `Press Start recording when you begin the look, so ${joinInfo.otherName} can rewatch it.`
                : prompt === "again"
                  ? `Press Start recording to carry on. Every part is joined into one video for ${joinInfo.otherName}.`
                  : prompt === "away"
                    ? `${joinInfo.otherName} can’t make it, so the session goes ahead as a recording for them. Press Start recording and do the look as planned.`
                    : `${joinInfo.otherName} hasn’t joined. Press Start recording and do the look as planned, so they can watch it later.`}
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <button
                type="button"
                autoFocus
                className="btn btn-primary"
                disabled={!inCall || recBusy !== null}
                onClick={() => {
                  setPrompt(null);
                  void startRecording();
                }}
              >
                <span aria-hidden className="size-2.5 rounded-full bg-white" />
                Start recording
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setPrompt(null)}>
                Not yet
              </button>
            </div>
          </>
        )}
      </dialog>

      {/* Leave, when it ends the session for both (leaveEndsNow): said yes to here first. */}
      <dialog
        ref={leaveBox}
        aria-labelledby="leave-h"
        aria-describedby="leave-p"
        onClose={() => setConfirmLeave(false)}
        className="m-auto w-[calc(100%-32px)] max-w-[420px] rounded-[22px] bg-card p-6 text-ink shadow-xl backdrop:bg-black/60 md:p-7"
      >
        {confirmLeave && joinInfo && (
          <>
            <h2 id="leave-h" className="display text-[22px] leading-tight">End the session?</h2>
            <p id="leave-p" className="mt-2 text-ink-2">
              {joinInfo.role === "expert" && !joinInfo.learnerJoined && !sawOther
                ? everRecorded
                  ? `This ends it, and the recording stops. ${joinInfo.otherName} gets the recording once it’s saved.`
                  : `Nothing’s been recorded for ${joinInfo.otherName} yet. If you end it now, you aren’t paid for it.`
                : `Leaving ends it for both of you, and neither of you can come back in.${joinInfo.role === "expert" && recording ? " The recording stops." : ""}`}
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <button type="button" className="btn bg-red-700 text-white hover:bg-red-800" disabled={leaveBusy} onClick={() => void endForBoth()}>
                {leaveBusy ? "Ending…" : "End session"}
              </button>
              <button type="button" autoFocus className="btn btn-secondary" disabled={leaveBusy} onClick={() => setConfirmLeave(false)}>
                Stay
              </button>
            </div>
          </>
        )}
      </dialog>
    </div>
  );
}
