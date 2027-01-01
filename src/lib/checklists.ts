import "server-only";
import { all, one, run, newId, nowIso, parseJson, tx } from "./db";
import {
  CHECKLIST_NOTE_MAX,
  CHECKLIST_VERSION,
  TUTORIAL_CHECKLIST,
  sessionAfterChecklist,
  sessionBeforeChecklist,
  tutorialChecklist,
  type ChecklistItem,
} from "./checklist-items";
import { mailTeamAlert } from "./mails";
import { notifyPayout } from "./notifications";
import { claimReminder, forgetUnsent } from "./reminders";
import { timeUp } from "./job-runs";
import { after } from "next/server";

// ---------------------------------------------------------------------------------------------
// Artists' checklists (the user, 2026-12-12; the items are in checklist-items.ts).
//   Tutorials: every item ticked to publish a look, bound to its video. A look already on sale (or off sale until it's
//   fixed) gets a new video only once it's ticked, before the upload, and the tick goes with that video when it's
//   ready. Looks published before checklists began stay on sale, and their artist is asked to tick them.
//   Live sessions: the artist reads the checklist and says they're ready before they can join. Afterwards they tick
//   what they did and send it, explaining anything they didn't tick; their pay for the session waits for it.
// ---------------------------------------------------------------------------------------------

type Result = { ok: true } | { error: string };
type Ticked = { id: string; text: string; ticked: boolean };

/** The items as they were shown, each with whether it was ticked: what's kept. */
const asShown = (items: readonly ChecklistItem[], ticked: Set<string>) =>
  JSON.stringify(items.map((i) => ({ id: i.id, text: i.text, ticked: ticked.has(i.id) })));

const insert = async (c: { kind: string; userId: string; lookId?: string | null; videoFile?: string | null; bookingId?: string | null; items: string; note?: string | null }) =>
  Number(
    (await run(
      "INSERT OR IGNORE INTO checklists (id, kind, user_id, look_id, video_file, booking_id, version, items, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      newId(), c.kind, c.userId, c.lookId ?? null, c.videoFile ?? null, c.bookingId ?? null, CHECKLIST_VERSION, c.items, c.note ?? null,
    )).changes,
  ) > 0;

// --- Tutorials ---------------------------------------------------------------------------------

/** Whether the look's video `videoFile` was ticked off. */
export async function tutorialChecked(lookId: string, videoFile: string | null | undefined) {
  return !!videoFile && !!await one("SELECT 1 FROM checklists WHERE kind = 'tutorial' AND look_id = ? AND video_file = ?", lookId, videoFile);
}

/** A look on sale, or off sale until it's fixed, takes a new video only once it's ticked off, before the upload. */
export const tickBeforeUpload = (look: { status: string; held_at: string | null }) => look.status === "published" || !!look.held_at;

/** A video job still making a look's new video ready (video-jobs.ts videoJobState shows the same ones as processing). */
const PROCESSING = new Set(["queued", "running", "encoded"]);

/**
 * A draft's new video while it's made ready: the upload it came from, and whether it's ticked off yet (tickTutorial). Null
 * when none is being made ready.
 */
export async function processingVideoTicked(lookId: string): Promise<boolean | null> {
  const job = await one<{ status: string; source_file: string | null }>(
    "SELECT status, source_file FROM video_jobs WHERE look_id = ? ORDER BY created_at DESC, seq DESC LIMIT 1",
    lookId,
  );
  return job && PROCESSING.has(job.status) && job.source_file ? await tutorialChecked(lookId, job.source_file) : null;
}

/**
 * Ticks off the look's video as it is now (to publish it, or for a look on sale since before checklists began). A draft's
 * new video can be ticked off while it's made ready (the user, 2027-01-01: the checklist comes up in step 3, where the
 * video goes up, before step 4): the tick names the upload, and goes with the video once it's ready (bindUploadTick).
 */
export async function tickTutorial(lookId: string, artistId: string, ticked: string[]): Promise<Result> {
  const set = new Set(ticked);
  return await tx(async () => {
    // The look's latest video job first, locked: a video made ready meanwhile (video-jobs.ts finish) waits for this tick,
    // or this tick for it, so the tick always ends up with the video it was for.
    const job = await one<{ status: string; source_file: string | null }>(
      "SELECT status, source_file FROM video_jobs WHERE look_id = ? ORDER BY created_at DESC, seq DESC LIMIT 1 FOR UPDATE",
      lookId,
    );
    const look = await one<{ expert_id: string; video_file: string | null; kind: string | null; status: string; held_at: string | null }>(
      "SELECT expert_id, video_file, kind, status, held_at FROM looks WHERE id = ?",
      lookId,
    );
    if (!look || look.expert_id !== artistId) return { error: "That look isn’t yours." };
    // A look on sale, or off sale until it's fixed, ticks a new video before its upload instead (tickForUpload).
    const upload = job && PROCESSING.has(job.status) && !tickBeforeUpload(look) ? job.source_file : null;
    const video = upload ?? look.video_file;
    if (!video) return { error: "Upload your video first." };
    if (TUTORIAL_CHECKLIST.some((i) => !set.has(i.id))) return { error: "Tick every item: each one has to be true of your video." };
    if (!await tutorialChecked(lookId, video)) {
      await insert({ kind: "tutorial", userId: artistId, lookId, videoFile: video, items: asShown(tutorialChecklist(look.kind), set) });
    }
    return { ok: true } as const;
  });
}

/** How long a tick made before an upload lasts, so an upload that stopped can be carried on without ticking again. */
const UPLOAD_TICK_HOURS = 24;

/**
 * Before a new video of a look on sale is uploaded (api/uploads): every item ticked, or ticked for this upload in the
 * last day. Kept apart until the video is ready (bindUploadTick).
 */
export async function tickForUpload(lookId: string, artistId: string, ticked: string[] | undefined): Promise<Result> {
  const since = new Date(Date.now() - UPLOAD_TICK_HOURS * 3_600_000).toISOString();
  const recent = !!await one("SELECT 1 FROM checklists WHERE kind = 'tutorial' AND look_id = ? AND video_file IS NULL AND created_at > ?", lookId, since);
  const set = new Set(ticked ?? []);
  if (TUTORIAL_CHECKLIST.some((i) => !set.has(i.id))) {
    return recent ? { ok: true } : { error: "Tick each item of the checklist before you upload your new video." };
  }
  if (!recent) {
    const look = await one<{ kind: string | null }>("SELECT kind FROM looks WHERE id = ?", lookId);
    await insert({ kind: "tutorial", userId: artistId, lookId, items: asShown(tutorialChecklist(look?.kind), set) });
  }
  return { ok: true };
}

/**
 * A look's new video is ready (video-jobs.ts): the tick made before its upload goes with it (a look on sale), and so does
 * one made while it was being made ready (a draft's, tickTutorial), which named its upload (`upload`).
 */
export async function bindUploadTick(lookId: string, videoFile: string, uploadedBy: string, upload?: string | null) {
  if (upload) await run("UPDATE checklists SET video_file = ? WHERE kind = 'tutorial' AND look_id = ? AND video_file = ?", videoFile, lookId, upload);
  await run(
    `UPDATE checklists SET video_file = ? WHERE id = (
       SELECT id FROM checklists WHERE kind = 'tutorial' AND look_id = ? AND video_file IS NULL AND created_at <= ? ORDER BY created_at DESC LIMIT 1)`,
    videoFile, lookId, uploadedBy,
  );
}

// --- Changes to a tutorial on sale ---------------------------------------------------------------
// The user, 2026-12-15: "whenever artists edit published tutorial, they should be given the checklist to verify before
// submitting". Each change its artist saves, whatever it is (details, photos, timestamps, captions, a product added or
// removed), waits for every item to be ticked, every time (components/EditChecklist.tsx asks). A new video has its own,
// before the upload (tickForUpload). Our team's changes don't ask.

export const EDIT_TICKS_MISSING = "Tick each item of the checklist before you save this change.";

/**
 * Whether a change to this look needs its artist's ticks: it's on sale as a tutorial, and they're the one changing it.
 * `sellsTutorial`: whether it's sold as a tutorial once the change is saved (the details form can change that).
 */
export const editAsksTicks = (look: { status: string; sell_tutorial: number; expert_id: string }, userId: string, sellsTutorial = !!look.sell_tutorial) =>
  look.status === "published" && sellsTutorial && look.expert_id === userId;

/** Every item ticked, by the ids sent with the change. */
export const allTicked = (ticked: readonly string[]) => {
  const set = new Set(ticked);
  return TUTORIAL_CHECKLIST.every((i) => set.has(i.id));
};

/**
 * Keeps an artist's ticks for a change to their tutorial on sale, with what changed (`what`, for our team). They count
 * for its video as it is now too, if that wasn't ticked yet (a look on sale since before checklists began).
 */
export async function keepEditTicks(look: { id: string; video_file: string | null; kind?: string | null }, userId: string, what: string) {
  const items = asShown(tutorialChecklist(look.kind), new Set(TUTORIAL_CHECKLIST.map((i) => i.id)));
  await insert({ kind: "tutorial_edit", userId, lookId: look.id, videoFile: look.video_file, items, note: what });
  if (look.video_file && !await tutorialChecked(look.id, look.video_file)) {
    await insert({ kind: "tutorial", userId, lookId: look.id, videoFile: look.video_file, items });
  }
}

// --- Live sessions -------------------------------------------------------------------------------

export type SentChecklist = { items: Ticked[]; note: string | null; created_at: string };

/** What an artist sent for a session, before or after it. */
export async function sessionChecklist(bookingId: string, kind: "session_before" | "session_after"): Promise<SentChecklist | null> {
  const row = await one<{ items: string; note: string | null; created_at: string }>("SELECT items, note, created_at FROM checklists WHERE kind = ? AND booking_id = ?", kind, bookingId);
  return row ? { items: parseJson<Ticked[]>(row.items, []), note: row.note, created_at: row.created_at } : null;
}

/**
 * The kind of look a live session was booked for, as it was booked (lib/snapshots.ts): its checklists name what the look
 * covers (checklist-items.ts sessionBeforeChecklist and the rest). Sessions booked before versions were kept use the look
 * as it is now.
 */
export const bookedLookKind = async (bookingId: string) =>
  (
    await one<{ kind: string | null }>(
      `SELECT COALESCE(s.kind, l.kind) AS kind FROM bookings b
         LEFT JOIN look_snapshots s ON s.id = b.snapshot_id
         LEFT JOIN looks l ON l.id = b.look_id
        WHERE b.id = ?`,
      bookingId,
    )
  )?.kind ?? null;

/** Whether the artist has said they're ready for a session: they can join only then. */
export const readyToTeach = async (bookingId: string) => !!await one("SELECT 1 FROM checklists WHERE kind = 'session_before' AND booking_id = ?", bookingId);

/** The artist has read the before-session checklist and is ready. */
export async function markReady(bookingId: string, artistId: string): Promise<Result> {
  const b = await one<{ expert_id: string; status: string }>("SELECT expert_id, status FROM bookings WHERE id = ?", bookingId);
  if (!b || b.expert_id !== artistId) return { error: "That session isn’t yours." };
  if (b.status !== "confirmed") return { error: "This session isn’t going ahead." };
  const list = sessionBeforeChecklist(await bookedLookKind(bookingId));
  await insert({ kind: "session_before", userId: artistId, bookingId, items: asShown(list, new Set(list.map((i) => i.id))) });
  return { ok: true };
}

/**
 * SQL, true for a session (aliased `b`) whose pay waits for its artist's after-session checklist: it went ahead (with the
 * learner, or recorded for them when they weren't there: the user, 2026-12-13), ended once checklists had begun, and
 * they haven't sent it.
 */
export const AFTER_FORM_MISSING_SQL = (b = "b") =>
  `(${b}.status IN ('completed','no_show_user') AND ${b}.ends_at >= COALESCE((SELECT value FROM settings WHERE key = 'checklists_since'), '9999')
    AND NOT EXISTS (SELECT 1 FROM checklists c WHERE c.kind = 'session_after' AND c.booking_id = ${b}.id))`;

/** Whether this session's artist still has to send their after-session checklist. */
export const afterChecklistDue = async (bookingId: string) => !!await one(`SELECT 1 FROM bookings b WHERE b.id = ? AND ${AFTER_FORM_MISSING_SQL("b")}`, bookingId);

/**
 * The artist's after-session checklist: what they did, and a note on anything they didn't tick (our team hears about
 * it; their pay still goes as usual, unless the learner reports a problem). Their pay for it goes once it's sent.
 */
export async function sendAfterChecklist(bookingId: string, artistId: string, ticked: string[], note: string): Promise<Result> {
  const b = await one<{ expert_id: string; status: string; learner: string }>(
    "SELECT b.expert_id, b.status, u.display_name AS learner FROM bookings b JOIN users u ON u.id = b.user_id WHERE b.id = ?",
    bookingId,
  );
  if (!b || b.expert_id !== artistId) return { error: "That session isn’t yours." };
  if (b.status !== "completed" && b.status !== "no_show_user") return { error: "You can send this once the session is over." };
  // Recorded for a learner who wasn't there (the user, 2026-12-13): no questions to answer.
  const list = sessionAfterChecklist(await bookedLookKind(bookingId), b.status === "no_show_user");
  const set = new Set(ticked.filter((id) => list.some((i) => i.id === id)));
  const missed = list.filter((i) => !set.has(i.id));
  const words = note.replace(/\s+/g, " ").trim().slice(0, CHECKLIST_NOTE_MAX);
  if (missed.length && words.length < 10) return { error: "Say what happened with the items you didn’t tick." };
  if (!await insert({ kind: "session_after", userId: artistId, bookingId, items: asShown(list, set), note: words || null })) {
    return { error: "You’ve sent this already." };
  }
  if (missed.length) {
    await mailTeamAlert(
      "An artist didn’t tick everything after a session",
      [
        `After their session with ${b.learner}, they didn’t tick: ${missed.map((i) => `“${i.text}”`).join(" ")}`,
        `They said: “${words}”`,
        "Their pay for it goes as usual unless the learner reports a problem.",
      ],
      `/sessions/${bookingId}`,
      "orders",
    ).catch(() => {});
  }
  // Paid with the next run of the payouts once its 72 hours are up; now, if they already are: after the answer goes,
  // where there's a request (the timer's next run pays it if that doesn't finish), else waited for.
  const pay = () => import("./payouts").then((m) => m.releaseDuePayouts(artistId)).catch((err) => console.error("[checklists] Paying after a checklist failed.", err));
  try {
    after(pay);
  } catch {
    await pay();
  }
  return { ok: true };
}

/**
 * An artist who hasn't sent their after-session checklist is reminded 24 hours and 3 days after the session ended (the
 * user, 2026-12-15). They were first asked as it ended (lib/bookings.ts), and they're paid for it only once it's in.
 */
export const AFTER_CHECKLIST_REMINDER_HOURS = [24, 72] as const;

/** When the session really ended: when someone ended it by leaving, else its booked end, or later if it ran over (sessionEnd in lib/bookings.ts). */
const SESSION_ENDED_SQL = (b = "b") => `COALESCE(${b}.ended_at, GREATEST(${b}.ends_at, COALESCE(${b}.expert_seen_at, '')))`;

/** Pay for the session still owed to the artist: what they earned from it, less anything taken back by a refund. */
const PAY_OWED_SQL = (b = "b") =>
  `(SELECT COALESCE(SUM(e.amount_cents), 0) FROM ledger e WHERE e.payment_id = ${b}.payment_id AND e.type IN ('earning','reversal')) > 0`;

/**
 * Reminds the artists who haven't sent a session's after-session checklist, AFTER_CHECKLIST_REMINDER_HOURS after it
 * ended: their pay for it waits for it however long it takes (lib/payouts.ts). Run with the payouts.
 */
export async function remindAfterChecklists() {
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const [first, last] = AFTER_CHECKLIST_REMINDER_HOURS;
  const due = await all<{ id: string; expert_id: string; learner: string }>(
    `SELECT b.id, b.expert_id, u.display_name AS learner FROM bookings b JOIN users u ON u.id = b.user_id
      WHERE ${AFTER_FORM_MISSING_SQL("b")} AND ${PAY_OWED_SQL("b")} AND b.checklist_reminded_at IS NULL AND ${SESSION_ENDED_SQL("b")} <= ?`,
    ago(first),
  );
  for (const b of due) {
    if (timeUp()) break;
    if (!Number((await run("UPDATE bookings SET checklist_reminded_at = ? WHERE id = ? AND checklist_reminded_at IS NULL", nowIso(), b.id)).changes)) continue;
    const reminder = await claimReminder({ kind: "after_checklist", refId: b.id, userId: b.expert_id, step: "once" });
    await notifyPayout(b.expert_id, {
      title: "Your session checklist isn’t in yet",
      body: `Tick what you did in your session with ${b.learner}, and send it. We can pay you for the session only once it’s in.`,
      path: `/sessions/${b.id}#after-h`,
      ref: b.id,
      reminder: reminder ?? undefined,
    });
    await forgetUnsent(reminder);
  }
  // The second and last reminder, at least a day after the first: a session that ended days ago isn't asked twice at once.
  const again = await all<{ id: string; expert_id: string; learner: string }>(
    `SELECT b.id, b.expert_id, u.display_name AS learner FROM bookings b JOIN users u ON u.id = b.user_id
      WHERE ${AFTER_FORM_MISSING_SQL("b")} AND ${PAY_OWED_SQL("b")} AND b.checklist_reminded_again_at IS NULL
        AND b.checklist_reminded_at <= ? AND ${SESSION_ENDED_SQL("b")} <= ?`,
    ago(first),
    ago(last),
  );
  for (const b of again) {
    if (timeUp()) break;
    if (!Number((await run("UPDATE bookings SET checklist_reminded_again_at = ? WHERE id = ? AND checklist_reminded_again_at IS NULL", nowIso(), b.id)).changes)) continue;
    const reminder = await claimReminder({ kind: "after_checklist", refId: b.id, userId: b.expert_id, step: "again" });
    await notifyPayout(b.expert_id, {
      title: "Your pay for a session is waiting for your checklist",
      body: `You still haven’t sent the checklist for your session with ${b.learner}. Tick what you did in it, and send it: we can’t pay you for the session until it’s in.`,
      path: `/sessions/${b.id}#after-h`,
      ref: b.id,
      reminder: reminder ?? undefined,
    });
    await forgetUnsent(reminder);
  }
}
