// The two sides of Blurbule. One account can learn and teach, with a portal for each: the Learner portal and the Artist
// portal (the studio). Safe to use in the browser.

export type Side = "learner" | "artist";

/** Both sides, learner first. */
export const SIDES: readonly Side[] = ["learner", "artist"];

/** Which portal someone who's on both sides used last, so pages both portals share open in it. */
export const SIDE_COOKIE = "mmu_side";

/** Where each portal starts. */
export const SIDE_HOME: Record<Side, string> = { learner: "/portal", artist: "/studio" };

/** The portal a page belongs to, or null for pages both portals share (sessions, notifications, account) and the rest of the site. */
export function sideOfPath(pathname: string): Side | null {
  if (/^\/studio(\/|$)/.test(pathname)) return "artist";
  if (/^\/(portal|matches|saved|library|payments|profile|start)(\/|$)/.test(pathname)) return "learner";
  return null;
}

/** Remembers the portal in use (a year, readable by the server for the next page). */
export function rememberSide(side: Side) {
  document.cookie = `${SIDE_COOKIE}=${side}; path=/; max-age=31536000; samesite=lax`;
}
