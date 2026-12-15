"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { REJOIN_MINUTES } from "@/lib/booking-rules";

// 1:1 video call over WebRTC, signalled through /api/rooms/[id]/signal.
// The artist does a complete look on their own face while the learner watches and asks questions, so the artist's camera
// fills the screen for both of them and the other camera sits in a corner. The call doesn't end itself at the booked
// time: the artist finishes the look however long it takes, and isn't paid more for it (the user, 2026-12-15), with a
// notice five minutes before the booked end and another at it. It's over once the artist has been gone REJOIN_MINUTES
// past the booked end (the signal route says so). The expert's browser makes the offer and records the call (the artist
// full frame, the learner in a corner, both voices). A learner who said they can't make it, or isn't there when the
// minutes to join are up, gets it as a recording (the user, 2026-12-13): the artist's browser records the artist on their
// own from the start or from then, and takes the learner in if they arrive.
// For production, add a TURN server via NEXT_PUBLIC_ICE_SERVERS so calls connect across strict networks.

type Join = {
  role: "expert" | "learner";
  otherName: string;
  startsAt: string;
  endsAt: string;
  /** When the minutes to join are up. */
  graceEndsAt: string;
  /** The learner said they can't make it. */
  learnerAway: boolean;
  /** The learner had joined before (this time or an earlier one). */
  learnerJoined: boolean;
  after: number;
  recording: boolean;
};
type Msg = { seq: number; type: string; payload: string };

/** When the five-minute notice shows. */
const WARN_MS = 5 * 60_000;

/** A countdown's time: "4:05", or "1:04:05" from an hour. */
function clock(ms: number) {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

const ICE: RTCIceServer[] = (() => {
  try {
    return JSON.parse(process.env.NEXT_PUBLIC_ICE_SERVERS ?? "");
  } catch {
    return [{ urls: "stun:stun.l.google.com:19302" }];
  }
})();

export function VideoRoom({ bookingId, backHref }: { bookingId: string; backHref: string }) {
  const localVideo = useRef<HTMLVideoElement>(null);
  const remoteVideo = useRef<HTMLVideoElement>(null);
  const localStream = useRef<MediaStream | null>(null);
  const remoteStream = useRef<MediaStream | null>(null);
  const pc = useRef<RTCPeerConnection | null>(null);
  const after = useRef(0);
  const info = useRef<Join | null>(null);
  const recorder = useRef<{ stop: () => void; addRemote: (s: MediaStream) => void } | null>(null);

  const [phase, setPhase] = useState<"setup" | "waiting" | "connected" | "ended" | "error">("setup");
  const [error, setError] = useState<string | null>(null);
  const [joinInfo, setJoinInfo] = useState<Join | null>(null);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [recording, setRecording] = useState(false);
  const [remaining, setRemaining] = useState<string>("");
  const [notice, setNotice] = useState("");
  // How the call ended: they left (`late`: after the booked end), or the session is over.
  const [ended, setEnded] = useState<{ by: "leaving" | "over"; late: boolean }>({ by: "leaving", late: false });
  // Stops checking in with the room once this person has left it, so they no longer count as being there.
  const stopPolling = useRef<() => void>(() => {});
  // Recording the artist on their own, for a learner who isn't coming.
  const [solo, setSolo] = useState(false);

  const send = useCallback(
    (type: string, payload: unknown = null) =>
      fetch(`/api/rooms/${bookingId}/signal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, payload }),
      }),
    [bookingId],
  );

  // When both are here, or (solo) for a learner who isn't coming. Once per visit: the learner joins it if they arrive.
  const startRecording = useCallback(() => {
    if (recorder.current || !info.current?.recording || info.current.role !== "expert") return;
    if (!localStream.current || typeof MediaRecorder === "undefined") return;
    recorder.current = recordCall(bookingId, localStream.current, remoteStream.current, localVideo.current!, remoteVideo.current!);
    setRecording(true);
  }, [bookingId]);

  // Every offer gets a number. Answers and ICE candidates carry it, so anything belonging to an
  // older attempt (a reconnect, a double mount) is ignored instead of corrupting the current one.
  const negotiation = useRef(0);
  const pendingById = useRef(new Map<number, RTCIceCandidateInit[]>());

  const newPeer = useCallback(
    (id: number) => {
      pc.current?.close();
      negotiation.current = id;
      const conn = new RTCPeerConnection({ iceServers: ICE });
      localStream.current?.getTracks().forEach((t) => conn.addTrack(t, localStream.current!));
      conn.onicecandidate = (e) => e.candidate && void send("ice", { id, candidate: e.candidate.toJSON() });
      conn.ontrack = (e) => {
        if (pc.current !== conn) return;
        remoteStream.current = e.streams[0];
        if (remoteVideo.current) remoteVideo.current.srcObject = e.streams[0];
        setPhase("connected");
        // They came after all: no longer recording for someone who isn't here.
        setSolo(false);
        setNotice((n) => (n.includes("recorded for them") ? "" : n));
        // Already recording on their own: the learner's corner and voice join the recording from now.
        if (recorder.current) recorder.current.addRemote(e.streams[0]);
        else startRecording();
      };
      conn.onconnectionstatechange = () => {
        if (pc.current === conn && (conn.connectionState === "failed" || conn.connectionState === "disconnected")) setPhase("waiting");
      };
      pc.current = conn;
      return conn;
    },
    [send, startRecording],
  );

  const flushIce = useCallback(async (id: number) => {
    const list = pendingById.current.get(id) ?? [];
    pendingById.current.delete(id);
    for (const c of list) await pc.current?.addIceCandidate(c).catch(() => {});
  }, []);

  const handle = useCallback(
    async (m: Msg) => {
      const role = info.current?.role;
      const payload = JSON.parse(m.payload);
      if (m.type === "hello" && role === "learner") {
        await send("ready"); // the expert arrived; tell them we're here so they call us
      } else if ((m.type === "hello" || m.type === "ready") && role === "expert") {
        const id = Date.now();
        const conn = newPeer(id);
        const offer = await conn.createOffer();
        await conn.setLocalDescription(offer);
        await send("offer", { id, sdp: offer });
      } else if (m.type === "offer" && role === "learner") {
        if (payload.id < negotiation.current) return;
        const conn = newPeer(payload.id);
        await conn.setRemoteDescription(payload.sdp);
        await flushIce(payload.id);
        const answer = await conn.createAnswer();
        await conn.setLocalDescription(answer);
        await send("answer", { id: payload.id, sdp: answer });
      } else if (m.type === "answer" && role === "expert") {
        if (payload.id !== negotiation.current || !pc.current || pc.current.signalingState !== "have-local-offer") return;
        await pc.current.setRemoteDescription(payload.sdp);
        await flushIce(payload.id);
      } else if (m.type === "ice") {
        if (payload.id < negotiation.current) return; // stale
        if (payload.id === negotiation.current && pc.current?.remoteDescription) {
          await pc.current.addIceCandidate(payload.candidate).catch(() => {});
        } else {
          // Arrived before its offer/answer: keep it until that description is applied.
          pendingById.current.set(payload.id, [...(pendingById.current.get(payload.id) ?? []), payload.candidate]);
        }
      } else if (m.type === "bye") {
        setPhase("waiting");
        if (remoteVideo.current) remoteVideo.current.srcObject = null;
      }
    },
    [newPeer, send, flushIce],
  );

  // Leaving, or the session is over: stops recording, says goodbye, and stops checking in with the room.
  const endCall = useCallback(
    (by: "leaving" | "over") => {
      stopPolling.current();
      recorder.current?.stop();
      recorder.current = null;
      setRecording(false);
      void send("bye");
      pc.current?.close();
      localStream.current?.getTracks().forEach((t) => t.stop());
      setEnded({ by, late: !!info.current && Date.now() > Date.parse(info.current.endsAt) });
      setPhase("ended");
    },
    [send],
  );

  // Camera + join + signalling loop. Written to survive being mounted twice (React dev mode, reconnects):
  // every await checks whether this mount has already been torn down.
  useEffect(() => {
    let stopped = false;
    let joined = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout>;
    stopPolling.current = () => {
      stopped = true;
      clearTimeout(timer);
    };

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
          audio: { echoCancellation: true, noiseSuppression: true },
        });
      } catch {
        if (stopped) return;
        setError("We couldn’t use your camera or microphone. Allow access in your browser’s address bar, then reload this page.");
        setPhase("error");
        return;
      }
      if (stopped) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      localStream.current = stream;
      if (localVideo.current) localVideo.current.srcObject = stream;

      const res = await fetch(`/api/rooms/${bookingId}/join`, { method: "POST" });
      if (stopped) return;
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error ?? "We couldn’t open this session. Reload this page to try again.");
        setPhase("error");
        return;
      }
      const j: Join = await res.json();
      if (stopped) return;
      info.current = j;
      after.current = j.after;
      joined = true;
      setJoinInfo(j);
      setPhase("waiting");
      await send("hello");

      const poll = async () => {
        if (stopped) return;
        try {
          const r = await fetch(`/api/rooms/${bookingId}/signal?after=${after.current}`);
          if (r.ok && !stopped) {
            const { messages, latest, over } = (await r.json()) as { messages: Msg[]; latest: number; over?: boolean };
            for (const m of messages) {
              if (stopped) return;
              await handle(m);
            }
            after.current = messages.length === 200 ? messages[199].seq : latest;
            if (over) return endCall("over");
          } else if (r.status === 404 && !stopped) {
            // Settled while this page was open: the session is over.
            return endCall("over");
          }
        } catch {
          /* network blip: keep polling */
        }
        if (!stopped) timer = setTimeout(poll, 1000);
      };
      poll();
    })();

    return () => {
      stopped = true;
      clearTimeout(timer);
      recorder.current?.stop();
      recorder.current = null;
      if (joined) void send("bye");
      pc.current?.close();
      pc.current = null;
      stream?.getTracks().forEach((t) => t.stop());
      if (localStream.current === stream) localStream.current = null;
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
  // on, and it's recorded for the learner. From the start when they said so, otherwise from the end of those minutes.
  useEffect(() => {
    if (!joinInfo || joinInfo.role !== "expert" || !joinInfo.recording) return;
    const at = Date.parse(joinInfo.learnerAway ? joinInfo.startsAt : joinInfo.graceEndsAt);
    const go = () => {
      if (remoteStream.current) return; // they're here, so it's recording already
      startRecording();
      if (joinInfo.learnerJoined) return;
      setSolo(true);
      setNotice(
        joinInfo.learnerAway
          ? `${joinInfo.otherName} can’t make it, so this session is recorded for them. Recording has started: do the look as planned.`
          : `${joinInfo.otherName} didn’t join in time, so this session is recorded for them. Recording has started: carry on with the look.`,
      );
    };
    const t = setTimeout(go, Math.max(0, at - Date.now()));
    return () => clearTimeout(t);
  }, [joinInfo, startRecording]);

  function toggle(kind: "audio" | "video") {
    const tracks = kind === "audio" ? localStream.current?.getAudioTracks() : localStream.current?.getVideoTracks();
    const next = kind === "audio" ? !micOn : !camOn;
    tracks?.forEach((t) => (t.enabled = next));
    if (kind === "audio") setMicOn(next);
    else setCamOn(next);
  }

  if (phase === "ended") {
    const over = ended.by === "over";
    const rejoin =
      joinInfo?.role !== "expert"
        ? "You can rejoin while the session is on."
        : ended.late
          ? `If the look isn’t finished, rejoin within ${REJOIN_MINUTES} minutes. After that, the session is over.`
          : "You can rejoin until the booked end time.";
    return (
      <div className="container-page max-w-[560px] py-16 flex flex-col gap-4">
        <h1 className="display text-[34px]">{over ? "That’s a wrap" : "You’ve left the session"}</h1>
        <p className="text-ink-2">
          {over ? "The session has ended." : rejoin}
          {joinInfo?.recording ? " The recording will be on the session page shortly." : ""}
        </p>
        <div className="flex gap-2">
          {!over && <button className="btn btn-primary" onClick={() => location.reload()}>Rejoin</button>}
          <Link href={backHref} className={`btn ${over ? "btn-primary" : "btn-secondary"}`}>Session details</Link>
        </div>
      </div>
    );
  }

  // The artist's camera is the big one: for the learner that's the other person, for the artist their own.
  const artistIsRemote = joinInfo?.role !== "expert";
  const MAIN = "absolute inset-3 overflow-hidden rounded-2xl bg-black/40";
  const CORNER =
    "absolute right-6 bottom-6 z-10 aspect-[4/3] w-[32%] max-w-[240px] overflow-hidden rounded-xl bg-black/60 shadow-lg ring-1 ring-white/20";

  return (
    // Exactly the screen below the site header (64px, 72px from md, plus its border), so the controls never scroll away.
    <div className="flex h-[calc(100dvh-65px)] min-h-[520px] flex-col bg-ink text-white md:h-[calc(100dvh-73px)]">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-small">
        <p className="font-semibold">{joinInfo ? `Session with ${joinInfo.otherName}` : "Getting ready…"}</p>
        <div className="flex items-center gap-3">
          {joinInfo?.recording && (
            <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1" aria-live="polite">
              <span className={`size-2.5 rounded-full ${recording || joinInfo.role === "learner" ? "bg-red-500" : "bg-white/40"}`} aria-hidden />
              {joinInfo.role === "expert"
                ? recording
                  ? "Recording"
                  : joinInfo.learnerAway
                    ? "Recording starts at the start time"
                    : "Recording starts when you’re both here"
                : "This session is recorded"}
            </span>
          )}
          <span className="tabular-nums" aria-live="off">{remaining}</span>
        </div>
      </div>
      <p role="status" className={notice ? "bg-white px-4 py-2 text-center text-small font-semibold text-ink" : "sr-only"}>
        {notice}
      </p>

      {phase === "error" ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-4 p-6">
          <p className="notice notice-error max-w-[480px]" role="alert">{error}</p>
          <Link href={`${backHref}?trouble=1#trouble`} className="text-small font-semibold text-white underline underline-offset-4">
            Still stuck? Tell our team
          </Link>
        </div>
      ) : (
        <div className="relative min-h-0 flex-1">
          <div className={artistIsRemote ? MAIN : CORNER}>
            <video ref={remoteVideo} autoPlay playsInline className="size-full object-cover" aria-label={`${joinInfo?.otherName ?? "The other person"}’s camera`} />
            {phase !== "connected" && (
              <p
                className={`absolute inset-0 flex items-center justify-center text-center text-white/90 ${artistIsRemote ? "p-6" : "p-3 text-label"}`}
                role="status"
              >
                {phase === "setup"
                  ? "Starting your camera…"
                  : solo
                    ? `Recording for ${joinInfo?.otherName ?? "the learner"}`
                    : joinInfo?.role === "expert" && joinInfo.learnerAway
                      ? `${joinInfo.otherName} can’t make it. It’s recorded for them.`
                      : `Waiting for ${joinInfo?.otherName ?? "the other person"} to join…`}
              </p>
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
        <button onClick={() => toggle("audio")} className="btn bg-white/10 text-white hover:bg-white/20" aria-pressed={!micOn}>
          {micOn ? "Mute" : "Unmute"}
        </button>
        <button onClick={() => toggle("video")} className="btn bg-white/10 text-white hover:bg-white/20" aria-pressed={!camOn}>
          {camOn ? "Camera off" : "Camera on"}
        </button>
        <button onClick={() => endCall("leaving")} className="btn bg-red-700 text-white hover:bg-red-800">Leave</button>
      </div>
      <p className="pb-3 text-center text-label text-white/70">
        Trouble with the call?{" "}
        <Link href={`${backHref}?trouble=1#trouble`} target="_blank" className="font-semibold text-white underline underline-offset-4">
          Tell our team
        </Link>
      </p>
    </div>
  );
}

/**
 * Records the call as the replay a learner rewatches: the artist (this browser's own camera, since the artist's browser
 * records) full frame, the learner in the lower right corner, both voices. Uploads chunks every 4 seconds. Without the
 * learner (`remote` null: they're not coming), the artist on their own; addRemote takes the learner's voice in if they
 * arrive, and their corner shows whenever their video is playing.
 */
function recordCall(bookingId: string, local: MediaStream, remote: MediaStream | null, localEl: HTMLVideoElement, remoteEl: HTMLVideoElement) {
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext("2d")!;
  const drawCover = (v: HTMLVideoElement, x: number, y: number, boxW: number, boxH: number) => {
    if (!v.videoWidth) return;
    const scale = Math.max(boxW / v.videoWidth, boxH / v.videoHeight);
    const w = v.videoWidth * scale;
    const h = v.videoHeight * scale;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, boxW, boxH);
    ctx.clip();
    ctx.drawImage(v, x + (boxW - w) / 2, y + (boxH - h) / 2, w, h);
    ctx.restore();
  };
  const draw = setInterval(() => {
    ctx.fillStyle = "#1f1a17";
    ctx.fillRect(0, 0, 1280, 720);
    drawCover(localEl, 0, 0, 1280, 720);
    drawCover(remoteEl, 1280 - 24 - 256, 720 - 24 - 192, 256, 192);
  }, 1000 / 24);

  const audio = new AudioContext();
  const dest = audio.createMediaStreamDestination();
  const addVoice = (s: MediaStream) => {
    if (s.getAudioTracks().length) audio.createMediaStreamSource(s).connect(dest);
  };
  addVoice(local);
  if (remote) addVoice(remote);
  // A page nobody has clicked yet can start its sound paused: it carries on as soon as the browser lets it.
  const wake = () => void audio.resume().catch(() => {});
  wake();
  document.addEventListener("pointerdown", wake);

  const stream = new MediaStream([...canvas.captureStream(24).getVideoTracks(), ...dest.stream.getAudioTracks()]);
  const mimeType = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
  const rec = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 2_000_000 } : undefined);

  let first = true;
  let queue = Promise.resolve();
  // Each piece is sent in order, and sent again (up to three times, a little later each time) if it didn't arrive, so a
  // moment's drop in the connection leaves no gap in the recording.
  const send = async (data: Blob, start: boolean) => {
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, 1500 * attempt));
      const ok = await fetch(`/api/rooms/${bookingId}/recording`, {
        method: "POST",
        headers: { "Content-Type": rec.mimeType || "video/webm", ...(start ? { "x-recording-start": "1" } : {}) },
        body: data,
        keepalive: data.size < 60_000,
      }).then((r) => r.ok || (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429), () => false);
      if (ok) return;
    }
  };
  rec.ondataavailable = (e) => {
    if (!e.data.size) return;
    const start = first;
    first = false;
    queue = queue.then(() => send(e.data, start));
  };
  rec.start(4000);

  return {
    addRemote: addVoice,
    stop() {
      if (rec.state !== "inactive") rec.stop();
      clearInterval(draw);
      document.removeEventListener("pointerdown", wake);
      void audio.close();
    },
  };
}
