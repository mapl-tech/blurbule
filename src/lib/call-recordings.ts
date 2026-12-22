import "server-only";
import { all, one, run, newId, nowIso, tx } from "./db";
import { removeStored } from "./files";
import { logEvent } from "./events";
import { timeUp } from "./job-runs";
import { mailTeamAlert } from "./mails";
import { closeMeeting, getCloudRecording, meetingFor, startCloudRecording, stopCloudRecording, CallServiceError, type CloudRecording } from "./realtime";
import { abortMultipart, completeMultipart, listParts, presignPart, startMultipart } from "./storage";

// ---------------------------------------------------------------------------------------------
// Recordings of live sessions (the user's Cloudflare guide, 2026-12-17: "recording with consent", kept in our storage).
// The artist records the session for the learner to rewatch: Cloudflare records it in its cloud (lib/realtime.ts) from when
// they press Start recording in the session room until they press Stop recording (the user, 2026-12-18), leave, everyone
// has left, or the session is settled. With both of them there or with the artist on their own for a learner who isn't
// coming (VideoRoom; the user, 2026-12-13). Each Start after a Stop records another part, and all are kept, as parts,
// until the session is over and they're all copied: then the video worker joins them into one video (the user,
// 2026-12-19: "will be one stitched video"; worker/video-worker.ts claimJoin).
//
// Cloudflare keeps a recording for 7 days, so each one is copied into our own storage, in 32 MB pieces, a few each time
// the scheduled jobs run, and then it's the session's recording as before: the replay on the session page, in the
// learner's library, and for our team. It's kept as the one piece of a recording (lib/storage-keys.ts: a folder, with
// the piece named by where it starts), which /api/media plays as it is until the video worker has made it ready: joined
// into one video and compressed for keeping (worker/encode.ts RECORDING_PLAN, 900 kbps at 720p).
// ---------------------------------------------------------------------------------------------

/** Cloudflare's states while it has a recording: going (or about to), being saved, saved, or failed. */
const GOING = ["INVOKED", "RECORDING", "PAUSED"] as const;
const OPEN = [...GOING, "UPLOADING"] as const;
/** The size of each piece copied, and the most tries a copy gets before our team is told. */
const PIECE = 32 * 1024 ** 2;
const COPY_TRIES = 6;
/** Cloudflare deletes its copy after 7 days: one not copied by then is lost. */
const KEPT_BY_CLOUDFLARE_MS = 7 * 86_400_000;

type Row = {
  id: string;
  booking_id: string;
  status: string;
  seconds: number | null;
  size: number | null;
  started_at: string | null;
  file_id: string | null;
  copy_key: string | null;
  copy_upload_id: string | null;
  copy_attempts: number;
  created_at: string;
};

const inList = (list: readonly string[]) => list.map((s) => `'${s}'`).join(",");

/** Whether a recording of the session is going (or starting) now, as Cloudflare last said. */
export async function recordingNow(bookingId: string): Promise<boolean> {
  return !!(await one(`SELECT 1 FROM call_recordings WHERE booking_id = ? AND status IN (${inList(GOING)})`, bookingId));
}

/** How long what Cloudflare said about a recording going holds before the artist's room has it asked again. */
const FRESH_MS = 20_000;

/**
 * Whether a recording of the session is going now, asking Cloudflare again about one it said was going more than
 * FRESH_MS ago. One can stop by itself (nobody in the call for a minute) or fail: the artist's room then asks for a new
 * one straight away, rather than when the scheduled jobs next look.
 */
export async function recordingNowChecked(bookingId: string): Promise<boolean> {
  const stale = await one(
    `SELECT 1 FROM call_recordings WHERE booking_id = ? AND status IN (${inList(GOING)}) AND (checked_at IS NULL OR checked_at < ?)`,
    bookingId, new Date(Date.now() - FRESH_MS).toISOString(),
  );
  if (stale) await checkCallRecordings(bookingId);
  return recordingNow(bookingId);
}

/** How long after a session ends the site waits for Cloudflare to finish saving its recording. */
const SAVE_WAIT_MS = 2 * 3_600_000;

/**
 * Where a session's recording stands once the session is over, for settling it (lib/bookings.ts): a learner who wasn't
 * there gets it as a recording, and with none at all, it's as if neither joined (the user, late 2026-12-15). "saved":
 * Cloudflare saved some of it. "none": nothing was. "saving": Cloudflare is still saving it (it takes a minute or so
 * once a recording stops, and says it's 0 seconds long until then), so the session is settled at a later run. One still
 * going is stopped first, as the session is over. SAVE_WAIT_MS after the end (`endedAt`), one Cloudflare still hasn't
 * finished counts as saved if it had begun recording.
 */
export async function sessionRecordingState(bookingId: string, endedAt: string): Promise<"saved" | "none" | "saving"> {
  await stopSessionRecordings(bookingId);
  await checkCallRecordings(bookingId);
  const rows = await all<Row>("SELECT * FROM call_recordings WHERE booking_id = ? ORDER BY created_at", bookingId);
  const empty = (r: Row) => (r.seconds != null && Number(r.seconds) <= 0) || (r.size != null && Number(r.size) <= 0);
  if (rows.some((r) => r.status === "copied" || (r.status === "UPLOADED" && !empty(r)))) return "saved";
  const open = rows.filter((r) => (OPEN as readonly string[]).includes(r.status));
  if (!open.length) return "none";
  if (Date.now() - Date.parse(endedAt) < SAVE_WAIT_MS) return "saving";
  return open.some((r) => r.status !== "INVOKED") ? "saved" : "none";
}

/** Saves where a recording stands, as Cloudflare says. One already copied or lost is left as it is. */
async function save(id: string, c: CloudRecording) {
  await run(
    `UPDATE call_recordings SET status = ?, seconds = COALESCE(?, seconds), size = COALESCE(?, size), started_at = COALESCE(?, started_at),
       stopped_at = COALESCE(?, stopped_at), checked_at = ? WHERE id = ? AND status NOT IN ('copied','lost')`,
    c.status, c.recording_duration ?? null, c.file_size ?? null, c.started_time ?? null, c.stopped_time ?? null, nowIso(), id,
  );
}

/**
 * Asks Cloudflare where the session's recordings stand (all sessions' with no `bookingId`): one that stopped when
 * everyone left is over, and one saved is ready to copy.
 */
export async function checkCallRecordings(bookingId?: string) {
  const rows = await all<Row>(
    `SELECT * FROM call_recordings WHERE status IN (${inList(OPEN)})${bookingId ? " AND booking_id = ?" : ""} ORDER BY created_at`,
    ...(bookingId ? [bookingId] : []),
  );
  for (const r of rows) {
    if (!bookingId && timeUp()) break;
    try {
      await save(r.id, await getCloudRecording(r.id));
    } catch (err) {
      if (err instanceof CallServiceError && err.status === 404) await lose(r, "Cloudflare has no such recording.");
      else console.error(`[recordings] Couldn't check recording ${r.id} of session ${r.booking_id}.`, err);
    }
  }
}

/**
 * Starts recording the session, if it isn't already being recorded. Asked by the artist's room (api/rooms/[id]/recording)
 * when they press Start recording, and again if it stopped by itself while they want it going. Two asks at once start
 * one recording.
 */
export async function startSessionRecording(b: { id: string; ends_at: string; recording_consent: number | boolean | null }): Promise<{ recording: boolean; error?: string }> {
  if (!b.recording_consent) return { recording: false };
  await checkCallRecordings(b.id);
  if (await recordingNow(b.id)) return { recording: true };
  const now = nowIso();
  const claimed = await run(
    "UPDATE bookings SET call_recording_claim_at = ? WHERE id = ? AND (call_recording_claim_at IS NULL OR call_recording_claim_at < ?)",
    now, b.id, new Date(Date.now() - 30_000).toISOString(),
  );
  if (!claimed.changes) return { recording: await recordingNow(b.id) };
  try {
    const meetingId = await meetingFor(b.id);
    // At most until 4 hours after the booked end: it stops when everyone has left, well before that.
    const c = await startCloudRecording(meetingId, (Date.parse(b.ends_at) + 4 * 3_600_000 - Date.now()) / 1000);
    await run(
      "INSERT INTO call_recordings (id, booking_id, status, started_at, checked_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING",
      c.id, b.id, c.status, c.started_time ?? now, now,
    );
    await logEvent("booking", b.id, "recording_started", null);
    return { recording: true };
  } catch (err) {
    console.error(`[recordings] Couldn't start recording session ${b.id}.`, err);
    return { recording: false, error: "The recording didn’t start. We’re trying again." };
  } finally {
    await run("UPDATE bookings SET call_recording_claim_at = NULL WHERE id = ?", b.id);
  }
}

/** Stops the session's recordings that are going (the artist pressed Stop recording or left, or the session is over). */
export async function stopSessionRecordings(bookingId: string) {
  for (const r of await all<Row>(`SELECT * FROM call_recordings WHERE booking_id = ? AND status IN (${inList(GOING)})`, bookingId)) {
    try {
      await save(r.id, await stopCloudRecording(r.id));
    } catch (err) {
      // Already stopped (everyone left, say): where it stands now.
      await getCloudRecording(r.id).then((c) => save(r.id, c), () => {});
      if (!(err instanceof CallServiceError && err.status >= 400 && err.status < 500)) console.error(`[recordings] Couldn't stop recording ${r.id}.`, err);
    }
  }
}

/**
 * The session is settled: its recording stops, and its meeting closes, so nobody can join it or record it again.
 */
export async function closeSessionCall(bookingId: string) {
  await stopSessionRecordings(bookingId);
  const b = await one<{ call_meeting_id: string | null }>("SELECT call_meeting_id FROM bookings WHERE id = ?", bookingId);
  if (b?.call_meeting_id) {
    await closeMeeting(b.call_meeting_id).catch((err) => console.error(`[recordings] Couldn't close the meeting of session ${bookingId}.`, err));
  }
  // Their passes to it are no use now: not kept.
  await run("UPDATE bookings SET call_artist_pass = NULL, call_learner_pass = NULL WHERE id = ?", bookingId);
}

/** A recording that can't be had: Cloudflare no longer has it, or it was never saved. Our team is told. */
async function lose(r: Row, why: string) {
  const done = await run("UPDATE call_recordings SET status = 'lost', error = ? WHERE id = ? AND status NOT IN ('copied','lost')", why, r.id);
  if (!done.changes) return;
  if (r.copy_key && r.copy_upload_id) await abortMultipart(r.copy_key, r.copy_upload_id).catch(() => {});
  await logEvent("booking", r.booking_id, "recording_lost", null, { why });
  await mailTeamAlert(
    "A session recording couldn’t be saved",
    [`A recording of a live session couldn’t be copied into our storage: ${why}`, "Its case file shows the session and what happened."],
    `/admin/cases/${r.booking_id}`,
  ).catch((err) => console.error("[recordings] Couldn't email our team about a lost recording.", err));
}

/**
 * The scheduled step: where recordings stand, then copying saved ones into our storage, a few pieces at a time, until
 * this run's time is up (the next run carries on).
 */
export async function settleCallRecordings() {
  await checkCallRecordings();
  const due = await all<Row>(
    "SELECT * FROM call_recordings WHERE status = 'UPLOADED' AND (copy_after IS NULL OR copy_after <= ?) ORDER BY created_at",
    nowIso(),
  );
  for (const r of due) {
    if (timeUp()) break;
    try {
      await copy(r);
    } catch (err) {
      const tries = r.copy_attempts + 1;
      console.error(`[recordings] Copying recording ${r.id} of session ${r.booking_id} stopped (try ${tries}).`, err);
      if (tries >= COPY_TRIES || Date.now() - Date.parse(r.created_at) > KEPT_BY_CLOUDFLARE_MS) {
        await lose(r, `copying it failed ${tries} times (${(err as Error).message.slice(0, 200)})`);
      } else {
        // A little later each time: 2, 4, 8, 16, 32 minutes.
        const later = new Date(Date.now() + 2 ** tries * 60_000).toISOString();
        await run("UPDATE call_recordings SET copy_attempts = ?, copy_after = ? WHERE id = ?", tries, later, r.id);
      }
    }
  }
}

/**
 * Copies one saved recording from Cloudflare into our storage, piece by piece, carrying on from the pieces already in.
 * Once all are in, it's the session's: a file of the artist's, a part of the session's recording, and the replay.
 */
async function copy(r: Row) {
  const c = await getCloudRecording(r.id);
  await save(r.id, c);
  if (c.status !== "UPLOADED") return;
  // Its learner deleted their account or learner profile since the session: their recordings went with it, for the
  // artist too (privacy policy), so one Cloudflare saved after that isn't kept either (logic audit 2026-12-18, #5).
  if (await learnerGone(r.booking_id)) return await drop(r);
  if (!c.download_url || !c.file_size) {
    if (c.recording_duration === 0 || c.file_size === 0) await lose(r, "Cloudflare saved nothing (it recorded no time).");
    else throw new Error("Cloudflare gave no link to the recording yet.");
    return;
  }
  const size = c.file_size;
  const booking = (await one<{ expert_id: string }>("SELECT expert_id FROM bookings WHERE id = ?", r.booking_id))!;
  let { copy_key: key, copy_upload_id: uploadId, file_id: fileId } = r;
  let parts = key && uploadId ? await listParts(key, uploadId) : null;
  if (!key || !uploadId || !fileId || !parts) {
    // A fresh start: its file's id, and its place in storage, as the browser's recordings were kept.
    fileId = newId();
    key = `${booking.expert_id}/recording/${r.booking_id}-${fileId}/${"0".repeat(12)}.mp4`;
    uploadId = await startMultipart(key, "video/mp4");
    await run("UPDATE call_recordings SET file_id = ?, copy_key = ?, copy_upload_id = ? WHERE id = ?", fileId, key, uploadId, r.id);
    parts = [];
  }
  const count = Math.ceil(size / PIECE);
  const sizeOf = (n: number) => Math.min(PIECE, size - (n - 1) * PIECE);
  const have = new Set(parts.filter((p) => p.size === sizeOf(p.part)).map((p) => p.part));
  for (let n = 1; n <= count; n++) {
    if (have.has(n)) continue;
    if (timeUp()) return;
    const from = (n - 1) * PIECE;
    const to = from + sizeOf(n) - 1;
    const got = await fetch(c.download_url, { headers: { Range: `bytes=${from}-${to}` }, signal: AbortSignal.timeout(120_000), cache: "no-store" });
    if (got.status !== 206 && !(got.status === 200 && count === 1)) throw new Error(`Cloudflare answered ${got.status} for piece ${n}.`);
    const bytes = new Uint8Array(await got.arrayBuffer());
    if (bytes.length !== sizeOf(n)) throw new Error(`Piece ${n} came as ${bytes.length} bytes, not ${sizeOf(n)}.`);
    const put = await fetch(await presignPart(key, uploadId, n, 900), { method: "PUT", body: bytes, signal: AbortSignal.timeout(120_000) });
    if (!put.ok) throw new Error(`Storage answered ${put.status} for piece ${n}.`);
    have.add(n);
  }
  const inStorage = (await listParts(key, uploadId)) ?? [];
  if (inStorage.filter((p) => p.part <= count && p.size === sizeOf(p.part)).length !== count) throw new Error("Storage is missing pieces of it.");
  if (await learnerGone(r.booking_id)) return await drop(r, key, uploadId);
  await completeMultipart(key, uploadId, inStorage.filter((p) => p.part <= count).sort((a, b) => a.part - b.part));
  const folder = key.slice(0, key.lastIndexOf("/"));
  const now = nowIso();
  const id = fileId;
  // Saved only while its learner still has that side, checked in the same step: a deletion at the same moment either
  // finds it and deletes it with the rest, or is found here (learnerGone).
  const kept = await tx(async () => {
    if (await learnerGone(r.booking_id)) return false;
    // Ordered with the session's other parts by when it began.
    await run("INSERT INTO files (id, owner_id, kind, path, mime, size) VALUES (?, ?, 'recording', ?, 'video/mp4', ?) ON CONFLICT (id) DO NOTHING", id, booking.expert_id, folder, size);
    await run(
      "INSERT INTO recordings (file_id, booking_id, created_at, shrunk_at, original_size) VALUES (?, ?, ?, ?, ?) ON CONFLICT (file_id) DO NOTHING",
      id, r.booking_id, c.started_time ?? r.started_at ?? now, now, size,
    );
    await run("UPDATE bookings SET recording_file = ? WHERE id = ?", id, r.booking_id);
    await run("UPDATE call_recordings SET status = 'copied', copy_upload_id = NULL, error = NULL WHERE id = ?", r.id);
    return true;
  });
  if (!kept) {
    await removeStored({ id, kind: "recording", path: folder, mime: "video/mp4" });
    return await drop(r);
  }
  await logEvent("booking", r.booking_id, "recording_saved", null, { seconds: Math.round(c.recording_duration ?? 0), bytes: size, file_id: fileId });
}

/**
 * Whether a session's learner has deleted their account, or their learner profile, since it began: the recordings of
 * their sessions are deleted with it, for the artist too (privacy policy; lib/profile-delete.ts).
 */
async function learnerGone(bookingId: string) {
  return !!(await one(
    `SELECT 1 FROM bookings b JOIN users u ON u.id = b.user_id
      WHERE b.id = ? AND (u.password_hash = 'deleted' OR u.deleted_at IS NOT NULL OR (u.learner_left_at IS NOT NULL AND u.learner_left_at >= b.starts_at))`,
    bookingId,
  ));
}

/** A recording not kept, as its learner deleted their side meanwhile (learnerGone): what was copied of it goes too. */
async function drop(r: Row, key?: string | null, uploadId?: string | null) {
  if (key && uploadId) await abortMultipart(key, uploadId).catch(() => {});
  const why = "Not kept: the learner deleted their account or learner profile after the session";
  const done = await run("UPDATE call_recordings SET status = 'lost', copy_upload_id = NULL, error = ? WHERE id = ? AND status NOT IN ('copied','lost')", why, r.id);
  if (done.changes) await logEvent("booking", r.booking_id, "recording_lost", null, { why });
}
