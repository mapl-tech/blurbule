import "server-only";
import { createHash } from "node:crypto";
import { passwordProblem } from "./password-rules";

/**
 * How many times a password turns up among the passwords leaked in data breaches that Have I Been Pwned collects (the
 * user's choice, 2026-12-11). Only the first 5 characters of the password's SHA-1 hash leave the server: the answer is
 * every leaked hash starting with them, padded so its size gives nothing away, and the match happens here. null when
 * the service can't be reached in time: the password is then judged on the rules alone. Free, and needs no key.
 * https://haveibeenpwned.com/API/v3#PwnedPasswords
 */
export async function timesLeaked(password: string): Promise<number | null> {
  const hash = createHash("sha1").update(password, "utf8").digest("hex").toUpperCase();
  try {
    const res = await fetch(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, {
      headers: { "Add-Padding": "true" },
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    const rest = hash.slice(5);
    for (const line of (await res.text()).split("\n")) {
      const [suffix, count] = line.trim().split(":");
      if (suffix === rest) return Number(count) || 0;
    }
    return 0;
  } catch {
    return null;
  }
}

export const LEAKED_PASSWORD =
  "This password has shown up in a data breach (we checked with Have I Been Pwned), so it’s easy to guess. Choose a different one.";

/** Everything wrong with a new password, for the server to say under the field: the rules first, then the breach check. */
export async function newPasswordProblem(password: string): Promise<string | null> {
  return passwordProblem(password) ?? ((await timesLeaked(password)) ? LEAKED_PASSWORD : null);
}
