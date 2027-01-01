import "server-only";
import { learnersSeeLink, storeLink } from "./affiliate";
import type { LookProduct } from "./queries";

/**
 * A product for the iPhone app, as the site's ProductRow shows it (components/ProductList.tsx): its link once it's checked,
 * when the store can't be opened, or when the artist was asked to double-check it (affiliate.ts learnersSeeLink). Used by a
 * look's page and a live session's page in the app.
 */
export const appProduct = (p: LookProduct) => {
  // The website's rule (components/ProductList.tsx): a link to double-check is shown too (the user, 2027-01-01).
  const link = learnersSeeLink(p) ? storeLink(p) : null;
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
