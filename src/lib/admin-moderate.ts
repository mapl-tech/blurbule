import "server-only";
import { triesPhotosOf } from "./tries";
import { all, nowIso, one, run, tx } from "./db";
import { deleteFile } from "./files";
import { deleteFace } from "./queries";
import { logAdmin } from "./admin-log";
import { notifyAccount } from "./notifications";
import { MODERATION_NOTE_MAX } from "./report-reasons";
import { verifiedBadgeState } from "./admin-checklists";
import { artistLeftSale, lookLeftSale } from "./off-sale";
import { lookTakenSql } from "./studio";
import { forgetSnapshots } from "./snapshots";
import { closeCheckouts } from "./payments";

// What our team can do from someone's file on the admin People page (the user, 2026-12-12: "we should also be able to
// hide, delete, pull, etc things here depending on the situation"): suspend an account, hide or delete a tutorial
// listing, and delete a face photo so it's taken again. Taking a tutorial down and taking it off sale until it's fixed
// are lib/moderation.ts and lib/look-hold.ts. Each tells the person why, with our team's note, and is logged.

/** Our team's note, on one line, ending as a sentence. Empty when nothing usable was written. */
export function cleanNote(raw: unknown) {
  const note = String(raw ?? "").trim().replace(/\s+/g, " ").slice(0, MODERATION_NOTE_MAX);
  return note && !/[.!?]$/.test(note) ? `${note}.` : note;
}

// --- Suspending an account ---------------------------------------------------------------------------------------------

/**
 * Suspends an account (the user's choice, 2026-12-12: "Can sign in, can't buy or sell"): they can still sign in and watch
 * what they bought, but can't buy or book, and an artist is hidden from learners so nobody can buy from or book them.
 * Sessions already booked still go ahead.
 */
export async function suspendAccount(userId: string, note: string, adminId: string) {
  const u = await one<{ suspended_at: string | null; artist_since: string | null; hidden: number | null }>(
    "SELECT u.suspended_at, u.artist_since, (SELECT e.hidden_at IS NOT NULL FROM expert_profiles e WHERE e.user_id = u.id) AS hidden FROM users u WHERE u.id = ? AND u.role != 'admin'",
    userId,
  );
  if (!u || u.suspended_at || !note) return false;
  const now = nowIso();
  // Hidden by the suspension only if they weren't hidden already, so lifting it doesn't undo another reason.
  const hide = !!u.artist_since && !u.hidden;
  await tx(async () => {
    await run("UPDATE users SET suspended_at = ?, suspended_note = ?, suspend_hid = ? WHERE id = ?", now, note, hide ? 1 : 0, userId);
    if (hide) await run("UPDATE expert_profiles SET hidden_at = ?, hidden_booking_id = NULL, hidden_note = ? WHERE user_id = ?", now, `Account suspended: ${note}`, userId);
  });
  // An artist can't sell while suspended: requests waiting for their answer are declined, and checkouts closed.
  if (u.artist_since) await artistLeftSale(userId, { tellArtist: true, actorId: adminId });
  // Nor can they buy or book: their own checkouts not paid yet close too, here and on Stripe's form, and a time kept for
  // them while they paid is let go (logic audit 2026-12-18, #11). One paid at that very moment goes back to the card.
  await closeCheckouts("user_id = ? AND kind IN ('video','live')", userId);
  await run("UPDATE bookings SET status = 'expired' WHERE user_id = ? AND status = 'pending_payment'", userId);
  await logAdmin(adminId, "account_suspended", `Account suspended: ${note}`, { type: "user", id: userId });
  await notifyAccount(userId, {
    title: "Your Blurbule account is suspended",
    body: `${note} You can still sign in and watch what you bought, but you can’t buy, book${u.artist_since ? " or sell, and learners can’t see your artist page" : ""} for now. Sessions already booked still go ahead. Reply to our email to tell us your side.`,
    path: "/account",
    label: "Open your account",
  });
  return true;
}

/** Lifts a suspension: they can buy, book and sell again, and an artist the suspension hid is shown again. */
export async function unsuspendAccount(userId: string, adminId: string) {
  const u = await one<{ suspended_at: string | null; suspend_hid: number }>("SELECT suspended_at, suspend_hid FROM users WHERE id = ?", userId);
  if (!u?.suspended_at) return false;
  await tx(async () => {
    await run("UPDATE users SET suspended_at = NULL, suspended_note = NULL, suspend_hid = 0 WHERE id = ?", userId);
    if (u.suspend_hid) await run("UPDATE expert_profiles SET hidden_at = NULL, hidden_booking_id = NULL, hidden_note = NULL WHERE user_id = ?", userId);
  });
  await logAdmin(adminId, "account_unsuspended", "Suspension lifted", { type: "user", id: userId });
  await notifyAccount(userId, {
    title: "Your Blurbule account is back to normal",
    body: "Our team has lifted the suspension. You can buy, book and sell on Blurbule again.",
    path: "/account",
    label: "Open your account",
  });
  return true;
}

/** Why someone can't buy or book right now, in their words: null when they can. */
export async function suspendedNote(userId: string) {
  const u = await one<{ suspended_at: string | null; suspended_note: string | null }>("SELECT suspended_at, suspended_note FROM users WHERE id = ?", userId);
  return u?.suspended_at ? `Your account is suspended, so you can’t buy or book for now. ${u.suspended_note ?? ""} Reply to our email if you’d like to tell us your side.`.replace(/\s+/g, " ").trim() : null;
}

// --- A tutorial listing ------------------------------------------------------------------------------------------------

type ListingLook = {
  id: string; expert_id: string; title: string; status: string; removed_at: string | null; held_at: string | null; hidden_at: string | null;
  left_at: string | null; deleted_at: string | null; unpaid_at: string | null; sold: number;
};
const listing = async (lookId: string) =>
  await one<ListingLook>(
    `SELECT l.id, l.expert_id, l.title, l.status, l.removed_at, l.held_at, l.hidden_at, l.left_at, l.deleted_at, l.unpaid_at,
            ${lookTakenSql("l.id")} AS sold
       FROM looks l WHERE l.id = ?`,
    lookId,
  );

/** Hides a published tutorial (an unpaid listing, say) until our team shows it again. Buyers keep it. */
export async function hideListing(lookId: string, note: string, adminId: string) {
  const l = await listing(lookId);
  if (!l || l.status !== "published" || l.hidden_at || l.removed_at || l.held_at || !note) return false;
  await run("UPDATE looks SET status = 'draft', hidden_at = ?, hidden_note = ? WHERE id = ? AND status = 'published'", nowIso(), note, lookId);
  // Nobody can book or buy it now: requests waiting for an answer are declined, and checkouts closed (lib/off-sale.ts).
  await lookLeftSale(lookId, { tellArtist: true, actorId: adminId });
  await logAdmin(adminId, "look_hidden", `“${l.title}” hidden: ${note}`, { type: "look", id: lookId });
  await notifyAccount(l.expert_id, {
    title: `“${l.title}” is hidden for now`,
    body: `${note} Learners can’t find or buy it until our team shows it again. Learners who bought it can still watch it.`,
    path: `/studio/looks/${lookId}`,
    label: "Open the look",
  });
  return true;
}

/**
 * Shows a tutorial our team hid: back on sale, as it was. Not one its artist deleted since; and one hidden until their
 * look spots are paid for (lib/look-spots.ts) goes back on sale once they are.
 */
export async function showListing(lookId: string, adminId: string) {
  const l = await listing(lookId);
  if (!l?.hidden_at || l.deleted_at) return false;
  await run(
    `UPDATE looks SET status = CASE WHEN unpaid_at IS NULL THEN 'published' ELSE 'draft' END,
            unpaid_published = CASE WHEN unpaid_at IS NULL THEN unpaid_published ELSE 1 END, hidden_at = NULL, hidden_note = NULL
      WHERE id = ? AND deleted_at IS NULL`,
    lookId,
  );
  await logAdmin(adminId, "look_shown", `“${l.title}” shown again`, { type: "look", id: lookId });
  await notifyAccount(l.expert_id, {
    title: l.unpaid_at ? `“${l.title}” isn’t hidden by our team any more` : `“${l.title}” is back on sale`,
    body: l.unpaid_at
      ? "Our team has shown it again. It goes back on sale once your look spots are paid for: pay what you owe on your Looks page."
      : "Our team has shown it again: learners can find and unlock it as before.",
    path: `/studio/looks/${lookId}`,
    label: "Open the look",
  });
  return true;
}

/**
 * Deletes a tutorial nobody bought, with its photos and video (the user, 2026-12-12: "delete the listing"). One a
 * learner bought is never deleted: they keep watching it, so our team takes it down instead.
 */
export async function deleteListing(lookId: string, note: string, adminId: string) {
  const l = await listing(lookId);
  if (!l || l.sold || l.left_at || l.deleted_at || !note) return false;
  // Requests waiting for an answer are declined first, and checkouts closed (lib/off-sale.ts).
  await lookLeftSale(lookId, { tellArtist: true, actorId: adminId });
  const row = (await one<{ photo_before: string | null; photo_front: string | null; photo_left: string | null; photo_right: string | null; video_file: string | null }>(
    "SELECT photo_before, photo_front, photo_left, photo_right, video_file FROM looks WHERE id = ?",
    lookId,
  ))!;
  const files = [
    row.photo_before, row.photo_front, row.photo_left, row.photo_right, row.video_file,
    ...(await all<{ id: string | null }>("SELECT source_file AS id FROM video_jobs WHERE look_id = ?", lookId)).map((j) => j.id),
    // Tries of it go with it (lib/tries.ts), and their photos.
    ...(await triesPhotosOf([lookId])),
  ].flatMap((id) => (id ? [id] : []));
  // Checkouts started for it and never paid can't be finished now, on Stripe's form either (payments.closeCheckouts);
  // the versions kept for them go with it.
  await tx(async () => {
    await closeCheckouts("kind = 'video' AND ref_id = ?", lookId);
    await forgetSnapshots(lookId, [row.photo_before, row.photo_front, row.photo_left, row.photo_right]);
    await run("DELETE FROM look_favorites WHERE look_id = ?", lookId);
    await run("DELETE FROM looks WHERE id = ?", lookId);
  });
  for (const id of new Set(files)) await deleteFile(id);
  await logAdmin(adminId, "look_deleted", `“${l.title}” deleted: ${note}`, { type: "user", id: l.expert_id });
  await notifyAccount(l.expert_id, {
    title: `Our team deleted “${l.title}”`,
    body: `${note} The tutorial, its photos and its video are gone from Blurbule. Nobody had bought it. Reply to our email if you think we got this wrong.`,
    path: "/studio/looks",
    label: "Open your looks",
  });
  return true;
}

// --- A face photo ------------------------------------------------------------------------------------------------------

/**
 * Deletes someone's face photo, with the answers made from it (the user's choice, 2026-12-12: "Delete, they retake
 * it"). Both their profiles share it (2026-12-14), so a learner sees no matches, and an artist isn't shown to learners,
 * until they take a new one.
 */
export async function deleteFacePhoto(userId: string, note: string, adminId: string) {
  const u = await one<{ learns: number; teaches: number }>(
    `SELECT learner_since IS NOT NULL AS learns, artist_since IS NOT NULL AS teaches FROM users u
      WHERE id = ? AND EXISTS (SELECT 1 FROM face_profiles f WHERE f.user_id = u.id)`,
    userId,
  );
  if (!u || !note) return false;
  await deleteFace(userId);
  // The match scores worked out from it go too, as when they delete it themselves (app/actions/confirm.ts).
  await run("DELETE FROM notifications WHERE kind = 'new_match' AND (user_id = ? OR expert_id = ?)", userId, userId);
  await logAdmin(adminId, "face_photo_deleted", `Face photo deleted: ${note}`, { type: "user", id: userId });
  await notifyAccount(userId, {
    title: "Please take a new face photo",
    body: u.learns
      ? `Our team removed your face photo. ${note} Take a new one to see your matches again${u.teaches ? ", and so learners can find you" : ""}.`
      : `Our team removed the face photo on your artist profile. ${note} Learners can’t find you until you take a new one.`,
    path: u.learns ? "/start" : "/studio/onboarding",
    label: "Take a new photo",
  });
  return true;
}

// --- A tutorial's Verified badge (the user, 2026-12-13) ----------------------------------------------------------------

const badgeLook = async (lookId: string) =>
  await one<{ id: string; title: string; video_file: string | null; status: string; review_status: string }>(
    "SELECT id, title, video_file, status, review_status FROM looks WHERE id = ?",
    lookId,
  );

/**
 * Takes a tutorial's Verified badge off: only one that has been awarded it, and only for the video that's up now. It
 * stays off, whoever ticks their checklist next, until our team puts it back; a new video can earn it again. Nobody is
 * told: the note says why, in the activity log.
 */
export async function removeBadge(lookId: string, note: string, adminId: string) {
  const l = await badgeLook(lookId);
  if (!l?.video_file || !note || (await verifiedBadgeState(l)).state !== "awarded") return false;
  const done = await run(
    `UPDATE looks SET badge_removed_at = ?, badge_removed_by = ?, badge_removed_video = ?, badge_removed_note = ?
      WHERE id = ? AND video_file = ? AND (badge_removed_at IS NULL OR badge_removed_video IS DISTINCT FROM video_file)`,
    nowIso(), adminId, l.video_file, note, lookId, l.video_file,
  );
  if (!done.changes) return false;
  await logAdmin(adminId, "look_badge_removed", `Verified badge removed from “${l.title}”: ${note}`, { type: "look", id: lookId });
  return true;
}

/** Puts back a Verified badge our team removed: the tutorial has it again if a learner's checklist still earns it. */
export async function restoreBadge(lookId: string, adminId: string) {
  const l = await badgeLook(lookId);
  if (!l || (await verifiedBadgeState(l)).state !== "removed") return false;
  const done = await run(
    "UPDATE looks SET badge_removed_at = NULL, badge_removed_by = NULL, badge_removed_video = NULL, badge_removed_note = NULL WHERE id = ? AND badge_removed_at IS NOT NULL",
    lookId,
  );
  if (!done.changes) return false;
  const now = await verifiedBadgeState(l);
  await logAdmin(
    adminId,
    "look_badge_restored",
    `Verified badge put back on “${l.title}”${now.state === "not" ? ` (not awarded now: ${now.why.toLowerCase()})` : ""}`,
    { type: "look", id: lookId },
  );
  return true;
}
