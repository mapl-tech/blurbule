import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { one, run } from "./db";

// ---------------------------------------------------------------------------------------------
// Running the scheduled jobs when the site runs as several copies at once (Netlify starts as many as it needs). Each
// job is claimed in the database before it starts, so only one copy runs it at a time, and the claim records when it
// last finished, so each caller can say how long it waits between runs. A claim is given back when its job ends; one
// whose copy was stopped half way lapses by itself.
//
// Kept in the settings table as "job:<name>": "free", or "<lapses at>|<claim>" while it runs. Its updated_at is when
// the job last finished (or started, while it runs).
// ---------------------------------------------------------------------------------------------

const FREE = "free";
const keyOf = (job: string) => `job:${job}`;
/** What a job that stopped before the end of its work leaves as its last run: the next caller carries on at once. */
const LONG_AGO = new Date(0).toISOString();

/**
 * Claims `job` when nobody holds it and it last finished at least `gapMs` ago. Returns the claim, to give back with
 * releaseJob, or null when it isn't this caller's turn. A claim nobody gives back lapses after `holdMs`.
 */
export async function claimJob(job: string, gapMs: number, holdMs: number): Promise<string | null> {
  const now = Date.now();
  const claim = `${new Date(now + holdMs).toISOString()}|${randomUUID()}`;
  const won = await one<{ key: string }>(
    `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      WHERE (settings.value = ?4 OR settings.value < ?3) AND settings.updated_at <= ?5
     RETURNING key`,
    keyOf(job), claim, new Date(now).toISOString(), FREE, new Date(now - gapMs).toISOString(),
  );
  return won ? claim : null;
}

/** Gives a claim back. `finished`: the job got to the end of its work, so its gap starts now; if not, it's due again. */
export async function releaseJob(job: string, claim: string, finished: boolean) {
  await run(
    "UPDATE settings SET value = ?, updated_at = ? WHERE key = ? AND value = ?",
    FREE, finished ? new Date().toISOString() : LONG_AGO, keyOf(job), claim,
  );
}

/**
 * Runs `work` as `job` when it's this caller's turn (claimJob). "ran", or "skipped" when another copy is running it or
 * it ran less than `gapMs` ago.
 */
export async function runJob(job: string, gapMs: number, holdMs: number, work: () => Promise<unknown>): Promise<"ran" | "skipped"> {
  const claim = await claimJob(job, gapMs, holdMs);
  if (!claim) return "skipped";
  let finished = false;
  try {
    await work();
    finished = !timeUp();
  } finally {
    await releaseJob(job, claim, finished).catch((err) => console.error(`[scheduled jobs] Couldn't give back the claim on ${job}.`, err));
  }
  return "ran";
}

const deadline = new AsyncLocalStorage<number>();

/** Runs `work`, which may start new work for `ms` (timeUp). */
export function withTimeLimit<T>(ms: number, work: () => Promise<T>): Promise<T> {
  return deadline.run(Date.now() + ms, work);
}

/**
 * True once the scheduled run under way has used its time: long lists stop before their next item, and the next run
 * carries on. So a run ends well inside the 60 seconds Netlify gives a function. Always false outside a scheduled run.
 */
export function timeUp(): boolean {
  const end = deadline.getStore();
  return end !== undefined && Date.now() >= end;
}
