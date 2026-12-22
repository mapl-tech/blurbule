import "server-only";
import { all, one, parseJson, nowIso } from "./db";
import { reportWindowEnd } from "./payments";
import { DISPUTE_AGAINST_SQL, hasBadge } from "./badge";

// ---------------------------------------------------------------------------------------------
// Where each checklist stands, for the admin pages (the user, 2026-12-13: "have information on video tutorials that
// have been put up, sessions that have occured, who the 2 parties were and whether they filled out the checklist forms
// (before upload and after it was watched)"). Only reads. The checklists themselves are lib/checklists.ts (the
// artist's) and lib/learner-checks.ts (the learner's).
//   The artist's, for a tutorial: ticked before its video went up, and kept with that video.
//   The artist's, for a live session: ready before joining, and what they did afterwards (their pay waits for it).
//   The learner's: within REPORT_HOURS of buying a tutorial, or of a session that took place.
// Checklists began when the site first ran with them (settings 'checklists_since'): what came before says so.
// ---------------------------------------------------------------------------------------------

/**
 * How one checklist stands. "done": sent or ticked (`missed`: items left unticked, so our team heard; `later`: ticked
 * only after the sale it's shown for). "due": not sent, with time left until `until`. "waiting": not sent, with no
 * deadline (an artist's after-session form: their pay waits for it). "late": its time ran out. "reported": the learner
 * reported a problem instead. "none": there isn't one, and `why`.
 */
export type CheckState =
  | { state: "done"; at: string; missed: number; later?: boolean }
  | { state: "due"; until: string }
  | { state: "waiting" }
  | { state: "late"; until: string }
  | { state: "reported"; at: string }
  | { state: "none"; why: string };

const BEFORE = "Before checklists began";

/** When checklists began: nothing earlier had one. */
export const checklistsSince = async () => (await one<{ value: string }>("SELECT value FROM settings WHERE key = 'checklists_since'"))?.value ?? "9999";

const unticked = (items: string) => parseJson<{ ticked: boolean }[]>(items, []).filter((i) => !i.ticked).length;

type PaymentLike = { id: string; kind: string; status: string; paid_at: string | null; ref_id: string };

/** The learner's checklist for a tutorial they bought, or a live session they took. */
export async function learnerCheckState(p: PaymentLike, sinceArg?: string): Promise<CheckState> {
  const since = sinceArg ?? (await checklistsSince());
  const sent = await one<{ items: string; created_at: string }>("SELECT items, created_at FROM learner_checks WHERE payment_id = ?", p.id);
  if (sent) return { state: "done", at: sent.created_at, missed: unticked(sent.items) };
  const report = await one<{ created_at: string }>("SELECT created_at FROM problem_reports WHERE payment_id = ?", p.id);
  if (report) return { state: "reported", at: report.created_at };
  if (!p.paid_at) return { state: "none", why: "Not paid yet" };
  let from = p.paid_at;
  if (p.kind === "live") {
    const b = await one<{ status: string; ends_at: string; expert_joined_at: string | null }>("SELECT status, ends_at, expert_joined_at FROM bookings WHERE id = ?", p.ref_id);
    if (!b) return { state: "none", why: "Session not found" };
    // A session the learner wasn't at was recorded for them (the user, 2026-12-13): they check the recording.
    if (b.status === "no_show_expert") return { state: "none", why: "None needed: the artist didn’t join" };
    if (b.status === "no_show_both") return { state: "none", why: b.expert_joined_at ? "None needed: nothing was recorded" : "None needed: neither joined" };
    if (b.status !== "completed" && b.status !== "no_show_user") {
      const ahead = ["confirmed", "requested"].includes(b.status) && b.ends_at > nowIso();
      return { state: "none", why: ahead ? "After the session" : "None needed: it didn’t go ahead" };
    }
    from = b.ends_at;
  }
  if (p.status === "refunded") return { state: "none", why: "None needed: refunded" };
  const until = reportWindowEnd(from);
  if (until > nowIso()) return { state: "due", until };
  return from < since ? { state: "none", why: BEFORE } : { state: "late", until };
}

type LookLike = { id: string; video_file: string | null; published_at: string | null };

const tickFor = async (lookId: string, videoFile: string) =>
  await one<{ created_at: string }>("SELECT created_at FROM checklists WHERE kind = 'tutorial' AND look_id = ? AND video_file = ?", lookId, videoFile);

/** The artist's checklist for a tutorial's video as it is now: ticked before it went up. */
export async function tutorialCheckState(look: LookLike, sinceArg?: string): Promise<CheckState> {
  const since = sinceArg ?? (await checklistsSince());
  if (!look.video_file) return { state: "none", why: "No video to tick" };
  const t = await tickFor(look.id, look.video_file);
  if (t) return { state: "done", at: t.created_at, missed: 0 };
  // Looks on sale from before checklists began stay on sale, and their artist is asked to tick them (lib/checklists.ts).
  return { state: "none", why: look.published_at && look.published_at < since ? "Not ticked: uploaded before checklists began" : "Not ticked" };
}

type Tick = { items: string; note: string | null; created_at: string };

/**
 * The artist's checklist for the video a learner bought: the one they checked (learner_checks.video_file), else the
 * look's video if it was there when they paid, else the last one ticked before they paid (it's been replaced since).
 * `bought`: that video, when it's known.
 */
export async function saleTutorialTick(look: LookLike & { video_at?: string | null }, sale: { id: string; paid_at: string | null }): Promise<{ tick: Tick | null; bought: string | null }> {
  const paidAt = sale.paid_at;
  if (!paidAt) return { tick: null, bought: null };
  const checked = (await one<{ video_file: string | null }>("SELECT video_file FROM learner_checks WHERE payment_id = ?", sale.id))?.video_file;
  const bought = checked ?? (look.video_file && (!look.video_at || look.video_at <= paidAt) ? look.video_file : null);
  const tick = bought
    ? await one<Tick>("SELECT items, note, created_at FROM checklists WHERE kind = 'tutorial' AND look_id = ? AND video_file = ?", look.id, bought)
    : await one<Tick>(
        "SELECT items, note, created_at FROM checklists WHERE kind = 'tutorial' AND look_id = ? AND video_file IS NOT NULL AND created_at <= ? ORDER BY created_at DESC LIMIT 1",
        look.id, paidAt,
      );
  return { tick: tick ?? null, bought };
}

/** The video in question for a tutorial sale. */
export type BoughtVideo = {
  /** The video the learner bought, while it's kept. */
  fileId: string | null;
  seconds: number | null;
  /** When the artist replaced it: a replaced video is deleted (lib/video-jobs.ts), so it can't be watched any more. */
  replacedAt: string | null;
  /** The look's video now, if it has one. */
  currentId: string | null;
};

/**
 * The video in question for a tutorial sale, for the Cases tab and the case file (the user, 2026-12-13: "include the
 * video in question"): the one the learner bought (saleTutorialTick), while it's still kept.
 */
export async function boughtVideo(lookId: string | null, sale: { id: string; paid_at: string | null }): Promise<BoughtVideo> {
  const none: BoughtVideo = { fileId: null, seconds: null, replacedAt: null, currentId: null };
  if (!lookId) return none;
  const lv = await one<{ video_file: string | null; video_seconds: number | null; published_at: string | null; video_at: string | null }>(
    "SELECT l.video_file, l.video_seconds, l.published_at, (SELECT f.created_at FROM files f WHERE f.id = l.video_file) AS video_at FROM looks l WHERE l.id = ?",
    lookId,
  );
  if (!lv) return none;
  const { bought } = await saleTutorialTick({ id: lookId, ...lv }, sale);
  const kept = bought && await one("SELECT 1 FROM files WHERE id = ?", bought) ? bought : null;
  if (kept) return { fileId: kept, seconds: kept === lv.video_file ? lv.video_seconds : null, replacedAt: null, currentId: lv.video_file };
  return { ...none, replacedAt: lv.video_file ? lv.video_at : null, currentId: lv.video_file };
}

/** How the artist's checklist stood for the video a learner bought (saleTutorialTick). */
export async function saleTutorialCheckState(look: LookLike & { video_at?: string | null }, sale: { id: string; paid_at: string | null }, sinceArg?: string): Promise<CheckState> {
  const since = sinceArg ?? (await checklistsSince());
  const paidAt = sale.paid_at;
  if (!paidAt) return { state: "none", why: "Not paid yet" };
  const { tick, bought } = await saleTutorialTick(look, sale);
  if (tick) return { state: "done", at: tick.created_at, missed: 0, later: tick.created_at > paidAt };
  if (!bought && !look.video_file) return { state: "none", why: "No video to tick" };
  return { state: "none", why: paidAt < since || (look.published_at && look.published_at < since) ? "Not ticked: uploaded before checklists began" : "Not ticked" };
}

type BookingLike = { id: string; status: string; starts_at: string; ends_at: string };

/** The artist's two checklists for a live session: ready before joining, and what they did afterwards. */
export async function artistSessionStates(b: BookingLike, sinceArg?: string): Promise<{ ready: CheckState; after: CheckState }> {
  const since = sinceArg ?? (await checklistsSince());
  const row = async (kind: string) => await one<{ items: string; created_at: string }>("SELECT items, created_at FROM checklists WHERE kind = ? AND booking_id = ?", kind, b.id);
  const before = await row("session_before");
  const after = await row("session_after");
  const now = nowIso();
  const ahead = ["confirmed", "requested"].includes(b.status) && b.ends_at > now;
  const held = b.status === "completed" || b.status === "no_show_user" || (b.status === "confirmed" && b.ends_at <= now);
  const ready: CheckState = before
    ? { state: "done", at: before.created_at, missed: 0 }
    : b.status === "requested"
      ? { state: "none", why: "Once they confirm" }
      : ahead
        ? { state: "due", until: b.starts_at }
        : b.status === "no_show_expert" || b.status === "no_show_both"
          ? { state: "none", why: b.status === "no_show_both" ? "None needed: neither joined" : "None needed: they didn’t join" }
          : held
            ? { state: "none", why: b.starts_at < since ? BEFORE : "Not ticked" }
            : { state: "none", why: "None needed: it didn’t go ahead" };
  const afterState: CheckState = after
    ? { state: "done", at: after.created_at, missed: unticked(after.items) }
    : b.status === "completed" || b.status === "no_show_user"
      ? b.ends_at < since
        ? { state: "none", why: BEFORE }
        : { state: "waiting" }
      : ahead
        ? { state: "none", why: "After the session" }
        : b.status === "confirmed" && b.ends_at <= now
          ? { state: "none", why: "Once it’s settled" }
          : { state: "none", why: b.status === "no_show_expert" ? "None needed: they didn’t join" : b.status === "no_show_both" ? "None needed: neither joined" : "None needed: it didn’t go ahead" };
  return { ready, after: afterState };
}

/** A checklist to show: whose and which (`label`), how it stands, and what kind it is (for its words). */
export type CheckItem = { label: string; s: CheckState; kind: "learner" | "tick" | "ready" | "after" };

/**
 * A live session's checklists: before it, whether the artist has said they're ready; once it was held, also their
 * after-session form and the learner's checklist. None for one that didn't go ahead. `after` is the artist's form.
 */
export async function sessionChecks(
  b: BookingLike,
  pay: { id: string; status: string; paid_at: string | null } | null,
  sinceArg?: string,
): Promise<{ items: CheckItem[]; after: CheckState }> {
  const since = sinceArg ?? (await checklistsSince());
  const { ready, after } = await artistSessionStates(b, since);
  const held = ["completed", "no_show_user", "no_show_expert"].includes(b.status) || (b.status === "confirmed" && b.ends_at <= nowIso());
  const items: CheckItem[] = [];
  if (b.status === "confirmed" || held) items.push({ label: "Artist ready", s: ready, kind: "ready" });
  if (held) {
    items.push({ label: "Artist’s after-session form", s: after, kind: "after" });
    if (pay) items.push({ label: "Learner’s checklist", s: await learnerCheckState({ ...pay, kind: "live", ref_id: b.id }, since), kind: "learner" });
  }
  return { items, after };
}

/** A tutorial sale's checklists: the artist's, ticked before the video they bought went up, and the learner's after it. */
export async function tutorialSaleChecks(
  look: LookLike & { video_at?: string | null },
  sale: { id: string; status: string; paid_at: string | null; ref_id: string },
  sinceArg?: string,
): Promise<CheckItem[]> {
  const since = sinceArg ?? (await checklistsSince());
  return [
    { label: "Artist, before upload", s: await saleTutorialCheckState(look, sale, since), kind: "tick" },
    { label: "Learner, after watching", s: await learnerCheckState({ ...sale, kind: "video" }, since), kind: "learner" },
  ];
}

/**
 * Whether a tutorial has been awarded the Verified badge, under the user's rule (2026-12-12: "the video gets a verified
 * badge once one person watches and completes the checklist with no complaint"; only people who paid for it count).
 * Awarded by the first learner who paid for it and wasn't refunded, ticked every item on their checklist for the video
 * that's up now, and complained about nothing: no problem report on that purchase and no report about the tutorial.
 * A new video starts again. Someone complaining later doesn't take it off (the user, 2026-12-13: "it stays but we have
 * the option to remove it"): our team can remove it (lib/admin-moderate.ts removeBadge), and it then stays off for that
 * video, whoever ticks next, until they put it back. Or awarded by our team's check of the video that's up now, which
 * its artist paid for (the user, 2026-12-17; lib/look-checks.ts). Once a check is paid for, only it can give the badge
 * until our team has passed it: learners' checklists don't count meanwhile (lib/badge.ts). Only reads. `shown`:
 * whether its page shows the Verified badge now (lib/badge.ts, the same rule in SQL): only on a published look sold as a
 * video tutorial (the user, 2026-12-15).
 */
export type BadgeState =
  /** `from`: whose checklist earned it ("Ana’s checklist"), or our team's check (lib/look-checks.ts). */
  | { state: "awarded"; at: string; from: string; shown: boolean }
  | { state: "removed"; at: string; by: string; note: string; shown: boolean }
  | { state: "not"; why: string; shown: boolean };

export async function verifiedBadgeState(look: { id: string; video_file: string | null; status: string }): Promise<BadgeState> {
  const shown = look.status === "published" && (await hasBadge(look.id));
  if (!look.video_file) return { state: "not", why: "No video yet", shown };
  const off = await one<{ at: string; by: string | null; note: string | null }>(
    `SELECT l.badge_removed_at AS at, u.name AS by, l.badge_removed_note AS note
       FROM looks l LEFT JOIN users u ON u.id = l.badge_removed_by
      WHERE l.id = ? AND l.badge_removed_at IS NOT NULL AND l.badge_removed_video = l.video_file`,
    look.id,
  );
  if (off) return { state: "removed", at: off.at, by: off.by ?? "our team", note: off.note ?? "", shown };
  const sent = await all<{ items: string; created_at: string; user_id: string; name: string; deleted: number; video_file: string | null; complained: number }>(
    `SELECT c.items, c.created_at, c.user_id, u.name, u.password_hash = 'deleted' AS deleted, c.video_file,
            (EXISTS (SELECT 1 FROM problem_reports r WHERE r.payment_id = p.id)
              OR EXISTS (SELECT 1 FROM reports r WHERE r.look_id = p.ref_id AND r.reporter_id = c.user_id)
              OR EXISTS (SELECT 1 FROM disputes d WHERE d.payment_id = p.id AND ${DISPUTE_AGAINST_SQL("d")})) AS complained
       FROM learner_checks c JOIN payments p ON p.id = c.payment_id JOIN users u ON u.id = c.user_id
      WHERE c.kind = 'video' AND p.kind = 'video' AND p.ref_id = ? AND p.status = 'paid' AND p.refunded_cents = 0
      ORDER BY c.created_at`,
    look.id,
  );
  const clean = sent.filter((c) => !c.complained && unticked(c.items) === 0);
  const won = clean.find((c) => c.video_file === look.video_file);
  // Our team's check of this video, which its artist paid for (the user, 2026-12-17): the same badge.
  const checked = await one<{ at: string; by: string | null }>(
    `SELECT k.checked_at AS at, u.name AS by FROM look_checks k LEFT JOIN users u ON u.id = k.checked_by
      WHERE k.look_id = ? AND k.status = 'passed' AND k.video_file = ? ORDER BY k.checked_at LIMIT 1`,
    look.id,
    look.video_file,
  );
  if (checked) return { state: "awarded", at: checked.at, from: `our team’s check${checked.by ? ` (${checked.by})` : ""}`, shown };
  // Paid for and not passed yet: only our check can give it the badge (the user, 2026-12-17).
  const open = await one<{ status: string }>("SELECT status FROM look_checks WHERE look_id = ? AND status IN ('pending','waiting','changes')", look.id);
  if (open) return { state: "not", why: open.status === "changes" ? "Our team asked for changes: only our check can give it now" : "Waiting for our team’s check, which alone can give it now", shown };
  if (won) return { state: "awarded", at: won.created_at, from: `${won.deleted ? "a deleted account" : won.name}’s checklist`, shown };
  if (clean.length) return { state: "not", why: "Earned by an earlier video", shown };
  if (sent.length) return { state: "not", why: "Every checklist had a problem", shown };
  const sales = (await one<{ n: number; kept: number }>(
    `SELECT COUNT(*) AS n, COUNT(CASE WHEN status = 'paid' AND refunded_cents = 0 THEN 1 END) AS kept
       FROM payments WHERE kind = 'video' AND ref_id = ? AND status IN ('paid','refunded')`,
    look.id,
  ))!;
  return { state: "not", why: !sales.n ? "No sales yet" : !sales.kept ? "Every sale had a refund" : "No checklist completed yet", shown };
}
