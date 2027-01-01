import "server-only";
import { createHash } from "node:crypto";
import { all, one, parseJson, run } from "./db";

import { BIO_MIN } from "./profile-limits";
import { tutorialChecked } from "./checklists";
import { CHAPTERS_PROBLEM, CHECKLIST_PROBLEM } from "./checklist-items";
import { CARD_WORKS } from "./card-sql";
import { CARD_CHARGED } from "./card-words";
import { chaptersToCheck } from "./snapshots";
import { toDoubleCheck } from "./affiliate";
export { BIO_MIN };

/*
 * What part of a look an editor opened, as one short code (2026-12-30). The website's editor and the iPhone app's change
 * the same look, and each sends back the whole part it shows: the details, the steps' timestamps or the captions. A
 * screen left open while the other saved would put back what it opened with, unseen (the timestamps or captions onto a
 * video that replaced the one they were made for). Each save carries the code of what its screen opened, and is refused
 * once that part has changed since (saveLookDetails, saveChapters, saveTranscript).
 */
const codeOf = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

type DetailsPart = { title: string; kind: string; difficulty: string; style_tags: string | null; sell_tutorial: number | boolean | null; sell_live: number | boolean | null; price_cents: number | null; live_minutes: number | null; live_price_cents: number | null };
/** The details form's part (its name, what it covers, difficulty, style tags, how it's taught and the prices). */
export const detailsBase = (l: DetailsPart) =>
  codeOf(["details", l.title, l.kind, l.difficulty, l.style_tags ?? "[]", !!l.sell_tutorial, !!l.sell_live, l.price_cents == null ? null : Number(l.price_cents), l.live_minutes == null ? null : Number(l.live_minutes), l.live_price_cents == null ? null : Number(l.live_price_cents)]);
/** The steps' timestamps, with the video they're for. */
export const chaptersBase = (videoFile: string | null, chapters: readonly { start_sec: number; title: string }[]) =>
  codeOf(["chapters", videoFile, [...chapters].map((c) => [Number(c.start_sec), c.title]).sort((a, b) => (a[0] as number) - (b[0] as number))]);
/** The captions, with the video they're for. */
export const captionsBase = (l: { video_file: string | null; transcript: string | null }) => codeOf(["captions", l.video_file, l.transcript ?? null]);
/** Why a save from a screen opened before another change wasn't kept: the website's words (the app says its own). */
export const STALE_SAVE = "This look was changed in the app or another tab since you opened it, so this wasn’t saved. Reload the page to see the latest, then try again.";
/** A base sent with a save, if any: older pages and forms send none, and save as before. */
export const sentBase = (formData?: FormData) => {
  const b = formData?.get("base");
  return typeof b === "string" && /^[0-9a-f]{16}$/.test(b) ? b : null;
};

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
 * A look learners have bought or booked: its tutorial paid for, or a live session for it booked past checkout. Its artist
 * can still change it: each learner keeps the look as it was at their checkout, and the artist teaches that version
 * (lib/snapshots.ts; the user, 2026-12-15, after Etsy). Deleting it only takes it from the artist's studio: those
 * learners keep it (lib/look-spots.ts removeLook). Refunds, cancellations and deleted accounts don't undo it.
 * `look` is how the statement names the look's id, such as `looks.id`.
 */
export function lookTakenSql(look: string): string {
  return `(EXISTS (SELECT 1 FROM payments tp WHERE tp.kind = 'video' AND tp.ref_id = ${look} AND tp.paid_at IS NOT NULL)
    OR EXISTS (SELECT 1 FROM purchases tu WHERE tu.look_id = ${look})
    OR EXISTS (SELECT 1 FROM bookings tb WHERE tb.look_id = ${look} AND tb.status NOT IN ('pending_payment','expired')))`;
}

/**
 * SQL, true for a tutorial (`look`, an SQL expression) that removing for everyone (lib/legal-removal.ts) would change:
 * someone can still watch it, or a sale of it still has money to give back.
 */
export function lookRemovableSql(look: string): string {
  return `(EXISTS (SELECT 1 FROM purchases rp WHERE rp.look_id = ${look})
    OR EXISTS (SELECT 1 FROM payments rq WHERE rq.kind = 'video' AND rq.ref_id = ${look} AND rq.status = 'paid' AND rq.refunded_cents < rq.total_cents))`;
}

export async function lookTaken(lookId: string): Promise<boolean> {
  return !!(await one(`SELECT 1 FROM looks WHERE looks.id = ? AND ${lookTakenSql("looks.id")}`, lookId));
}

/**
 * A look's video can be replaced at any time, even once learners have bought it (the user, 2026-12-17, in place of "No
 * new video once bought"): each of them keeps the video they bought, and later buyers get the new one (lib/snapshots.ts).
 */

/** The name a new draft starts with (actions/studio.ts createLook), until its artist gives it one. */
const UNTITLED = "Untitled look";

/** A look's name as it's compared with its artist's others: capitals, extra spaces and curly apostrophes aside. */
const nameKey = (title: string) => title.normalize("NFKC").replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim().toLocaleLowerCase("en");

/**
 * Another look of the same artist with the same name (the user, 2026-12-20: "yes block duplicate names for the same
 * artist"): its name as they wrote it, or null. Capitals and extra spaces don't make a name different; different
 * artists can share one; a look that's been deleted frees its name; a new draft's "Untitled look" doesn't count.
 */
export async function sameNameAs(expertId: string, title: string, lookId: string): Promise<string | null> {
  const key = nameKey(title);
  if (!key || title === UNTITLED) return null;
  const others = await all<{ title: string }>("SELECT title FROM looks WHERE expert_id = ? AND id <> ? AND deleted_at IS NULL", expertId, lookId);
  return others.find((o) => o.title !== UNTITLED && nameKey(o.title) === key)?.title ?? null;
}

/** Why a name can't be used: the artist has a look called that already. */
export const sameNameProblem = (other: string) => `You already have a look called “${other}”. Give this one a different name.`;

/** The products whose links are only to double-check (affiliate.ts toDoubleCheck), as "Brand Name", for the Publish step. */
export const linksToDoubleCheck = (products: { verify_status: string; verify_detail: string | null; brand: string; name: string }[]) =>
  products.filter(toDoubleCheck).map((p) => `${p.brand} ${p.name}`.trim());

/** What still stands between a draft and publishing. Empty means ready. */
export async function publishProblems(lookId: string): Promise<string[]> {
  const look = await one<{
    title: string; price_cents: number; photo_before: string | null; photo_front: string | null; video_file: string | null; expert_id: string;
    removed_at: string | null; held_at: string | null; hidden_at: string | null; sell_tutorial: number; sell_live: number;
    live_minutes: number | null; live_price_cents: number | null; deleted_at: string | null; unpaid_at: string | null;
  }>(
    `SELECT title, price_cents, photo_before, photo_front, video_file, expert_id, removed_at, held_at, hidden_at,
            sell_tutorial, sell_live, live_minutes, live_price_cents, deleted_at, unpaid_at FROM looks WHERE id = ?`,
    lookId,
  );
  if (!look || look.deleted_at) return ["Look not found."];
  // Hidden until its artist's look spots are paid for (lib/look-spots.ts).
  if (look.unpaid_at) return ["This look is hidden until your look spots are paid for. Pay what you owe from your Looks page, and it comes back."];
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
        ? "Your card on file has expired. Save a new one on the Payouts page to publish."
        : `Save a card on the Payouts page. ${CARD_CHARGED}`,
    );
  }
  if (look.title === UNTITLED) problems.push("Give the look a name.");
  else {
    // One name per look of theirs (sameNameAs): a look named before this rule, or as another was, is renamed first.
    const other = await sameNameAs(look.expert_id, look.title, lookId);
    if (other) problems.push(sameNameProblem(other));
  }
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
    else {
      if (!await tutorialChecked(lookId, look.video_file)) problems.push(CHECKLIST_PROBLEM);
      // Timestamps saved for an earlier video (the user, 2026-12-17: "Require timestamps to match the new video").
      if (await chaptersToCheck(lookId)) problems.push(CHAPTERS_PROBLEM);
    }
  }
  const products = await all<{ verify_status: string; verify_detail: string | null; brand: string; name: string }>(
    "SELECT verify_status, verify_detail, brand, name FROM look_products WHERE look_id = ?",
    lookId,
  );
  if (!products.length) problems.push("List every product you used, with a link to buy it.");
  // A link the checker couldn't match is only to double-check (the user, 2027-01-01: "this shouldnt stop one from
  // publishing"; affiliate.ts toDoubleCheck): the Publish step asks for it, and learners see the link. One to fix still
  // waits: the store says the page doesn't exist, the link isn't allowed, it goes through a referral page, or our team
  // found it's a different product.
  const broken = products.filter((p) => ["mismatch", "not_found", "rejected"].includes(p.verify_status) && !toDoubleCheck(p));
  if (broken.length) problems.push(`Fix the link${broken.length > 1 ? "s" : ""} for ${broken.map((p) => `${p.brand} ${p.name}`).join(", ")}.`);
  return problems;
}
