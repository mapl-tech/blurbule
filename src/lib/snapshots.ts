import "server-only";
import { createHash } from "node:crypto";
import { all, newId, one, parseJson, run } from "./db";
import { deleteFile } from "./files";
import { timeUp } from "./job-runs";
import type { Look, LookProduct } from "./queries";

/**
 * Looks as they were bought (the user, 2026-12-15, after Etsy: "keep the listing editable including the photos but if
 * someone bought old version they have to commit to teaching that version"). An artist can change a look at any time:
 * its title, photos, products and prices. Each checkout keeps the look as it was right then (snapshotLook), and the
 * tutorial payment or live booking points at it (snapshot_id). The learner's receipt, library and session page show that
 * version, and in a live session the artist teaches it. The video is the one thing that doesn't change once bought
 * (lib/studio.ts videoLocked), so a tutorial's buyers keep the video they paid for.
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

/**
 * Forgets the versions kept of a look that's being deleted (nobody bought or booked it, lib/studio.ts lookTaken): only
 * unfinished checkouts point at them. Their photos go too, unless the look itself still shows one, which is deleted
 * with it by whoever deletes the look.
 */
export async function forgetSnapshots(lookId: string, current: (string | null)[]) {
  const kept = await all<{ id: string; photo_before: string | null; photo_front: string | null }>(
    "SELECT id, photo_before, photo_front FROM look_snapshots WHERE look_id = ?",
    lookId,
  );
  if (!kept.length) return;
  await run("UPDATE payments SET snapshot_id = NULL WHERE snapshot_id IN (SELECT id FROM look_snapshots WHERE look_id = ?)", lookId);
  await run("UPDATE bookings SET snapshot_id = NULL WHERE snapshot_id IN (SELECT id FROM look_snapshots WHERE look_id = ?)", lookId);
  await run("DELETE FROM look_snapshots WHERE look_id = ?", lookId);
  const photos = new Set(kept.flatMap((s) => [s.photo_before, s.photo_front]).filter((f): f is string => !!f && !current.includes(f)));
  for (const f of photos) await deleteReplacedPhoto(f);
}

/**
 * Lets go of versions kept for checkouts that never went through (expired or failed, or no payment made), a day on, with
 * any photo only they still showed: every 6 hours (lib/cleanup.ts). One paid for, held or refunded stays.
 */
export async function pruneSnapshots() {
  const stale = await all<{ id: string; photo_before: string | null; photo_front: string | null }>(
    `SELECT s.id, s.photo_before, s.photo_front FROM look_snapshots s
      WHERE s.created_at < ? AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.snapshot_id = s.id AND p.status NOT IN ('failed','expired'))`,
    new Date(Date.now() - 86_400_000).toISOString(),
  );
  for (const s of stale) {
    if (timeUp()) return;
    // Checked again as it goes, in case a checkout has just started on it.
    const { changes } = await run(
      `DELETE FROM look_snapshots WHERE id = ?
          AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.snapshot_id = look_snapshots.id AND p.status NOT IN ('failed','expired'))`,
      s.id,
    );
    if (!Number(changes)) continue;
    await run("UPDATE payments SET snapshot_id = NULL WHERE snapshot_id = ?", s.id);
    await run("UPDATE bookings SET snapshot_id = NULL WHERE snapshot_id = ?", s.id);
    for (const f of new Set([s.photo_before, s.photo_front])) await deleteReplacedPhoto(f);
  }
}
