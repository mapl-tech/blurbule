import "server-only";
import { all } from "./db";
import { getSetting, setSetting } from "./settings";
import { deleteObjects, listObjects, storageReady } from "./storage";
import { fileIdOfKey } from "./storage-keys";
import { timeUp } from "./job-runs";

// ---------------------------------------------------------------------------------------------
// A walk through everything in storage, run by the clean-up (lib/cleanup.ts). It removes what no file owns any more
// (a delete whose storage step failed, the files of an account deleted all at once, a video the worker gave up on)
// once it's a day old, so nothing being written right now is touched, and it adds up what's kept for the admin page.
// A big bucket takes several runs: where it got to is kept, and the next run carries on from there.
// ---------------------------------------------------------------------------------------------

/** Something added up: how many objects, and how many bytes. */
export type Tally = { objects: number; bytes: number };
/** What the last finished walk found. */
export type StorageTotals = {
  at: string;
  /** Everything in storage. */
  all: Tally;
  /** Photos' smaller copies (lib/photo-variants.ts). */
  variants: Tally;
  /** Removed because no file owned them. */
  removed: Tally;
  /** Kept, though their keys don't say whose they are: our team should look. */
  unknown: Tally;
};

const TOTALS = "storage_totals";
const WALK = "storage_walk";
/** Nothing younger than this is removed: a file's row can follow what it keeps by a moment. */
const GRACE_MS = 24 * 3_600_000;

const empty = (): Tally => ({ objects: 0, bytes: 0 });
const add = (t: Tally, bytes: number) => {
  t.objects++;
  t.bytes += bytes;
};

/** The last finished walk's totals, if there's been one. */
export async function storageTotals(): Promise<StorageTotals | null> {
  const v = await getSetting(TOTALS);
  try {
    return v ? (JSON.parse(v) as StorageTotals) : null;
  } catch {
    return null;
  }
}

type Walk = { next: string | null; all: Tally; variants: Tally; removed: Tally; unknown: Tally };

/** Walks on from where the last run stopped, until the end or until the run's time is up. */
export async function sweepStorage() {
  if (!storageReady()) return;
  let walk: Walk;
  try {
    walk = JSON.parse((await getSetting(WALK)) ?? "null") ?? fresh();
  } catch {
    walk = fresh();
  }
  // Ids that own what they keep: every file, and what the worker is making or has just made.
  const owners = new Set([
    ...(await all<{ id: string }>("SELECT id FROM files")).map((f) => f.id),
    ...(await all<{ id: string }>("SELECT output_file AS id FROM video_jobs WHERE status IN ('running','encoded') AND output_file IS NOT NULL")).map((f) => f.id),
    ...(await all<{ id: string }>("SELECT file_id AS id FROM uploads")).map((f) => f.id),
  ]);
  const before = Date.now() - GRACE_MS;
  do {
    let page: Awaited<ReturnType<typeof listObjects>>;
    try {
      page = await listObjects("", walk.next ?? undefined);
    } catch (err) {
      // Where the last run stopped may no longer be valid: the next run starts again from the beginning.
      if (walk.next) await setSetting(WALK, null);
      throw err;
    }
    const orphans: string[] = [];
    for (const o of page.items) {
      const id = fileIdOfKey(o.key);
      if (id && !owners.has(id) && Date.parse(o.modified) < before) {
        orphans.push(o.key);
        add(walk.removed, o.size);
        continue;
      }
      add(walk.all, o.size);
      if (o.key.startsWith(".variants/")) add(walk.variants, o.size);
      if (!id) add(walk.unknown, o.size);
    }
    if (orphans.length) await deleteObjects(orphans);
    walk.next = page.next;
    if (walk.next && timeUp()) {
      await setSetting(WALK, JSON.stringify(walk));
      return;
    }
  } while (walk.next);
  const totals: StorageTotals = { at: new Date().toISOString(), all: walk.all, variants: walk.variants, removed: walk.removed, unknown: walk.unknown };
  await setSetting(TOTALS, JSON.stringify(totals));
  await setSetting(WALK, null);
}

const fresh = (): Walk => ({ next: null, all: empty(), variants: empty(), removed: empty(), unknown: empty() });
