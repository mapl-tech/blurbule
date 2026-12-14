import "server-only";
import { one, run } from "./db";

/** How many times `key` was tried in the last `minutes`. */
export async function recentAttempts(key: string, minutes: number) {
  return (await one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM attempts WHERE key = ? AND created_at > ?",
    key, new Date(Date.now() - minutes * 60_000).toISOString(),
  ))!.n;
}

export async function noteAttempt(key: string) {
  await run("INSERT INTO attempts (key) VALUES (?)", key);
}

export async function clearAttempts(key: string) {
  await run("DELETE FROM attempts WHERE key = ?", key);
}
