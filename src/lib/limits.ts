import "server-only";
import { one, run } from "./db";

/** How many times `key` was tried in the last `minutes`. */
export function recentAttempts(key: string, minutes: number) {
  return one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM attempts WHERE key = ? AND created_at > ?",
    key, new Date(Date.now() - minutes * 60_000).toISOString(),
  )!.n;
}

export function noteAttempt(key: string) {
  run("INSERT INTO attempts (key) VALUES (?)", key);
}

export function clearAttempts(key: string) {
  run("DELETE FROM attempts WHERE key = ?", key);
}
