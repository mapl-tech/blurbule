import "server-only";
import { one, run, nowIso } from "./db";
import { notifyModeration } from "./notifications";
import { logAdmin } from "./admin-log";
import { REVIEW_NOTE_MAX } from "./look-kinds";
import { lookLeftSale } from "./off-sale";

// ---------------------------------------------------------------------------------------------
// Off sale until it's fixed (the user, 2026-12-12). A tutorial must be spoken in English, with clear sound and a sharp,
// good-quality picture. When our team's check finds one that isn't, it comes off sale while its artist fixes it:
// learners can't find or buy it, and those who bought it keep watching. The artist uploads a better video, which brings
// it back to our team's check (studio.reviewAgain), and once our team has checked it, it's back on sale. Unlike a
// takedown (lib/moderation.ts), the artist can put it right. Putting it back doesn't give it the Verified badge: that is
// earned by a learner's checklist for the new video (lib/badge.ts).
// ---------------------------------------------------------------------------------------------

type HeldLook = { expert_id: string; title: string; status: string; removed_at: string | null; held_at: string | null; deleted_at: string | null; unpaid_at: string | null };
const lookFor = async (lookId: string) =>
  await one<HeldLook>("SELECT expert_id, title, status, removed_at, held_at, deleted_at, unpaid_at FROM looks WHERE id = ?", lookId);

/** Takes a published look off sale until its artist fixes it, with our team's note saying what's wrong. */
export async function holdLook(lookId: string, note: string, adminId: string): Promise<boolean> {
  const l = await lookFor(lookId);
  // One line, ending with a full stop, as it's shown in sentences: "Our team says: … Upload a better video…".
  const said = note.replace(/\s+/g, " ").trim().slice(0, REVIEW_NOTE_MAX);
  const words = said && !/[.!?]$/.test(said) ? `${said}.` : said;
  if (!l || l.removed_at || l.held_at || l.status !== "published" || !words) return false;
  const now = nowIso();
  const done = Number(
    (await run(
      `UPDATE looks SET status = 'draft', held_at = ?, review_status = 'changes', review_note = ?, reviewed_at = ?
        WHERE id = ? AND status = 'published' AND held_at IS NULL AND removed_at IS NULL`,
      now, words, now, lookId,
    )).changes,
  );
  if (!done) return false;
  // Nobody can book it now: requests waiting for an answer are declined, and checkouts closed (lib/off-sale.ts).
  await lookLeftSale(lookId, { tellArtist: true, actorId: adminId });
  await logAdmin(adminId, "look_held", `“${l.title}” taken off sale until it’s fixed: ${words}`, { type: "look", id: lookId });
  await notifyModeration(l.expert_id, {
    title: `“${l.title}” is off sale until it’s fixed`,
    body: `Our team says: ${words} Upload a better video on the look’s page, and it goes back on sale once we’ve checked it. Learners who bought it can still watch it.`,
    path: `/studio/looks/${lookId}`,
    lookId,
  });
  return true;
}

/**
 * A look that was off sale, its fix checked by our team: back on sale. Not one its artist deleted since; and one hidden
 * until their look spots are paid for (lib/look-spots.ts) goes back on sale once they are.
 */
export async function putBackOnSale(lookId: string, adminId: string): Promise<boolean> {
  const l = await lookFor(lookId);
  if (!l?.held_at || l.removed_at || l.deleted_at) return false;
  const done = Number(
    (await run(
      `UPDATE looks SET status = CASE WHEN unpaid_at IS NULL THEN 'published' ELSE 'draft' END,
              unpaid_published = CASE WHEN unpaid_at IS NULL THEN unpaid_published ELSE 1 END,
              held_at = NULL, review_status = 'waiting', review_note = NULL, reviewed_at = ?
        WHERE id = ? AND held_at IS NOT NULL AND deleted_at IS NULL`,
      nowIso(), lookId,
    )).changes,
  );
  if (!done) return false;
  await logAdmin(adminId, "look_back_on_sale", `“${l.title}” fixed and back on sale`, { type: "look", id: lookId });
  await notifyModeration(l.expert_id, {
    title: l.unpaid_at ? `“${l.title}” is fixed` : `“${l.title}” is back on sale`,
    body: l.unpaid_at
      ? "Our team checked your new video. The look goes back on sale once your look spots are paid for: pay what you owe on your Looks page."
      : "Our team checked your new video, and learners can find and unlock the look again.",
    path: `/studio/looks/${lookId}`,
    lookId,
  });
  return true;
}
