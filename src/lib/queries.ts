import "server-only";
import type { LookKind } from "./look-kinds";
import type { SkinType } from "./skin-types";
import { all, one, parseJson, run } from "./db";
import { deleteFile } from "./files";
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
 * Someone's face profile on one side: the learner's, private to them and what their matches are worked out from, or
 * the artist's, shown on their profile. Someone who learns and teaches has one of each.
 */
export async function getFaceProfile(userId: string, side: Side) {
  return await one<FaceProfileRow>("SELECT * FROM face_profiles WHERE user_id = ? AND side = ?", userId, side);
}

/**
 * Deletes one side's face profile and its photos, then any of the person's earlier bare-face photos (retakes) that no
 * face profile of theirs still shows. Someone who learns and teaches keeps the other side's.
 */
export async function deleteFace(userId: string, side: Side) {
  const p = await getFaceProfile(userId, side);
  if (p) {
    await run("DELETE FROM face_profiles WHERE user_id = ? AND side = ?", userId, side);
    for (const id of [p.photo_front, p.photo_left, p.photo_right]) await deleteFile(id);
  }
  const left = await all<{ id: string }>(
    `SELECT id FROM files WHERE owner_id = ? AND kind = 'bare_photo'
        AND id NOT IN (SELECT photo_front FROM face_profiles WHERE user_id = ? AND photo_front IS NOT NULL
                       UNION SELECT photo_left FROM face_profiles WHERE user_id = ? AND photo_left IS NOT NULL
                       UNION SELECT photo_right FROM face_profiles WHERE user_id = ? AND photo_right IS NOT NULL)`,
    userId,
    userId,
    userId,
    userId,
  );
  for (const f of left) await deleteFile(f.id);
}

/**
 * A face profile's answers, to start the photo set-up with: a retake keeps them, and someone setting up their other
 * side has theirs carried over, so they only check them. The photos are always new.
 */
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
  /** How many of their published videos our team has verified. Artists have no badge of their own. */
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
  /** The artist's top look (verified first, then newest) and its own before and finished photos. The artist's face
   *  profile photo is private (matching only), so it is never part of a card. */
  cover_look_id: string | null;
  cover_before: string | null;
  cover_after: string | null;
};

/** How an artist's looks are ordered wherever they're listed: verified videos first, then the newest. */
export const VERIFIED_FIRST = "(l.review_status = 'verified') DESC, l.published_at DESC";

/** A look on sale live: published, offered live with a length and price. */
export const LIVE_LOOK = "l.status = 'published' AND l.sell_live = 1 AND l.live_minutes IS NOT NULL AND l.live_price_cents IS NOT NULL";

const EXPERT_CARD_SQL = `
  SELECT u.id, u.display_name AS name, e.bio, e.years_experience, e.specialties,
         (e.live_enabled = 1 AND EXISTS (SELECT 1 FROM looks l WHERE l.expert_id = u.id AND ${LIVE_LOOK})) AS live_enabled,
         (SELECT MIN(l.live_price_cents) FROM looks l WHERE l.expert_id = u.id AND ${LIVE_LOOK}) AS live_from_cents,
         e.hidden_at, e.hidden_note, f.skin_depth, f.skin_depth_2, f.undertone, f.skin_type, f.features, f.measurements,
         (SELECT COUNT(*) FROM looks l WHERE l.expert_id = u.id AND l.status = 'published') AS look_count,
         (SELECT COUNT(*) FROM looks l WHERE l.expert_id = u.id AND l.status = 'published' AND l.kind = 'full') AS full_count,
         (SELECT COUNT(*) FROM looks l WHERE l.expert_id = u.id AND l.status = 'published' AND l.sell_tutorial = 1 AND l.review_status = 'verified') AS verified_looks,
         (SELECT MIN(price_cents) FROM looks l WHERE l.expert_id = u.id AND l.status = 'published' AND l.sell_tutorial = 1) AS min_price,
         cl.id AS cover_look_id, cl.photo_before AS cover_before, cl.photo_front AS cover_after
    FROM users u
    JOIN expert_profiles e ON e.user_id = u.id
    JOIN face_profiles f ON f.user_id = u.id AND f.side = 'artist'
    LEFT JOIN looks cl ON cl.id = (SELECT l.id FROM looks l WHERE l.expert_id = u.id AND l.status = 'published'
                                    ORDER BY (l.kind = 'full') DESC, ${VERIFIED_FIRST} LIMIT 1)
   WHERE u.artist_since IS NOT NULL`;

/** Only artists learners can see: one who missed a session is hidden (bookings.hideArtist) until our team shows them again. */
const VISIBLE = " AND e.hidden_at IS NULL";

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
 * left are left out, as everywhere else.
 */
export async function pickedArtists(learner: FaceProfileForMatch | null, userId: string, choice: PickChoice): Promise<Match[]> {
  const rows = await all<ExpertRow>(
    `${EXPERT_CARD_SQL}${VISIBLE} AND u.id IN (SELECT expert_id FROM artist_picks WHERE user_id = ? AND choice = ?)`,
    userId,
    choice,
  );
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
  const r = await one<ExpertRow>(`${EXPERT_CARD_SQL}${includeHidden ? "" : VISIBLE} AND u.id = ?`, expertId);
  return r ? toCard(r) : undefined;
}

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
  await all<LookProduct>("SELECT * FROM look_products WHERE look_id = ? ORDER BY rowid", lookId);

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

