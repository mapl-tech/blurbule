import "server-only";
import { getSetting } from "./settings";

// Whether a copy of the iPhone and iPad app is too old for the site (GET /api/app/version, asked each time the app opens
// and each time it comes back from the background). People don't all update their apps: when the site changes in a way
// older copies can't handle, our team raises the oldest version that still works (the setting app:minimum-version), and
// those copies show "A new Blurbule is ready" with one button to the App Store (ios: UpdateView) instead of breaking.
// Nobody with a newer copy sees anything. Set app:store-url to Blurbule's App Store page before raising it: with nowhere
// to send people, no copy is asked to update.

/** The oldest copy that works until our team raises it: 1.0, the first. */
export const FIRST_APP_VERSION = "1.0";

/** "1.2.3" as its numbers, or null when it isn't a version number like that. */
export function versionNumbers(v: string | null | undefined): number[] | null {
  if (typeof v !== "string" || v.length > 24 || !/^\d{1,6}(\.\d{1,6}){0,3}$/.test(v)) return null;
  return v.split(".").map(Number);
}

/** Whether one version comes before another, part by part, a missing part counting as 0: 1.0 = 1.0.0 < 1.0.1 < 1.2 < 1.10. */
export function olderThan(a: number[], b: number[]): boolean {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}

/** The App Store page our team set, when it's a web or App Store address. */
function storeLink(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    return ["https:", "http:", "itms-apps:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export type AppUpdate = { update: false } | { update: true; store: string };

/**
 * What the app is told: to update, and where, when its version is older than the oldest that works. A copy that gives no
 * version (or not one like 1.2.3) is never asked to, so a mistake here can't lock anyone out.
 */
export async function appUpdate(version: string | null): Promise<AppUpdate> {
  const have = versionNumbers(version);
  if (!have) return { update: false };
  const [minimum, store] = await Promise.all([getSetting("app:minimum-version"), getSetting("app:store-url")]);
  const oldest = versionNumbers(minimum) ?? versionNumbers(FIRST_APP_VERSION)!;
  if (!olderThan(have, oldest)) return { update: false };
  const link = storeLink(store);
  if (!link) {
    console.warn(`[app-version] a copy of the app at ${have.join(".")} is older than ${oldest.join(".")}, but app:store-url isn't set, so it isn't asked to update`);
    return { update: false };
  }
  return { update: true, store: link };
}
