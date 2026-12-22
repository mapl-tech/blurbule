import "server-only";
import { all, nowIso, run } from "./db";
import { affiliateStatus, RETAILERS, storeOf } from "./affiliate";

// Our team's record of every store artists link products to, with a note on each (the admin Affiliates page; the
// user, 2026-12-13: "keep notes of which stores people are listing products from so we can aim to get and add affiliate
// codes"). The 12 stores Blurbule has a programme with (lib/affiliate.ts RETAILERS) are always in it; any other store
// is once a link goes to it.
//
// Which store a link counts under comes from its address (affiliate.storeOf): the checked link once there is one, else
// what the artist pasted. A store with a programme is that store on any of its country sites; any other store is its
// site, so its www and regional addresses are one store ("uk.spacenk.com" is spacenk.com). Not look_products.retailer:
// for other stores that's the name the page gave when it was checked, or the page's address when the check couldn't read
// it, so one store can have several, and none until a link is checked. It still gives the store its name.
//
// Links count from tutorials that are published or still drafts, but not ones our team took down (removed_at) or whose
// artist deleted their artist profile (left_at): both are set back to draft, so the status alone can't tell. Tutorials
// off sale until they're fixed (held_at) or hidden by our team (hidden_at) count: their artists still use those stores.

/** The most a note on a store can be. */
export const STORE_NOTE_MAX = 200;

/** Blurbule's code for a store: set up, not set up, set but not usable (a link template without {url}), or no programme. */
export type StoreCode = "set" | "unset" | "broken" | "none";

export type StoreRow = {
  /** What its note is kept under: a store with a programme by its name, any other by its site. */
  key: string;
  name: string;
  /** The sites its links go to, the most used first; a store with a programme and no links yet, its main one. */
  sites: string[];
  /** Its programme with Blurbule: the setting its code goes in (never the code), and all its country sites. */
  partner: { id: string; env: string; mode: "param" | "template"; domains: string[] } | null;
  code: StoreCode;
  links: number;
  /** The page matches the product, so buyers see the link (in a draft, once it's published). */
  checked: number;
  /** Not checked yet, or the store turned the check away: it's tried again. */
  checking: number;
  /** The wrong product, no page, or not a link that can be used. */
  notWorking: number;
  tutorials: number;
  /** Of its tutorials, those not on sale now (drafts, and any off sale until fixed or hidden). */
  drafts: number;
  artists: number;
  /** When the first and the latest of its links were added. */
  firstAt: string | null;
  lastAt: string | null;
  /** Checked links in published tutorials: the ones buyers can open now. */
  shown: number;
  note: string;
};

type LinkRow = {
  look_id: string;
  expert_id: string;
  look_status: string;
  clean_url: string | null;
  submitted_url: string;
  retailer: string | null;
  verify_status: string;
  created_at: string | null;
};

type Store = StoreRow & { looks: Map<string, string>; people: Set<string>; siteUses: Map<string, number>; names: Map<string, number> };

/** Keys by how often they came up, then A to Z. */
const byUse = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);

/** Every store, the most links first. */
export async function storeRecord(): Promise<StoreRow[]> {
  const codes = new Map(affiliateStatus().map((a) => [a.id, a]));
  const stores = new Map<string, Store>();
  const add = (key: string, retailer: (typeof RETAILERS)[number] | null): Store => {
    const c = retailer ? codes.get(retailer.id) : undefined;
    const s: Store = {
      key,
      name: retailer?.name ?? key,
      sites: [],
      partner: retailer && c ? { id: retailer.id, env: c.env, mode: c.mode, domains: retailer.domains } : null,
      code: !c ? "none" : c.configured ? "set" : c.broken ? "broken" : "unset",
      links: 0,
      checked: 0,
      checking: 0,
      notWorking: 0,
      tutorials: 0,
      drafts: 0,
      artists: 0,
      firstAt: null,
      lastAt: null,
      shown: 0,
      note: "",
      looks: new Map(),
      people: new Set(),
      siteUses: new Map(),
      names: new Map(),
    };
    stores.set(key, s);
    return s;
  };
  for (const r of RETAILERS) add(r.name, r);

  const links = await all<LinkRow>(
    `SELECT p.look_id, l.expert_id, l.status AS look_status, p.clean_url, p.submitted_url, p.retailer, p.verify_status, p.created_at
       FROM look_products p JOIN looks l ON l.id = p.look_id
      WHERE l.removed_at IS NULL AND l.left_at IS NULL AND l.deleted_at IS NULL`,
  );
  for (const p of links) {
    const where = storeOf(p.clean_url ?? p.submitted_url);
    // Not a store's page at all (a social media or shortened link, refused when it was checked): no store to count it under.
    if (!where) continue;
    const key = where.retailer?.name ?? where.site;
    const s = stores.get(key) ?? add(key, where.retailer);
    s.links++;
    if (p.verify_status === "verified") s.checked++;
    else if (p.verify_status === "pending" || p.verify_status === "unreachable") s.checking++;
    else s.notWorking++;
    if (p.verify_status === "verified" && p.look_status === "published") s.shown++;
    s.looks.set(p.look_id, p.look_status);
    s.people.add(p.expert_id);
    s.siteUses.set(where.site, (s.siteUses.get(where.site) ?? 0) + 1);
    // The name the store's own page gives, not its address (all a link has when the check couldn't read the page).
    if (!where.retailer && p.retailer && p.retailer.toLowerCase() !== where.host) s.names.set(p.retailer, (s.names.get(p.retailer) ?? 0) + 1);
    if (p.created_at) {
      if (!s.firstAt || p.created_at < s.firstAt) s.firstAt = p.created_at;
      if (!s.lastAt || p.created_at > s.lastAt) s.lastAt = p.created_at;
    }
  }

  const notes = new Map((await all<{ store: string; note: string }>("SELECT store, note FROM store_notes")).map((n) => [n.store, n.note]));
  return [...stores.values()]
    .map(({ looks, people, siteUses, names, ...s }) => ({
      ...s,
      name: s.partner ? s.name : (byUse(names)[0] ?? s.key),
      sites: siteUses.size ? byUse(siteUses) : [s.partner?.domains[0] ?? s.key],
      tutorials: looks.size,
      drafts: [...looks.values()].filter((status) => status !== "published").length,
      artists: people.size,
      note: notes.get(s.key) ?? "",
    }))
    .sort((a, b) => b.links - a.links || b.checked - a.checked || a.name.localeCompare(b.name));
}

/** How a store is named in the activity log: its name, with its site when that's not the same. */
export const storeLabel = (s: Pick<StoreRow, "key" | "name" | "partner">) => (s.partner || s.name === s.key ? s.name : `${s.name} (${s.key})`);

/**
 * Saves our team's note on a store, or clears it when it's left empty. Says what changed, for the activity log: nothing
 * when it's the note already there.
 */
export async function setStoreNote(key: string, text: string, adminId: string): Promise<{ error: string } | { key: string; label: string; note: string; changed: boolean }> {
  const note = text.replace(/\s+/g, " ").trim();
  if (note.length > STORE_NOTE_MAX) return { error: `Keep the note to ${STORE_NOTE_MAX} characters.` };
  const store = (await storeRecord()).find((s) => s.key === key);
  if (!store) return { error: "This store isn’t on the list any more. Refresh the page." };
  const label = storeLabel(store);
  if (note === store.note) return { key, label, note, changed: false };
  if (note) {
    await run(
      `INSERT INTO store_notes (store, note, updated_by, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (store) DO UPDATE SET note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      key, note, adminId, nowIso(),
    );
  } else {
    await run("DELETE FROM store_notes WHERE store = ?", key);
  }
  return { key, label, note, changed: true };
}
