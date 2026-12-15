import "server-only";
import { all, one, parseJson, run } from "./db";

import { BIO_MIN } from "./profile-limits";
import { tutorialChecked } from "./checklists";
import { CHECKLIST_PROBLEM } from "./checklist-items";
import { CARD_WORKS } from "./card-sql";
export { BIO_MIN };

/**
 * Whether an artist has filled in their profile: the years, styles and bio learners see on their page. The profile form
 * takes all three together, so a bio and at least one style mean it has been saved.
 */
export async function hasArtistProfile(expertId: string): Promise<boolean> {
  const p = await one<{ bio: string; specialties: string }>("SELECT bio, specialties FROM expert_profiles WHERE user_id = ?", expertId);
  return !!p && p.bio.trim().length >= BIO_MIN && parseJson<string[]>(p.specialties, []).length > 0;
}

/**
 * A new video, or a product added or taken away, changes what learners get, so our team checks the look again: a
 * Verified look loses the badge until then, and a look sent back keeps the team's note, so they see what they asked for.
 */
export async function reviewAgain(lookId: string) {
  await run(
    `UPDATE looks SET review_status = 'waiting',
            review_note = CASE WHEN review_status = 'changes' THEN review_note END,
            reviewed_at = CASE WHEN review_status = 'changes' THEN reviewed_at END
      WHERE id = ? AND review_status != 'waiting'`,
    lookId,
  );
}

/**
 * A look learners have bought or booked: its tutorial paid for, or a live session for it booked past checkout. From then
 * on it can be unpublished but not deleted. It can still be changed: each learner keeps the look as it was at their
 * checkout, and the artist teaches that version (lib/snapshots.ts; the user, 2026-12-15, after Etsy). Refunds,
 * cancellations and deleted accounts don't undo it.
 * `look` is how the statement names the look's id, such as `looks.id`.
 */
export function lookTakenSql(look: string): string {
  return `(EXISTS (SELECT 1 FROM payments tp WHERE tp.kind = 'video' AND tp.ref_id = ${look} AND tp.paid_at IS NOT NULL)
    OR EXISTS (SELECT 1 FROM purchases tu WHERE tu.look_id = ${look})
    OR EXISTS (SELECT 1 FROM bookings tb WHERE tb.look_id = ${look} AND tb.status NOT IN ('pending_payment','expired')))`;
}

export async function lookTaken(lookId: string): Promise<boolean> {
  return !!(await one(`SELECT 1 FROM looks WHERE looks.id = ? AND ${lookTakenSql("looks.id")}`, lookId));
}

/**
 * SQL, true when learners have a look's tutorial (the user, 2026-12-15: "No new video once bought"): it's in someone's
 * library, or paid for and not refunded in full. They keep the video they paid for, so it can't be replaced.
 */
export function tutorialBoughtSql(look: string): string {
  return `(EXISTS (SELECT 1 FROM purchases vu WHERE vu.look_id = ${look})
    OR EXISTS (SELECT 1 FROM payments vp WHERE vp.kind = 'video' AND vp.ref_id = ${look} AND vp.paid_at IS NOT NULL
                  AND vp.refunded_cents < vp.total_cents))`;
}

/** Why a new video can't be uploaded for a look (api/uploads), shown to its artist. */
export const VIDEO_LOCKED = "Learners have bought this tutorial, so its video can’t be replaced. If something in it needs fixing, contact us and our team will help.";

/**
 * Whether a look's video can't be replaced: learners have bought the tutorial (tutorialBoughtSql), and our team hasn't
 * taken it off sale until it's fixed or asked the artist to fix it. A new video is how the artist fixes it then.
 */
export async function videoLocked(lookId: string): Promise<boolean> {
  return !!(await one(
    `SELECT 1 FROM looks WHERE looks.id = ? AND looks.held_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM fix_requests vf WHERE vf.look_id = looks.id AND vf.closed_at IS NULL)
        AND ${tutorialBoughtSql("looks.id")}`,
    lookId,
  ));
}

/** What still stands between a draft and publishing. Empty means ready. */
export async function publishProblems(lookId: string): Promise<string[]> {
  const look = await one<{
    title: string; price_cents: number; photo_before: string | null; photo_front: string | null; video_file: string | null; expert_id: string;
    removed_at: string | null; held_at: string | null; hidden_at: string | null; sell_tutorial: number; sell_live: number;
    live_minutes: number | null; live_price_cents: number | null;
  }>(
    `SELECT title, price_cents, photo_before, photo_front, video_file, expert_id, removed_at, held_at, hidden_at,
            sell_tutorial, sell_live, live_minutes, live_price_cents FROM looks WHERE id = ?`,
    lookId,
  );
  if (!look) return ["Look not found."];
  // Taken down by our team after a report (lib/moderation.ts): only our team can put it back.
  if (look.removed_at) return ["Our team took this look down, so it can’t be published again."];
  // Off sale until it's fixed (lib/look-hold.ts): it goes back on sale once our team has checked the new video.
  // Hidden by our team (lib/admin-moderate.ts): only our team can show it again.
  if (look.hidden_at) return ["Our team has hidden this look. It can go back on sale once our team shows it again: reply to our email if you have questions."];
  if (look.held_at) return ["Our team took this look off sale until it’s fixed. Upload a better video: it goes back on sale once our team has checked it."];
  // Suspended accounts can't sell (the user, 2026-12-12): nothing goes on sale until the suspension is lifted.
  if (await one("SELECT 1 FROM users WHERE id = ? AND suspended_at IS NOT NULL", look.expert_id)) {
    return ["Your account is suspended, so you can’t publish for now. Reply to our email if you’d like to tell us your side."];
  }
  const problems: string[] = [];
  if (!await one("SELECT 1 FROM face_profiles WHERE user_id = ? AND side = 'artist'", look.expert_id)) problems.push("Make your face profile first, so learners who share your features can find this look.");
  if (!await hasArtistProfile(look.expert_id)) problems.push("Fill in your artist profile: your years doing makeup, the styles you’re known for and a bit about you.");
  // A card for anything they may owe, such as the card fee of a refund that was their fault (the user, 2026-12-12), and
  // one that still works: expired or removed, publishing waits for a new one (the user, 2026-12-15).
  if (!await one(`SELECT 1 FROM expert_profiles e WHERE e.user_id = ? AND ${CARD_WORKS("e")}`, look.expert_id)) {
    problems.push(
      await one("SELECT 1 FROM expert_profiles WHERE user_id = ? AND card_pm_id IS NOT NULL", look.expert_id)
        ? "Your saved card has expired. Save a new one on the Payouts page to publish."
        : "Save a card on the Payouts page. It’s only charged if you owe Blurbule something, like the card fee of a refund that was your fault.",
    );
  }
  if (look.title === "Untitled look") problems.push("Give the look a name.");
  // Taught as a video tutorial, live, or both (the user, 2026-12-12): each needs its own price.
  if (!look.sell_tutorial && !look.sell_live) problems.push("Choose how you’ll teach it: as a video tutorial, live, or both.");
  if (look.sell_tutorial && look.price_cents <= 0) problems.push("Set the tutorial’s price.");
  if (look.sell_live && (!look.live_minutes || !look.live_price_cents)) problems.push("Set the live session’s length and price.");
  if (look.sell_live && !look.sell_tutorial && !await one("SELECT 1 FROM expert_profiles WHERE user_id = ? AND live_enabled = 1", look.expert_id)) {
    problems.push("Turn on live sessions on your Availability page, so learners can book it.");
  }
  if (!look.photo_before) problems.push("Add the before photo: your bare face, no makeup.");
  if (!look.photo_front) problems.push("Add the after photo: the finished look.");
  if (look.sell_tutorial) {
    // A new video is published once it's been compressed (video-jobs.ts), not before.
    if (await one("SELECT 1 FROM video_jobs WHERE look_id = ? AND status IN ('queued','running')", lookId)) {
      problems.push(look.video_file ? "Wait for your new video to finish processing." : "Wait for your video to finish processing.");
    } else if (!look.video_file) problems.push("Upload the video tutorial.");
    else if (!await tutorialChecked(lookId, look.video_file)) problems.push(CHECKLIST_PROBLEM);
  }
  const products = await all<{ verify_status: string; brand: string; name: string }>(
    "SELECT verify_status, brand, name FROM look_products WHERE look_id = ?",
    lookId,
  );
  if (!products.length) problems.push("List every product you used, with a link to buy it.");
  const broken = products.filter((p) => ["mismatch", "not_found", "rejected"].includes(p.verify_status));
  if (broken.length) problems.push(`Fix the link${broken.length > 1 ? "s" : ""} for ${broken.map((p) => `${p.brand} ${p.name}`).join(", ")}.`);
  return problems;
}
