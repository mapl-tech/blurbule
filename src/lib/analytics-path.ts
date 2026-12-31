/**
 * Page addresses as Google Analytics may see them (components/Analytics.tsx, the Privacy Policy's "Visits"): the codes
 * that identify a session, payment, account or link swapped for ":id" (but a look's and an artist's, which are public
 * pages worth counting apart), and no query string except campaign tags (utm_*), so a link's key never leaves the site.
 */
const ID_SEGMENT = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{16,})$/i;
/** Public pages whose id is worth seeing in the counts: a look's page and an artist's page. */
const PUBLIC_IDS = new Set(["looks", "experts"]);
const CAMPAIGN = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];

/** A page address as Google Analytics may see it: ids swapped for ":id" (but looks' and artists'), only campaign tags kept. */
export function cleanPath(pathname: string, search = ""): string {
  const parts = pathname.split("/").map((seg, i, all) => (ID_SEGMENT.test(seg) && !PUBLIC_IDS.has(all[i - 1] ?? "") ? ":id" : seg));
  const params = new URLSearchParams(search);
  const kept = new URLSearchParams();
  for (const key of CAMPAIGN) {
    const v = params.get(key);
    if (v) kept.set(key, v.slice(0, 100));
  }
  const q = kept.toString();
  return `${parts.join("/") || "/"}${q ? `?${q}` : ""}`;
}

