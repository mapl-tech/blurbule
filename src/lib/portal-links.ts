/**
 * Which header a page has (the user, 2027-01-01: "pages opened from within the portal should have the portal header.
 * pages outside the portal should have the home page header").
 *
 * The portal's own pages are in its frame (components/PortalFrame). A few of the website's pages are opened from the
 * portal too: a look, an artist, booking a live session. Opened from the portal they stay in it, with ?in=portal
 * (components/PortalStay changes the portal's links to them); opened anywhere else, they have the website's header.
 * Kept free of server code: the portal's links are changed in the browser.
 */
export const IN_PORTAL = "portal";

/** The portal's own sections (each has PortalFrame in its layout). */
const PORTAL_PATH = /^\/(?:portal|studio|browse|saved|library|matches|tries|sessions|notifications|account|profile|payments)(?:\/|$)/;

/** The website's pages the portal opens: a look, an artist, and booking an artist's live session. */
const SHARED_PATH = /^\/(?:looks\/[^/]+|experts\/[^/]+(?:\/book)?)$/;

export const isPortalPath = (pathname: string) => PORTAL_PATH.test(pathname);

/** The same page in the portal ("/looks/1" is "/looks/1?in=portal"; one already in it stays as it is), or null for a page that isn't shared. */
export function portalHref(href: string): string | null {
  const url = new URL(href, "https://blurbule.invalid");
  if (url.origin !== "https://blurbule.invalid" || !SHARED_PATH.test(url.pathname)) return null;
  url.searchParams.set("in", IN_PORTAL);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Whether a shared page was opened from the portal. */
export const openedInPortal = (sp: Record<string, string | string[] | undefined>) => sp.in === IN_PORTAL;
