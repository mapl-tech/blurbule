import "server-only";
import { one, run } from "./db";

// ---------------------------------------------------------------------------------------------
// Live sessions run on Cloudflare RealtimeKit (the user's Cloudflare guide, 2026-12-17; calls for booked sessions only).
// Each confirmed session gets a meeting of its own there, made when the first of the two opens the room. The artist and
// the learner join it with a pass from here (a participant token), and Cloudflare carries their video and sound between
// them. Cloudflare also records the session when the site asks (lib/call-recordings.ts). Once a session is settled, its
// meeting is closed, and nobody can join it or record it again.
//
// Blurbule's RealtimeKit app has two presets made for it: blurbule_artist and blurbule_learner. Each allows a camera and
// a microphone only: no chat, screen sharing, polls or plugins, no removing or muting the other person, and no starting
// a recording from the browser (only the site does that). The artist's may pin their own video, which keeps them large
// in the recording.
//
// Settings: CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_REALTIME_API_TOKEN (Realtime Admin) and CLOUDFLARE_REALTIME_APP_ID.
// ---------------------------------------------------------------------------------------------

const API = "https://api.cloudflare.com/client/v4";
export const ARTIST_PRESET = "blurbule_artist";
export const LEARNER_PRESET = "blurbule_learner";
/** A pass lasts until this long after the booked end: a look can take longer than booked (overtime). */
const PASS_AFTER_END_MS = 8 * 3_600_000;
/** A pass this close to running out is replaced rather than given again. */
const PASS_MARGIN_MS = 30 * 60_000;

/** Whether live sessions can run: the three Cloudflare settings are there. */
export function callsReady() {
  return !!(process.env.CLOUDFLARE_ACCOUNT_ID?.trim() && process.env.CLOUDFLARE_REALTIME_API_TOKEN?.trim() && process.env.CLOUDFLARE_REALTIME_APP_ID?.trim());
}

/** Cloudflare refused, or couldn't be reached. `status` is its HTTP answer (0: never reached). */
export class CallServiceError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

/** One request to the app's RealtimeKit API, answering its `data`. Ids are left out of error messages. */
async function rtk<T>(method: "GET" | "POST" | "PUT" | "PATCH", path: string, body?: unknown): Promise<T> {
  if (!callsReady()) throw new CallServiceError("Live sessions aren’t set up: the Cloudflare settings are missing.", 0);
  const url = `${API}/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID!.trim()}/realtime/kit/${process.env.CLOUDFLARE_REALTIME_APP_ID!.trim()}${path}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${process.env.CLOUDFLARE_REALTIME_API_TOKEN!.trim()}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
  } catch (err) {
    throw new CallServiceError(`Couldn’t reach Cloudflare for ${method} ${shown(path)}: ${(err as Error).message}`, 0);
  }
  const json = (await res.json().catch(() => null)) as { success?: boolean; data?: T; errors?: unknown; error?: unknown } | null;
  if (!res.ok || !json?.success) {
    throw new CallServiceError(`Cloudflare answered ${res.status} to ${method} ${shown(path)}: ${JSON.stringify(json?.errors ?? json?.error ?? null).slice(0, 300)}`, res.status);
  }
  return json.data as T;
}

/** A path as logged: without the ids in it. */
const shown = (path: string) => path.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "…");

/**
 * The session's meeting, made the first time someone opens its room. When both open it at the same moment, each may
 * make one: the first saved is the session's, and the other is closed straight away.
 */
export async function meetingFor(bookingId: string): Promise<string> {
  const had = await one<{ call_meeting_id: string | null }>("SELECT call_meeting_id FROM bookings WHERE id = ?", bookingId);
  if (had?.call_meeting_id) return had.call_meeting_id;
  const made = await rtk<{ id: string }>("POST", "/meetings", { title: "Blurbule live session", record_on_start: false, persist_chat: false });
  await run("UPDATE bookings SET call_meeting_id = ? WHERE id = ? AND call_meeting_id IS NULL", made.id, bookingId);
  const kept = (await one<{ call_meeting_id: string | null }>("SELECT call_meeting_id FROM bookings WHERE id = ?", bookingId))?.call_meeting_id;
  if (!kept) throw new CallServiceError("The session is gone.", 404);
  if (kept !== made.id) await closeMeeting(made.id).catch(() => {});
  return kept;
}

/** When a pass (a participant token, a JWT) runs out, from its own payload; 0 when it can't be read. */
function passEnds(pass: string): number {
  try {
    const payload = JSON.parse(Buffer.from(pass.split(".")[1] ?? "", "base64url").toString("utf8")) as { exp?: number };
    return typeof payload.exp === "number" ? payload.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

/**
 * The pass the artist or the learner joins the session's meeting with. The one given before is given again while it
 * has time left: asking Cloudflare again would cancel it, and with it a call already open in another tab. Their first
 * name shows on their video in the recording.
 */
export async function callPass(
  booking: { id: string; ends_at: string },
  person: { id: string; name: string; role: "artist" | "learner" },
): Promise<string> {
  const column = person.role === "artist" ? "call_artist_pass" : "call_learner_pass";
  const meetingId = await meetingFor(booking.id);
  const had = await one<Record<string, string | null>>(`SELECT ${column} AS pass FROM bookings WHERE id = ?`, booking.id);
  if (had?.pass && passEnds(had.pass) - Date.now() > PASS_MARGIN_MS) return had.pass;
  const until = new Date(Math.max(Date.parse(booking.ends_at), Date.now()) + PASS_AFTER_END_MS).toISOString().replace(/\.\d+Z$/, "Z");
  const p = await rtk<{ token: string }>("POST", `/meetings/${meetingId}/participants`, {
    custom_participant_id: person.id,
    preset_name: person.role === "artist" ? ARTIST_PRESET : LEARNER_PRESET,
    name: person.name.slice(0, 60),
    token: { expires_on: until },
  });
  await run(`UPDATE bookings SET ${column} = ? WHERE id = ?`, p.token, booking.id);
  return p.token;
}

/** Closes a meeting: nobody can join it or record it from now on. */
export async function closeMeeting(meetingId: string) {
  await rtk("PATCH", `/meetings/${meetingId}`, { status: "INACTIVE" });
}

/** A recording Cloudflare makes of a meeting, as its API describes it. */
export type CloudRecording = {
  id: string;
  status: "INVOKED" | "RECORDING" | "PAUSED" | "UPLOADING" | "UPLOADED" | "ERRORED";
  download_url: string | null;
  download_url_expiry: string | null;
  file_size: number | null;
  recording_duration: number | null;
  started_time: string | null;
  stopped_time: string | null;
};

/**
 * Starts recording a meeting in Cloudflare's cloud: everyone in it (the artist large, the learner smaller), both voices,
 * as an MP4 Cloudflare keeps for 7 days, by which time we've copied it (lib/call-recordings.ts). It stops by itself when
 * everyone has left, after `maxSeconds` at most, or when asked.
 */
export async function startCloudRecording(meetingId: string, maxSeconds: number): Promise<CloudRecording> {
  return await rtk<CloudRecording>("POST", "/recordings", {
    meeting_id: meetingId,
    realtimekit_bucket_config: { enabled: true },
    max_seconds: Math.min(86_400, Math.max(60, Math.round(maxSeconds))),
    file_name_prefix: "session",
    video_config: { codec: "H264", width: 1280, height: 720 },
    audio_config: { codec: "AAC", channel: "stereo" },
  });
}

/** Stops a recording. */
export async function stopCloudRecording(recordingId: string): Promise<CloudRecording> {
  return await rtk<CloudRecording>("PUT", `/recordings/${recordingId}`, { action: "stop" });
}

/** Where a recording stands now, with a fresh link to download it once it's uploaded. */
export async function getCloudRecording(recordingId: string): Promise<CloudRecording> {
  return await rtk<CloudRecording>("GET", `/recordings/${recordingId}`);
}
