// The Kling API key for the scripts in this folder, read from the environment or the project's .env / .env.local.
// Never print or log KEY: pass any text that might contain it through redact() first.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function fromEnvFiles() {
  for (const name of [".env.local", ".env"]) {
    let text;
    try {
      text = readFileSync(join(root, name), "utf8");
    } catch {
      continue;
    }
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?KLING_API_KEY\s*=\s*(.*?)\s*$/);
      if (m && m[1]) return m[1].replace(/^(['"])(.*)\1$/, "$2");
    }
  }
  return "";
}

export const KEY = process.env.KLING_API_KEY || fromEnvFiles();
if (!KEY) throw new Error("KLING_API_KEY isn't set (environment or the project's .env)");

/** The text with the key blanked out, safe to print. */
export const redact = (s) => String(s).split(KEY).join("[key]");
