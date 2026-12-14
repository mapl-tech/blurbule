import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR } from "./db";

// What must never be readable from the database alone (an artist's tax numbers and date of birth, and the details of a
// change waiting for its email link): sealed with AES-256-GCM. The key is SEALED_DATA_KEY (32 random bytes, base64),
// set where the site runs, never in the database or its backups. A live site must have it: on Netlify there's no disk
// of its own to keep a key on. On a computer running the site for development, one is made the first time and kept in
// data/keys/sealed.key when it isn't set. Lose the key and what it sealed can't be read again: artists would give their
// tax details again.

let key: Buffer | null = null;

function sealKey(): Buffer {
  if (key) return key;
  const fromEnv = process.env.SEALED_DATA_KEY?.trim();
  if (fromEnv) {
    const k = Buffer.from(fromEnv, "base64");
    if (k.length !== 32) throw new Error("SEALED_DATA_KEY must be 32 random bytes, base64-encoded.");
    return (key = k);
  }
  if (process.env.NODE_ENV === "production") throw new Error("SEALED_DATA_KEY isn't set: a live site needs it to seal tax details and change requests.");
  const dir = join(DATA_DIR, "keys");
  const file = join(dir, "sealed.key");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    // Only if there's none yet ("wx"), so two processes starting at once keep the same key.
    writeFileSync(file, randomBytes(32).toString("base64"), { mode: 0o600, flag: "wx" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
  }
  const k = Buffer.from(readFileSync(file, "utf8").trim(), "base64");
  if (k.length !== 32) throw new Error(`${file} isn't a 32-byte key.`);
  return (key = k);
}

/** Seals text: "v1:" then the nonce, the tag and the sealed bytes, each base64. */
export function seal(text: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", sealKey(), iv);
  const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return `v1:${iv.toString("base64")}:${c.getAuthTag().toString("base64")}:${body.toString("base64")}`;
}

/** What seal() sealed. Throws if it was changed, or sealed with another key. */
export function unseal(sealed: string): string {
  const [v, iv, tag, body] = sealed.split(":");
  if (v !== "v1" || !iv || !tag || body === undefined) throw new Error("Not sealed text.");
  const d = createDecipheriv("aes-256-gcm", sealKey(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]).toString("utf8");
}
