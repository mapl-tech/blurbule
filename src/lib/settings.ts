import "server-only";
import { one, run } from "./db";

/** A setting our team changed on the admin page, or null when it hasn't been set. */
export function getSetting(key: string): string | null {
  return one<{ value: string }>("SELECT value FROM settings WHERE key = ?", key)?.value ?? null;
}

/** Saves a setting, or removes it when `value` is null. */
export function setSetting(key: string, value: string | null) {
  if (value === null) run("DELETE FROM settings WHERE key = ?", key);
  else {
    run(
      "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')",
      key, value,
    );
  }
}
