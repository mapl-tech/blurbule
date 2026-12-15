import "server-only";
import { one } from "./db";
import type { User } from "./auth";
import { getFaceProfile } from "./queries";

/**
 * Photo-first (the user, 2026-12-13, "Option 1"): an artist's page and a look's page need a face photo before they open,
 * even from a direct link, as browsing does. Everyone else sees components/FaceGate.tsx on the same address.
 */

type Viewer = Pick<User, "id" | "role" | "learns"> | null;

/**
 * Whether someone has a face photo, by the rule /matches and /browse use (components/DeckPage.tsx) and the "Find my
 * matches" flow keeps to (/start): a learner with a learner face profile. Someone who only teaches adds learning first,
 * with the photo they took as an artist (the user, 2026-12-14: one photo for both profiles). A visitor's selfie on /start
 * stays on their device until they create an account, so nobody signed out has one.
 */
export async function hasFacePhoto(user: Pick<User, "id" | "learns"> | null) {
  return !!user?.learns && !!(await getFaceProfile(user.id, "learner"));
}

/** A live booking that was made: reserved, paid or over. A checkout left unfinished ('pending_payment', 'expired') isn't one. */
const BOOKED = "status NOT IN ('pending_payment','expired')";

/**
 * Who opens an artist's page without a face photo: the artist, our team, and learners who bought one of the artist's
 * tutorials or booked them live, so what they paid for is always one tap away. Hidden artists are decided before this.
 */
export async function canSeeArtistPage(viewer: Viewer, artistId: string) {
  if (!viewer) return false;
  if (viewer.id === artistId || viewer.role === "admin" || (await hasFacePhoto(viewer))) return true;
  return !!(await one(
    `SELECT 1 AS x FROM purchases p JOIN looks l ON l.id = p.look_id WHERE p.user_id = ? AND l.expert_id = ?
     UNION ALL SELECT 1 AS x FROM bookings WHERE user_id = ? AND expert_id = ? AND ${BOOKED} LIMIT 1`,
    viewer.id, artistId, viewer.id, artistId,
  ));
}

/**
 * Who opens a look's page without a face photo: its artist, our team, and learners who bought it or have or had it
 * booked live. Drafts, looks off sale and hidden artists' looks are decided before this.
 */
export async function canSeeLookPage(viewer: Viewer, look: { id: string; expert_id: string }) {
  if (!viewer) return false;
  if (viewer.id === look.expert_id || viewer.role === "admin" || (await hasFacePhoto(viewer))) return true;
  return !!(await one(
    `SELECT 1 AS x FROM purchases WHERE user_id = ? AND look_id = ?
     UNION ALL SELECT 1 AS x FROM bookings WHERE user_id = ? AND look_id = ? AND ${BOOKED} LIMIT 1`,
    viewer.id, look.id, viewer.id, look.id,
  ));
}
