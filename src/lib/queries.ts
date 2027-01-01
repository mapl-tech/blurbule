import "server-only";
import { cache } from "react";
import { BADGE_SQL } from "./badge";
import { CARD_WORKS, LISTED, TAX_GIVEN } from "./card-sql";
import type { ArtistWait } from "./artist-wait";
import type { LookKind } from "./look-kinds";
import type { SkinType } from "./skin-types";
import { all, nowIso, one, parseJson, run } from "./db";
import { deleteFile } from "./files";
import { FACE_CONSENT_VERSION } from "./legal";
import type { Side } from "./sides";
import {
  matchScore,
  toShades,
  SHORTLIST_THRESHOLD,
  type FaceProfileForMatch,
  type Measurements,
  type PartialFeatureSet,
  type UndertoneAnswer,
  type MatchResult,
} from "./face";

export type FaceProfileRow = {
  user_id: string;
  side: Side;
  skin_depth: number;
  skin_depth_2: number | null;
  undertone: UndertoneAnswer;
  skin_type: SkinType | null;
  skin_sensitive: number;
  features: string;
  detected: string | null;
  measurements: string | null;
  photo_front: string | null;
  photo_left: string | null;
  photo_right: string | null;
  consent_at: string;
  updated_at: string;
};

/**
 * Someone's face profile as one side uses it: the learner's, private to them and what their matches are worked out
 * from, or the artist's, which matches them with learners. Someone who learns and teaches has one photo and one set of
 * answers for both (the user, 2026-12-14: "only one picture will be taken whether they have 1 or 2 profiles"): a row
 * for each side, always saved together, each with when that use was agreed to.
 */
export const getFaceProfile = cache(async (userId: string, side: Side) => {
  // One read per page for each person and side (React's cache; actions read afresh): a look's page asked three times.
  return await one<FaceProfileRow>("SELECT * FROM face_profiles WHERE user_id = ? AND side = ?", userId, side);
});

/**
 * Someone adding their second profile agreed to their face photo being used for it too (lib/legal.ts faceShareText):
 * the new side gets the same photo and answers, with the consent just given. False when there was nothing to share or
 * the side already had a face.
 */
export async function shareFace(userId: string, to: Side) {
  const from: Side = to === "artist" ? "learner" : "artist";
  const { changes } = await run(
    `INSERT INTO face_profiles (user_id, side, skin_depth, skin_depth_2, undertone, skin_type, skin_sensitive, features, detected,
                                measurements, photo_front, photo_left, photo_right, consent_at, consent_version, updated_at)
     SELECT user_id, ?, skin_depth, skin_depth_2, undertone, skin_type, skin_sensitive, features, detected,
            measurements, photo_front, photo_left, photo_right, ?, ?, updated_at
       FROM face_profiles WHERE user_id = ? AND side = ?
     ON CONFLICT (user_id, side) DO NOTHING`,
    to,
    nowIso(),
    FACE_CONSENT_VERSION,
    userId,
    from,
  );
  return changes > 0;
}

/**
 * Deletes someone's face: the photo and answers their profiles share, then any earlier bare-face photos of theirs
 * (retakes) left behind. Their account, purchases and bookings stay.
 */
export async function deleteFace(userId: string) {
  const rows = await all<Pick<FaceProfileRow, "photo_front" | "photo_left" | "photo_right">>(
    "SELECT photo_front, photo_left, photo_right FROM face_profiles WHERE user_id = ?",
    userId,
  );
  await run("DELETE FROM face_profiles WHERE user_id = ?", userId);
  // The match scores worked out from it go too: their own matches as a learner, and others' notices about them as an
  // artist. Here, so every way a face is deleted does it, the 2-year rule's included (lib/cleanup.ts; logic audit,
  // 2026-12-18; privacy policy: everything "worked out from" a face photo is kept no longer than it).
  await run("DELETE FROM notifications WHERE kind = 'new_match' AND (user_id = ? OR expert_id = ?)", userId, userId);
  for (const id of new Set(rows.flatMap((p) => [p.photo_front, p.photo_left, p.photo_right]))) await deleteFile(id);
  for (const f of await all<{ id: string }>("SELECT id FROM files WHERE owner_id = ? AND kind = 'bare_photo'", userId)) await deleteFile(f.id);
}

/**
 * Deletes these files, except any a face profile still shows: the photo someone's two profiles share stays until
 * neither uses it.
 */
export async function deleteUnlessFacePhoto(ids: (string | null | undefined)[]) {
  for (const id of new Set(ids)) {
    if (!id || (await one("SELECT 1 FROM face_profiles WHERE photo_front = ? OR photo_left = ? OR photo_right = ?", id, id, id))) continue;
    await deleteFile(id);
  }
}

/** A face profile's answers, to start the photo set-up with: a retake keeps them, so they only check them. */
export function faceAnswers(row: FaceProfileRow) {
  return {
    shades: toShades(row.skin_depth, row.skin_depth_2),
    undertone: row.undertone,
    features: parseJson<PartialFeatureSet>(row.features, {}),
    skinType: row.skin_type,
  };
}

export function toMatchProfile(row: FaceProfileRow): FaceProfileForMatch {
  return {
    shades: toShades(row.skin_depth, row.skin_depth_2),
    undertone: row.undertone,
    skinType: row.skin_type,
    features: parseJson<PartialFeatureSet>(row.features, {}),
    measurements: parseJson<Measurements | null>(row.measurements, null),
  };
}

export type ExpertCard = {
  id: string;
  name: string;
  bio: string;
  years_experience: number;
  /** How many of their published tutorials have the Verified badge (lib/badge.ts). Artists have no badge of their own. */
  verified_looks: number;
  specialties: string[];
  /** Whether they can be booked live now: live sessions on, and at least one look on sale live. */
  live_enabled: number;
  /** The cheapest look they teach live: its price (the artist's, before fees) and its length. */
  live_from_cents: number | null;
  /** Hidden from learners after missing a session (bookings.hideArtist) or a report (moderation.ts), until our team shows them again. */
  hidden_at: string | null;
  /** When hidden after a report: what they were told. */
  hidden_note: string | null;
  skin_depth: number;
  skin_depth_2: number | null;
  undertone: UndertoneAnswer;
  skin_type: SkinType | null;
  look_count: number;
  /** Published full looks: only artists with one are matched and shown in the decks (partial looks never are). */
  full_count: number;
  /** The cheapest tutorial's price. */
  min_price: number | null;
  /** The look on the artist's card (CARD_LOOK_ORDER: the full look they starred, else a Verified one, then the newest)
   *  and its own before and finished photos. The artist's face profile photo is private (matching only), so it is never
   *  part of a card. */
  cover_look_id: string | null;
  cover_before: string | null;
  cover_after: string | null;
};

/** How an artist's looks are ordered wherever they're listed: tutorials with the Verified badge first (lib/badge.ts), then the newest. */
// The id last, so two looks published at the same moment always come in the same order (the card, Saved and the deck agree).
export const VERIFIED_FIRST = `${BADGE_SQL} DESC, l.published_at DESC, l.id`;

/**
 * Which of an artist's published looks is on their card in learners' decks (and on Saved, and in the match previews):
 * the full look they starred on their Looks page (the user, 2026-12-20: "the artist will get to pick which look (full
 * look) they want displayed for the card deck"; expert_profiles.card_look_id), else a full look before a smaller one,
 * a Verified one first, then the newest. `e` is their expert_profiles row and `l` the look; a star on a look that's no
 * longer a published full look of theirs is passed over.
 */
export const CARD_LOOK_ORDER = `(e.card_look_id IS NOT NULL AND l.id = e.card_look_id AND l.kind = 'full') DESC, (l.kind = 'full') DESC, ${VERIFIED_FIRST}`;

/** How many of an artist's full looks their deck card flips through: the rest are on their page. */
export const DECK_LOOKS_MAX = 6;

/** One of the looks on an artist's deck card. */
export type DeckLook = { id: string; title: string; photo_before: string | null; photo_front: string | null };

/**
 * Each artist's published full looks for their card in the decks, in CARD_LOOK_ORDER (the one they starred first), at
 * most DECK_LOOKS_MAX each: learners tap through them on the card (the user, 2026-12-20: "i like this", of tapping
 * through the artist's other full looks on the same card, the starred look first, with small dots showing how many,
 * Save and Pass still for the artist; components/DeckLooks.tsx).
 */
export async function deckLooks(expertIds: string[]): Promise<Map<string, DeckLook[]>> {
  const by = new Map<string, DeckLook[]>();
  if (expertIds.length === 0) return by;
  const rows = await all<DeckLook & { expert_id: string }>(
    `SELECT l.expert_id, l.id, l.title, l.photo_before, l.photo_front
       FROM looks l JOIN expert_profiles e ON e.user_id = l.expert_id
      WHERE l.expert_id IN (${expertIds.map(() => "?").join(", ")}) AND l.status = 'published' AND l.kind = 'full'
      ORDER BY l.expert_id, ${CARD_LOOK_ORDER}`,
    ...expertIds,
  );
  for (const { expert_id, ...look } of rows) {
    const list = by.get(expert_id) ?? [];
    if (list.length < DECK_LOOKS_MAX) list.push(look);
    by.set(expert_id, list);
  }
  return by;
}

/**
 * The looks a learner favourited (actions/favorites.ts), by id: their hearts show only on the artist's page (the user,
 * 2026-12-20: "remove top right heart from card deck - should only be on artist page looks").
 */
export async function favoriteLooks(userId: string): Promise<Set<string>> {
  return new Set((await all<{ look_id: string }>("SELECT look_id FROM look_favorites WHERE user_id = ?", userId)).map((r) => r.look_id));
}

/** A look on sale live: published, offered live with a length and price. */
export const LIVE_LOOK = "l.status = 'published' AND l.sell_live = 1 AND l.live_minutes IS NOT NULL AND l.live_price_cents IS NOT NULL";

const EXPERT_CARD_SQL = `
  SELECT u.id, u.display_name AS name, e.bio, e.years_experience, e.specialties,
         -- Taking live sessions: turned on, a look to book, a card that works (the user, 2026-12-15: expired or
         -- removed, new bookings pause until they save a new one) and their tax information (also 2026-12-15).
         (e.live_enabled = 1 AND EXISTS (SELECT 1 FROM looks l WHERE l.expert_id = u.id AND ${LIVE_LOOK}) AND ${CARD_WORKS("e")} AND ${TAX_GIVEN("e")}) AS live_enabled,
         (SELECT MIN(l.live_price_cents) FROM looks l WHERE l.expert_id = u.id AND ${LIVE_LOOK}) AS live_from_cents,
         e.hidden_at, e.hidden_note, f.skin_depth, f.skin_depth_2, f.undertone, f.skin_type, f.features, f.measurements,
         (SELECT COUNT(*) FROM looks l WHERE l.expert_id = u.id AND l.status = 'published') AS look_count,
         (SELECT COUNT(*) FROM looks l WHERE l.expert_id = u.id AND l.status = 'published' AND l.kind = 'full') AS full_count,
         (SELECT COUNT(*) FROM looks l WHERE l.expert_id = u.id AND l.status = 'published' AND ${BADGE_SQL}) AS verified_looks,
         (SELECT MIN(price_cents) FROM looks l WHERE l.expert_id = u.id AND l.status = 'published' AND l.sell_tutorial = 1) AS min_price,
         cl.id AS cover_look_id, cl.photo_before AS cover_before, cl.photo_front AS cover_after
    FROM users u
    JOIN expert_profiles e ON e.user_id = u.id
    JOIN face_profiles f ON f.user_id = u.id AND f.side = 'artist'
    LEFT JOIN looks cl ON cl.id = (SELECT l.id FROM looks l WHERE l.expert_id = u.id AND l.status = 'published'
                                    ORDER BY ${CARD_LOOK_ORDER} LIMIT 1)
   WHERE u.artist_since IS NOT NULL`;

/**
 * Only artists learners can see: one who missed a session is hidden (bookings.hideArtist) until our team shows them
 * again, and one whose tax information isn't in, or whose card doesn't work, sells nothing until it is (the user,
 * 2026-12-15: "tutorials stop selling"; 2026-12-31: the card goes with the artist, card-sql.LISTED), so learners don't
 * find them meanwhile.
 */
const VISIBLE = ` AND e.hidden_at IS NULL AND ${LISTED("e")}`;

/** Whether learners can see an artist and buy from them (VISIBLE): not hidden, their tax information in, their card working. */
export const artistShown = async (expertId: string) =>
  !!await one(`SELECT 1 FROM expert_profiles e WHERE e.user_id = ?${VISIBLE}`, expertId);

/**
 * What the artist still has to do before learners can find or buy anything of theirs (VISIBLE; lib/artist-wait.ts): their
 * tax information, a card that works. Null when both are in.
 */
export async function artistWait(expertId: string): Promise<ArtistWait> {
  const r = await one<{ tax: number; card_ok: number; saved: number }>(
    `SELECT ${TAX_GIVEN("e")} AS tax, ${CARD_WORKS("e")} AS card_ok, e.card_pm_id IS NOT NULL AS saved FROM expert_profiles e WHERE e.user_id = ?`,
    expertId,
  );
  if (!r) return { tax: true, card: "none" };
  const tax = !Number(r.tax);
  const card = Number(r.card_ok) ? null : Number(r.saved) ? "expired" : "none";
  return tax || card ? { tax, card } : null;
}

type ExpertRow = Omit<ExpertCard, "specialties"> & { specialties: string; features: string; measurements: string | null };

function toCard(r: ExpertRow): ExpertCard {
  const { features: _f, measurements: _m, ...rest } = r;
  return { ...rest, specialties: parseJson<string[]>(r.specialties, []) };
}

export type Match = ExpertCard & MatchResult;

/**
 * Shortlist: experts with at least one published look whose face is close to the learner's. Closest match first, so the
 * order always follows the score shown; between equal scores, an artist with the learner's skin type comes first, then
 * the one with more verified videos.
 */
export async function shortlist(learner: FaceProfileForMatch, excludeUserId?: string): Promise<Match[]> {
  return scored(learner, await all<ExpertRow>(EXPERT_CARD_SQL + VISIBLE), excludeUserId).filter((m) => m.score >= SHORTLIST_THRESHOLD);
}

/** Every artist teaching (a published look), scored against the learner, closest first: the Browse deck. */
export async function allArtists(learner: FaceProfileForMatch, excludeUserId?: string): Promise<Match[]> {
  return scored(learner, await all<ExpertRow>(EXPERT_CARD_SQL + VISIBLE), excludeUserId);
}

/**
 * Artists with a published look, scored against the learner: closest first. Between equal scores, the learner's skin
 * type first (the user's choice: skin type breaks ties and never moves the score), then more verified videos.
 */
function scored(learner: FaceProfileForMatch, rows: ExpertRow[], excludeUserId?: string, fullOnly = true): Match[] {
  const sameSkinType = (m: Match) => (learner.skinType && m.skin_type === learner.skinType ? 1 : 0);
  return rows
    // Matching and the decks use full looks only (the user, 2026-12-12): partial looks are on the artist's page.
    .filter((r) => r.id !== excludeUserId && (fullOnly ? r.full_count > 0 : r.look_count > 0))
    .map((r) => {
      const m = matchScore(learner, {
        shades: toShades(r.skin_depth, r.skin_depth_2),
        undertone: r.undertone,
        features: parseJson<PartialFeatureSet>(r.features, {}),
        measurements: parseJson<Measurements | null>(r.measurements, null),
      });
      return { ...toCard(r), ...m };
    })
    .sort((a, b) => b.score - a.score || sameSkinType(b) - sameSkinType(a) || b.verified_looks - a.verified_looks);
}

export type PickChoice = "saved" | "passed";

/** What a learner answered on their swipe deck, by artist. An artist with no answer is still in the deck. */
export async function getPicks(userId: string): Promise<Map<string, PickChoice>> {
  return new Map(
    (await all<{ expert_id: string; choice: PickChoice }>("SELECT expert_id, choice FROM artist_picks WHERE user_id = ?", userId)).map((r) => [
      r.expert_id,
      r.choice,
    ]),
  );
}

/**
 * The artists a learner saved or passed, scored against their face today and in match order. Kept even if they have
 * since dropped below the shortlist (a changed face profile): the learner chose them. Artists with no published look
 * left are left out, as everywhere else. Each shows the look that was on their card when the learner saved or passed
 * them, while it's on sale (actions/picks.ts; the user, 2026-12-20: "it should be the with the photos the learner swiped
 * on"), else their card look (CARD_LOOK_ORDER).
 */
export async function pickedArtists(learner: FaceProfileForMatch | null, userId: string, choice: PickChoice): Promise<Match[]> {
  const rows = await all<ExpertRow>(
    `${EXPERT_CARD_SQL}${VISIBLE} AND u.id IN (SELECT expert_id FROM artist_picks WHERE user_id = ? AND choice = ?)`,
    userId,
    choice,
  );
  const swiped = new Map(
    (
      await all<{ expert_id: string; id: string; photo_before: string | null; photo_front: string | null }>(
        `SELECT a.expert_id, l.id, l.photo_before, l.photo_front
           FROM artist_picks a JOIN looks l ON l.id = a.look_id AND l.expert_id = a.expert_id AND l.status = 'published'
          WHERE a.user_id = ? AND a.choice = ?`,
        userId,
        choice,
      )
    ).map((l) => [l.expert_id, l]),
  );
  for (const r of rows) {
    const l = swiped.get(r.id);
    if (l) Object.assign(r, { cover_look_id: l.id, cover_before: l.photo_before, cover_after: l.photo_front });
  }
  // Kept even with only partial looks left on sale: the learner chose them.
  if (learner) return scored(learner, rows, userId, false);
  // No face profile (deleted): no scores to give, so the artists are listed by name.
  return rows
    .filter((r) => r.look_count > 0)
    .map((r) => ({ ...toCard(r), score: 0, reasons: [] }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** One artist's card: not a hidden one, unless it's for the artist themselves or our team (includeHidden). */
export async function getExpertCard(expertId: string, { includeHidden = false } = {}): Promise<ExpertCard | undefined> {
  const r = await expertCardRow(expertId, includeHidden);
  return r ? toCard(r) : undefined;
}

/** The row behind getExpertCard, read once per page for each artist (React's cache; the page and its title both ask). */
const expertCardRow = cache(async (expertId: string, includeHidden: boolean) =>
  one<ExpertRow>(`${EXPERT_CARD_SQL}${includeHidden ? "" : VISIBLE} AND u.id = ?`, expertId),
);

export type Look = {
  id: string;
  expert_id: string;
  title: string;
  summary: string;
  style_tags: string;
  difficulty: "beginner" | "intermediate" | "advanced";
  price_cents: number;
  /** This look's own before photo (the artist bare-faced, taken for it). */
  photo_before: string | null;
  photo_front: string | null;
  /** Angle photos from before 2026-12-12: no longer asked for or shown. */
  photo_left: string | null;
  photo_right: string | null;
  video_file: string | null;
  /** How it's taught: as a video tutorial (price_cents), live (live_minutes, live_price_cents), or both. */
  sell_tutorial: number;
  sell_live: number;
  live_minutes: number | null;
  live_price_cents: number | null;
  /** The video's length in seconds, as the artist's browser read it. */
  video_seconds: number | null;
  /** JSON, see lookTranscript(). */
  transcript: string | null;
  status: "draft" | "published";
  created_at: string;
  published_at: string | null;
  /** What the look covers: LOOK_KINDS in lib/look-kinds.ts. */
  kind: LookKind;
  /** Our team's check that the video shows the complete look with every product listed. */
  review_status: ReviewStatus;
  /** What's missing, when the team sent it back. */
  review_note: string | null;
  reviewed_at: string | null;
  /** Taken down by our team after a report (lib/moderation.ts), and what its artist was told. Buyers keep it. */
  removed_at: string | null;
  removed_note: string | null;
  /** Off sale until it's fixed (lib/look-hold.ts). */
  held_at: string | null;
  /** Its artist deleted their artist profile (lib/profile-delete.ts): off sale, kept for the learners who bought it. */
  left_at: string | null;
  /** Hidden by our team until it shows it again (lib/admin-moderate.ts hideListing), and why. Buyers keep it. */
  hidden_at: string | null;
  hidden_note: string | null;
  /** Its artist deleted it after learners bought or booked it (lib/look-spots.ts removeLook): gone from their studio, kept for those learners. */
  deleted_at: string | null;
  /** Hidden until its artist's look spots are paid for (lib/look-spots.ts), and whether it was on sale before. */
  unpaid_at: string | null;
  unpaid_published: number;
  /** Our team took the Verified badge off this video (lib/admin-moderate.ts removeBadge): when, and which video. */
  badge_removed_at: string | null;
  badge_removed_video: string | null;
};

export type ReviewStatus = "waiting" | "verified" | "changes";

export type LookChapter = {
  id: string;
  look_id: string;
  start_sec: number;
  title: string;
};

/** One line of a look's transcript, timed in seconds from the start of the video. */
export type TranscriptLine = { start: number; end: number; text: string };

/**
 * The transcript learners see: only while it was made from the look's current video. A transcript of a video the
 * artist has since replaced would point at the wrong moments, so it waits until they check it again.
 */
export function lookTranscript(look: Pick<Look, "transcript" | "video_file">): TranscriptLine[] | null {
  const t = parseJson<{ video?: string; lines?: TranscriptLine[] } | null>(look.transcript, null);
  return t?.lines?.length && look.video_file && t.video === look.video_file ? t.lines : null;
}

export type LookProduct = {
  id: string;
  look_id: string;
  chapter_id: string | null;
  category: string;
  brand: string;
  name: string;
  shade: string;
  /** The shade's colour, shown as a swatch; null for products with no colour (primer, setting powder). */
  shade_hex: string | null;
  submitted_url: string;
  clean_url: string | null;
  affiliate_url: string | null;
  retailer: string | null;
  verify_status: "pending" | "verified" | "mismatch" | "not_found" | "unreachable" | "rejected";
  verify_detail: string | null;
  page_title: string | null;
  checked_at: string | null;
};

export const getLook = async (id: string) => await one<Look>("SELECT * FROM looks WHERE id = ?", id);
export const getChapters = async (lookId: string) =>
  await all<LookChapter>("SELECT * FROM look_chapters WHERE look_id = ? ORDER BY start_sec", lookId);
export const getProducts = async (lookId: string) =>
  await all<LookProduct>("SELECT * FROM look_products WHERE look_id = ? ORDER BY seq", lookId);

export async function lookStats(lookId: string) {
  return (await one<{ chapters: number; products: number; buyers: number }>(
    `SELECT (SELECT COUNT(*) FROM look_chapters WHERE look_id = ?) AS chapters,
            (SELECT COUNT(*) FROM look_products WHERE look_id = ?) AS products,
            (SELECT COUNT(*) FROM purchases WHERE look_id = ?) AS buyers`,
    lookId, lookId, lookId,
  ))!;
}

export async function hasPurchased(userId: string | undefined, lookId: string) {
  if (!userId) return false;
  return !!await one("SELECT 1 FROM purchases WHERE user_id = ? AND look_id = ?", userId, lookId);
}

// Monolid-friendly, hooded-eye techniques, graphic liner and cultural / traditional came off on 2026-12-11 (the user's
// choice); the database migration took them off the looks and profiles that had them.
export const STYLE_TAGS = [
  "natural", "soft glam", "full glam", "bridal", "editorial", "everyday", "evening", "mature skin", "acne-prone skin",
  "no-makeup makeup", "bold lip", "smokey eye", "festival",
];

export const PRODUCT_CATEGORIES = [
  "Skincare", "Primer", "Colour corrector", "Foundation", "Concealer", "Powder", "Contour", "Bronzer", "Blush",
  "Highlighter", "Brow", "Eyeshadow", "Eyeliner", "Mascara", "False lashes", "Lip liner", "Lipstick", "Lip gloss",
  "Setting spray", "Tool / brush", "Other",
];

