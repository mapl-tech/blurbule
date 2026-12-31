import "server-only";
import { createHash } from "node:crypto";
import { all, newId, nowIso, one, parseJson, run } from "./db";
import { deleteFile } from "./files";
import { timeUp } from "./job-runs";
import { lookTranscript, type Look, type LookChapter, type LookProduct, type TranscriptLine } from "./queries";

/**
 * Looks as they were bought (the user, 2026-12-15, after Etsy: "keep the listing editable including the photos but if
 * someone bought old version they have to commit to teaching that version"). An artist can change a look at any time:
 * its title, photos, products and prices. Each checkout keeps the look as it was right then (snapshotLook), and the
 * tutorial payment or live booking points at it (snapshot_id). The learner's receipt, library and session page show that
 * version, and in a live session the artist teaches it.
 *
 * The video can be replaced too, even once bought (the user, 2026-12-17: "Allow tutorial video replacement even after an
 * unlock. Existing learners retain their original video; future buyers get the replacement without access to the old
 * one"). Each version names the video it was bought with, and a learner watches that one (tutorialFor), with the step
 * times and captions made for it: a replaced video keeps those (look_videos) and stays stored while any version names it
 * (deleteReplacedVideo). The look's own step times wait to be checked against a new video before learners see them,
 * and its captions start again (lib/video-jobs.ts finish). A new video that fixes one our team asked about goes to its
 * buyers too (newVideoIsFix).
 */

/** What a learner saw at checkout, as kept. */
export type LookSnapshot = {
  id: string;
  look_id: string;
  hash: string;
  title: string;
  kind: string | null;
  difficulty: string | null;
  style_tags: string | null;
  photo_before: string | null;
  photo_front: string | null;
  video_file: string | null;
  price_cents: number | null;
  live_minutes: number | null;
  live_price_cents: number | null;
  /** The look's products, each as its row was (lib/queries.ts LookProduct), in order. */
  products: LookProduct[];
  created_at: string;
};

type Row = Omit<LookSnapshot, "products"> & { products: string };

/**
 * A product as its artist entered it: what makes it a different product, shade or place to buy it. What our link check
 * finds out about the link later (lib/affiliate.ts: the cleaned link, the store, whether it's confirmed) isn't the
 * artist changing anything.
 */
const productKey = (p: LookProduct) => [p.category, p.brand, p.name, p.shade, p.shade_hex, p.submitted_url];

/** The look itself, prices, length, level and tags aside: what a learner learns from it, and its artist teaches. */
const lookItself = (
  f: Pick<LookSnapshot, "title" | "kind" | "photo_before" | "photo_front" | "video_file">,
  products: LookProduct[],
) => JSON.stringify([f.title, f.kind, f.photo_before, f.photo_front, f.video_file, products.map(productKey)]);

/** The parts of a look a version is made of, and its fingerprint: two checkouts of an unchanged look share one version. */
function content(look: Look, products: LookProduct[]) {
  const fields = {
    title: look.title,
    kind: look.kind ?? null,
    difficulty: look.difficulty ?? null,
    style_tags: look.style_tags ?? null,
    photo_before: look.photo_before,
    photo_front: look.photo_front,
    video_file: look.video_file,
    price_cents: look.sell_tutorial ? look.price_cents : null,
    live_minutes: look.sell_live ? look.live_minutes : null,
    live_price_cents: look.sell_live ? look.live_price_cents : null,
  };
  const hash = createHash("sha256").update(JSON.stringify([fields, products.map(productKey)])).digest("hex");
  return { fields, hash };
}

const readLook = async (lookId: string) => {
  const look = await one<Look>("SELECT * FROM looks WHERE id = ?", lookId);
  if (!look) return null;
  const products = await all<LookProduct>("SELECT * FROM look_products WHERE look_id = ? ORDER BY seq", lookId);
  return { look, products };
};

/**
 * Keeps the look as it is now, for a checkout starting on it, and returns the version's id: the newest one already kept
 * when nothing has changed since, else a new one.
 */
export async function snapshotLook(lookId: string, tries = 3): Promise<string | null> {
  const found = await readLook(lookId);
  if (!found) return null;
  const { fields, hash } = content(found.look, found.products);
  const same = await one<{ id: string }>(
    "SELECT id FROM look_snapshots WHERE look_id = ? AND hash = ? ORDER BY created_at DESC LIMIT 1",
    lookId,
    hash,
  );
  const id = same?.id ?? newId();
  if (!same) {
    await run(
      `INSERT INTO look_snapshots (id, look_id, hash, title, kind, difficulty, style_tags, photo_before, photo_front, video_file,
         price_cents, live_minutes, live_price_cents, products)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, lookId, hash, fields.title, fields.kind, fields.difficulty, fields.style_tags, fields.photo_before, fields.photo_front,
      fields.video_file, fields.price_cents, fields.live_minutes, fields.live_price_cents, JSON.stringify(found.products),
    );
  }
  // The artist may have replaced a photo just as it was read, and the old one gone before this version kept it
  // (deleteReplacedPhoto): kept again from the look as it is now.
  const photos = [fields.photo_before, fields.photo_front].filter((f): f is string => !!f);
  if (photos.length && tries > 1) {
    const stored = await one<{ n: number }>(`SELECT count(*) AS n FROM files WHERE id IN (${photos.map(() => "?").join(",")})`, ...photos);
    if (Number(stored?.n) < photos.length) {
      if (!same) await run("DELETE FROM look_snapshots WHERE id = ?", id);
      return snapshotLook(lookId, tries - 1);
    }
  }
  return id;
}

/**
 * A version kept at checkout. Its products are as the artist entered them then, each with what our link check knows
 * about its store link now, while the artist hasn't changed that link: a link confirmed since shows as confirmed.
 */
export async function getSnapshot(id: string | null | undefined): Promise<LookSnapshot | undefined> {
  const row = id ? await one<Row>("SELECT * FROM look_snapshots WHERE id = ?", id) : undefined;
  if (!row) return undefined;
  const kept = parseJson<LookProduct[]>(row.products, []);
  const now = new Map((await all<LookProduct>("SELECT * FROM look_products WHERE look_id = ?", row.look_id)).map((p) => [p.id, p]));
  const products = kept.map((p) => {
    const c = now.get(p.id);
    return c && c.submitted_url === p.submitted_url
      ? { ...p, clean_url: c.clean_url, affiliate_url: c.affiliate_url, retailer: c.retailer, verify_status: c.verify_status,
          verify_detail: c.verify_detail, page_title: c.page_title, checked_at: c.checked_at }
      : p;
  });
  return { ...row, products };
}

/**
 * Whether its artist has changed the look itself since this version was kept (lookItself): its name, what it covers,
 * its photos, its video or its products. A new price, length, level or tag doesn't count.
 */
export async function changedSince(snapshot: LookSnapshot): Promise<boolean> {
  const found = await readLook(snapshot.look_id);
  if (!found) return false;
  return lookItself(content(found.look, found.products).fields, found.products) !== lookItself(snapshot, snapshot.products);
}

/** Whether a look photo is still shown: by a look, or by a version someone checked out (it stays after it's replaced). */
const photoInUse = async (fileId: string) =>
  !!(await one(
    `SELECT 1 FROM looks l WHERE ? IN (l.photo_before, l.photo_front, l.photo_left, l.photo_right)
     UNION ALL SELECT 1 FROM look_snapshots s WHERE ? IN (s.photo_before, s.photo_front) LIMIT 1`,
    fileId,
    fileId,
  ));

/** Deletes a photo the artist replaced, unless a kept version still shows it. */
export async function deleteReplacedPhoto(fileId: string | null | undefined) {
  if (fileId && !(await photoInUse(fileId))) await deleteFile(fileId);
}

// ---------- Tutorial videos, as each learner bought them ----------

/** A replaced video as its buyers have it (look_videos): its length, and its step times and captions as they were. */
type KeptVideo = { video_file: string; look_id: string; video_seconds: number | null; chapters: string; transcript: string | null; replaced_at: string };

/** What a learner who bought a tutorial watches: its video, length, step times and captions, all for that one video. */
export type TutorialVersion = {
  video_file: string | null;
  video_seconds: number | null;
  chapters: LookChapter[];
  transcript: TranscriptLine[] | null;
  /** Bought before its artist put up a new video: this is the one they bought, not the look's own now. */
  older: boolean;
};

/**
 * SQL, true for a replaced video (look_videos, aliased lv) whose look has a case still open on a sale of it: a problem
 * report, a fix our team asked for, or a bank dispute not settled (as payouts.DISPUTE_OPEN_SQL). It's kept until then,
 * out of buyers' reach (the user, 2026-12-13: "Keep a replaced tutorial video until its report/dispute case is closed:
 * yes"); a fix used to delete the video the learner bought the minute it was ready (logic audit 2026-12-18, #7).
 */
const CASE_OPEN_SQL = `(EXISTS (SELECT 1 FROM fix_requests f WHERE f.look_id = lv.look_id AND f.closed_at IS NULL)
  OR EXISTS (SELECT 1 FROM problem_reports r JOIN payments p ON p.id = r.payment_id WHERE p.kind = 'video' AND p.ref_id = lv.look_id AND r.status = 'open')
  OR EXISTS (SELECT 1 FROM disputes d JOIN payments p ON p.id = d.payment_id WHERE p.kind = 'video' AND p.ref_id = lv.look_id
               AND ((d.outcome IS NULL AND d.status != 'warning_closed') OR (d.outcome = 'lost' AND d.ruling IS NULL))))`;

/**
 * Whether a video is still the look's own, named by a version someone checked out, or kept for a case still open on its
 * look (CASE_OPEN_SQL): then it stays stored.
 */
const videoInUse = async (fileId: string) =>
  !!(await one(
    `SELECT 1 FROM looks l WHERE l.video_file = ? UNION ALL SELECT 1 FROM look_snapshots s WHERE s.video_file = ?
     UNION ALL SELECT 1 FROM look_videos lv WHERE lv.video_file = ? AND ${CASE_OPEN_SQL} LIMIT 1`,
    fileId,
    fileId,
    fileId,
  ));

/**
 * Deletes a video the artist replaced, with what was kept for it, unless it's still the look's own or a learner's version
 * names it (the user, 2026-12-17: buyers "retain their original video"). Versions of checkouts never finished let go of
 * it a day on (pruneSnapshots), which tries again.
 */
export async function deleteReplacedVideo(fileId: string | null | undefined) {
  if (!fileId || (await videoInUse(fileId))) return;
  await run("DELETE FROM look_videos WHERE video_file = ?", fileId);
  await deleteFile(fileId);
}

/**
 * A look's step times, unless they were saved for another video than the one it has now (looks.chapters_video, which a
 * new video fills in with the one it replaced if it was empty): then none, until its artist checks and saves them again.
 */
async function checkedChapters(look: Pick<Look, "id" | "video_file">): Promise<LookChapter[]> {
  const row = await one<{ chapters_video: string | null }>("SELECT chapters_video FROM looks WHERE id = ?", look.id);
  if (!look.video_file || (row?.chapters_video && row.chapters_video !== look.video_file)) return [];
  return all<LookChapter>("SELECT * FROM look_chapters WHERE look_id = ? ORDER BY start_sec", look.id);
}

/**
 * Whether a look's step times wait to be checked against its video: it has steps, saved for another video. Learners
 * don't see them until then (the user, 2026-12-17: "Require timestamps to match the new video").
 */
export async function chaptersToCheck(lookId: string): Promise<boolean> {
  return !!(await one(
    `SELECT 1 FROM looks l WHERE l.id = ? AND l.video_file IS NOT NULL
        AND l.chapters_video IS NOT NULL AND l.chapters_video <> l.video_file
        AND EXISTS (SELECT 1 FROM look_chapters c WHERE c.look_id = l.id)`,
    lookId,
  ));
}

/** SQL: whether `bought`, an SQL expression for the video a learner's version of look `l` names, is older than its own. */
export const olderVideoSql = (bought: string) => `(${bought} IS NOT NULL AND ${bought} IS DISTINCT FROM l.video_file)`;

/**
 * SQL, for a look aliased `l`: how many steps a learner is shown in it, as tutorialFor gives them, for lists that can't
 * ask it once a look. `bought` is an SQL expression for the video their version names (NULL if they didn't buy it): an
 * older one shows the steps kept with it; otherwise the look's own count, unless they wait to be checked against a new
 * video (chaptersToCheck).
 */
export const stepsShownSql = (bought: string) => `CASE
    WHEN ${olderVideoSql(bought)}
      THEN COALESCE((SELECT jsonb_array_length(v.chapters::jsonb) FROM look_videos v WHERE v.video_file = ${bought}), 0)
    WHEN l.video_file IS NOT NULL AND (l.chapters_video IS NULL OR l.chapters_video = l.video_file)
      THEN (SELECT COUNT(*) FROM look_chapters c WHERE c.look_id = l.id)
    ELSE 0 END`;

/**
 * Before a look's video is replaced: what its buyers keep. Payments made before versions were kept get the look as it
 * is now, its video included, as theirs; then the video's length, step times (if saved for it) and captions (if made
 * from it) are kept with it, for every learner whose version names it. Run again for the same video, it changes nothing.
 */
export async function keepVideoForBuyers(lookId: string) {
  const look = await one<Pick<Look, "id" | "video_file" | "video_seconds" | "transcript">>(
    "SELECT id, video_file, video_seconds, transcript FROM looks WHERE id = ?",
    lookId,
  );
  if (!look?.video_file) return;
  if (await one("SELECT 1 FROM payments WHERE kind = 'video' AND ref_id = ? AND snapshot_id IS NULL AND status NOT IN ('failed','expired') LIMIT 1", lookId)) {
    const version = await snapshotLook(lookId);
    if (version) {
      await run(
        "UPDATE payments SET snapshot_id = ? WHERE kind = 'video' AND ref_id = ? AND snapshot_id IS NULL AND status NOT IN ('failed','expired')",
        version,
        lookId,
      );
    }
  }
  const chapters = await checkedChapters(look);
  const lines = lookTranscript(look);
  await run(
    `INSERT INTO look_videos (video_file, look_id, video_seconds, chapters, transcript, replaced_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (video_file) DO NOTHING`,
    look.video_file,
    lookId,
    look.video_seconds ?? null,
    JSON.stringify(chapters.map((c) => ({ id: c.id, look_id: c.look_id, start_sec: c.start_sec, title: c.title }))),
    lines ? JSON.stringify({ video: look.video_file, lines }) : null,
    nowIso(),
  );
}

/**
 * Whether a new video for this look is a fix our team asked for: a fix still open on it (lib/fixes.ts), or the look off
 * sale until it's fixed. Then everyone who bought the video it replaces gets it (the user, 2026-12-12: "every buyer gets
 * it"; giveFixToBuyers), not only learners from now on.
 */
export async function newVideoIsFix(lookId: string): Promise<boolean> {
  return !!(await one(
    `SELECT 1 FROM looks WHERE id = ? AND held_at IS NOT NULL
     UNION ALL SELECT 1 FROM fix_requests WHERE look_id = ? AND closed_at IS NULL LIMIT 1`,
    lookId,
    lookId,
  ));
}

/**
 * A fix's new video is ready: learners who bought the video it replaces watch the new one instead, and so do learners
 * who bought the video a fix still open was asked about, when that's an older one (their report was about it, and the
 * artist may have put up another video since). Returns the videos they were moved off, for the caller to delete once
 * nobody has them (deleteReplacedVideo).
 */
export async function giveFixToBuyers(lookId: string, oldFile: string, newFile: string): Promise<string[]> {
  const reported = await all<{ video_file: string }>(
    `SELECT DISTINCT s.video_file FROM fix_requests f
       JOIN payments p ON p.id = f.payment_id
       JOIN look_snapshots s ON s.id = p.snapshot_id
      WHERE f.look_id = ? AND f.closed_at IS NULL AND s.video_file IS NOT NULL AND s.video_file <> ?`,
    lookId,
    newFile,
  );
  const fixed = [...new Set([oldFile, ...reported.map((r) => r.video_file)])];
  for (const file of fixed) {
    await run("UPDATE look_snapshots SET video_file = ? WHERE look_id = ? AND video_file = ?", newFile, lookId, file);
  }
  return fixed;
}

/**
 * The video a payment's learner bought: the one their version names, else (bought before versions were kept, and not
 * replaced since) the look's own. What their checklist is about (lib/learner-checks.ts), for the Verified badge.
 */
export async function boughtVideo(paymentId: string): Promise<string | null> {
  const row = await one<{ kept: string | null; current: string | null }>(
    `SELECT s.video_file AS kept, l.video_file AS current FROM payments p
       LEFT JOIN look_snapshots s ON s.id = p.snapshot_id
       LEFT JOIN looks l ON l.id = p.ref_id
      WHERE p.id = ? AND p.kind = 'video'`,
    paymentId,
  );
  return row ? (row.kept ?? row.current) : null;
}

/**
 * The tutorial as one learner who bought it watches it: the video of the version they bought (a newer one is for later
 * buyers), with the step times and captions made for that video. Someone who didn't buy it gets the look's own: its video,
 * its step times once they're saved for it, and its captions once they're made from it.
 */
export async function tutorialFor(userId: string | null | undefined, look: Look): Promise<TutorialVersion> {
  const own = async (): Promise<TutorialVersion> => ({
    video_file: look.video_file,
    video_seconds: look.video_seconds ?? null,
    chapters: await checkedChapters(look),
    transcript: lookTranscript(look),
    older: false,
  });
  if (!userId) return own();
  const bought = await one<{ video_file: string | null }>(
    `SELECT s.video_file FROM purchases pu
       JOIN payments pay ON pay.id = pu.payment_id
       JOIN look_snapshots s ON s.id = pay.snapshot_id
      WHERE pu.user_id = ? AND pu.look_id = ?`,
    userId,
    look.id,
  );
  if (!bought?.video_file || bought.video_file === look.video_file) return own();
  const kept = await one<KeptVideo>("SELECT * FROM look_videos WHERE video_file = ?", bought.video_file);
  return {
    video_file: bought.video_file,
    video_seconds: kept?.video_seconds ?? null,
    chapters: parseJson<LookChapter[]>(kept?.chapters, []),
    transcript: lookTranscript({ transcript: kept?.transcript ?? null, video_file: bought.video_file }),
    older: true,
  };
}

/**
 * Forgets the versions kept of a look that's being deleted (nobody bought or booked it, lib/studio.ts lookTaken): only
 * unfinished checkouts point at them. Their photos and replaced videos go too, unless the look itself still has one,
 * which is deleted with it by whoever deletes the look.
 */
export async function forgetSnapshots(lookId: string, current: (string | null)[]) {
  const kept = await all<{ id: string; photo_before: string | null; photo_front: string | null; video_file: string | null }>(
    "SELECT id, photo_before, photo_front, video_file FROM look_snapshots WHERE look_id = ?",
    lookId,
  );
  if (!kept.length) return;
  await run("UPDATE payments SET snapshot_id = NULL WHERE snapshot_id IN (SELECT id FROM look_snapshots WHERE look_id = ?)", lookId);
  await run("UPDATE bookings SET snapshot_id = NULL WHERE snapshot_id IN (SELECT id FROM look_snapshots WHERE look_id = ?)", lookId);
  await run("DELETE FROM look_snapshots WHERE look_id = ?", lookId);
  const photos = new Set(kept.flatMap((s) => [s.photo_before, s.photo_front]).filter((f): f is string => !!f && !current.includes(f)));
  for (const f of photos) await deleteReplacedPhoto(f);
  // Videos replaced before, that only these versions still named. The look's own goes with it, deleted by the caller.
  for (const f of new Set(kept.map((s) => s.video_file))) await deleteReplacedVideo(f);
}

/**
 * How long a version stays kept for a tutorial purchase started in the iPhone app that Apple hasn't confirmed yet (the
 * user, 2026-12-30: "yes" to the money proposal's fix 3): Ask to Buy approved late, or the app not opened again for a
 * while, still gets the version it was bought at. A website checkout's payment names its version from the start.
 */
export const APP_BUY_KEEP_MS = 30 * 86_400_000;

/** SQL, true while an unfinished tutorial purchase in the app started since parameter `since` names version `s`. */
const APP_BUY_NAMES = (s: string) =>
  `EXISTS (SELECT 1 FROM app_tutorial_buys b WHERE b.snapshot_id = ${s}.id AND b.payment_id IS NULL AND b.created_at > ?)`;

/**
 * Lets go of versions kept for checkouts that never went through (expired or failed, or no payment made), a day on, with
 * any photo or replaced video only they still named: every 6 hours (lib/cleanup.ts). One paid for, held or refunded
 * stays, and so does its video; so does one an app purchase not yet confirmed names, for 30 days (APP_BUY_KEEP_MS).
 */
export async function pruneSnapshots(now = Date.now()) {
  const appSince = new Date(now - APP_BUY_KEEP_MS).toISOString();
  const stale = await all<{ id: string; photo_before: string | null; photo_front: string | null; video_file: string | null }>(
    `SELECT s.id, s.photo_before, s.photo_front, s.video_file FROM look_snapshots s
      WHERE s.created_at < ? AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.snapshot_id = s.id AND p.status NOT IN ('failed','expired'))
        AND NOT ${APP_BUY_NAMES("s")}`,
    new Date(now - 86_400_000).toISOString(), appSince,
  );
  for (const s of stale) {
    if (timeUp()) return;
    // Checked again as it goes, in case a checkout has just started on it.
    const { changes } = await run(
      `DELETE FROM look_snapshots WHERE id = ?
          AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.snapshot_id = look_snapshots.id AND p.status NOT IN ('failed','expired'))
          AND NOT ${APP_BUY_NAMES("look_snapshots")}`,
      s.id, appSince,
    );
    if (!Number(changes)) continue;
    await run("UPDATE payments SET snapshot_id = NULL WHERE snapshot_id = ?", s.id);
    await run("UPDATE bookings SET snapshot_id = NULL WHERE snapshot_id = ?", s.id);
    // An app purchase Apple confirms after all this time gets the look as it is then, never a version that's gone.
    await run("UPDATE app_tutorial_buys SET snapshot_id = NULL WHERE snapshot_id = ?", s.id);
    for (const f of new Set([s.photo_before, s.photo_front])) await deleteReplacedPhoto(f);
    await deleteReplacedVideo(s.video_file);
  }
  // Replaced videos nobody's version names any more, kept while a case on their look was open (videoInUse): deleted
  // once it has closed (logic audit 2026-12-18, #7).
  const kept = await all<{ video_file: string }>(
    `SELECT lv.video_file FROM look_videos lv
      WHERE NOT EXISTS (SELECT 1 FROM looks l WHERE l.video_file = lv.video_file)
        AND NOT EXISTS (SELECT 1 FROM look_snapshots s WHERE s.video_file = lv.video_file)
        AND NOT ${CASE_OPEN_SQL}
      LIMIT 50`,
  );
  for (const v of kept) {
    if (timeUp()) return;
    await deleteReplacedVideo(v.video_file);
  }
}
