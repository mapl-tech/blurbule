import "server-only";
import { storeLink } from "./affiliate";
import type { LookProduct } from "./queries";

/**
 * A product for the iPhone app, as the site's ProductRow shows it (components/ProductList.tsx): its link only once it's
 * checked, or when the store can't be opened. Used by a look's page and a live session's page in the app.
 */
export const appProduct = (p: LookProduct) => {
  const link = p.verify_status === "verified" || p.verify_status === "unreachable" ? storeLink(p) : null;
  return {
    id: p.id,
    chapter: p.chapter_id,
    category: p.category,
    brand: p.brand,
    name: p.name,
    shade: p.shade || null,
    hex: p.shade_hex,
    glossy: p.category === "Lipstick",
    verified: p.verify_status === "verified",
    link,
    linkLabel: link ? `Buy at ${p.retailer}` : null,
    noLink: link ? null : p.verify_status === "pending" ? "Store link being checked" : "No store link yet",
  };
};
