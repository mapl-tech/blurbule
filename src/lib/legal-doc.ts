import "server-only";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONTACT_EMAIL, ORDERS_EMAIL } from "./contact";

// The Privacy Policy and Terms of Service are written in src/content as plain Markdown, so they can be edited (and
// reviewed by a lawyer) without touching code. Only what they use is understood: a # title, a "Last updated:" line,
// ## sections, ### subsections, paragraphs, - and 1. lists, "> -" lists of key facts (set apart on a card),
// **bold**, [links](/path) and [PLACEHOLDERS] still to be filled in. Read at build time: the pages are static.

export type Block =
  | { kind: "p"; text: string }
  | { kind: "ul" | "ol" | "card"; items: string[] }
  | { kind: "h3"; id: string; text: string };

export type LegalSection = { id: string; title: string; blocks: Block[] };

export type LegalDoc = {
  title: string;
  updated: string;
  /** What comes before the first section: the summary. */
  intro: Block[];
  sections: LegalSection[];
  /** Whether anything is still marked [LIKE THIS] to be filled in. */
  hasPlaceholders: boolean;
};

/** "Live sessions and recordings" → "live-sessions-and-recordings", the anchor the documents link to. */
export const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** A placeholder: capitals in square brackets, not followed by a link's (url). */
export const PLACEHOLDER = /\[[A-Z][A-Z0-9 ,:/&.'’-]*\](?!\()/;

export function readLegalDoc(name: "privacy" | "terms"): LegalDoc {
  // The documents name stand-in inboxes, so the pages show the real ones, set in CONTACT_EMAIL and ORDERS_EMAIL.
  const source = readFileSync(join(process.cwd(), "src", "content", `${name}.md`), "utf8")
    .replaceAll("hello@blurbule.example", CONTACT_EMAIL)
    .replaceAll("orders@blurbule.example", ORDERS_EMAIL);
  const doc: LegalDoc = { title: "", updated: "", intro: [], sections: [], hasPlaceholders: PLACEHOLDER.test(source) };
  const used = new Set<string>();
  const uniqueId = (text: string) => {
    let id = slug(text);
    for (let n = 2; used.has(id); n++) id = `${slug(text)}-${n}`;
    used.add(id);
    return id;
  };

  let blocks = doc.intro;
  let paragraph: string[] = [];
  let list: { kind: "ul" | "ol" | "card"; items: string[] } | null = null;
  const flush = () => {
    if (paragraph.length) blocks.push({ kind: "p", text: paragraph.join(" ") });
    paragraph = [];
    if (list) blocks.push(list);
    list = null;
  };

  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const item = line.match(/^(-|\d+\.|>\s*-)\s+(.*)$/);
    if (!line.trim()) {
      flush();
    } else if (line.startsWith("# ")) {
      flush();
      doc.title = line.slice(2).trim();
    } else if (/^Last updated:/i.test(line) && !doc.sections.length) {
      flush();
      doc.updated = line.replace(/^Last updated:\s*/i, "");
    } else if (line.startsWith("## ")) {
      flush();
      const title = line.slice(3).trim();
      const section = { id: uniqueId(title), title, blocks: [] as Block[] };
      doc.sections.push(section);
      blocks = section.blocks;
    } else if (line.startsWith("### ")) {
      flush();
      const text = line.slice(4).trim();
      blocks.push({ kind: "h3", id: uniqueId(text), text });
    } else if (item) {
      const kind = item[1] === "-" ? "ul" : item[1].startsWith(">") ? "card" : "ol";
      if (paragraph.length || (list && list.kind !== kind)) flush();
      list ??= { kind, items: [] };
      list.items.push(item[2]);
    } else if (list && /^\s+\S/.test(raw)) {
      // An indented line carries on the item above it.
      list.items[list.items.length - 1] += ` ${line.trim()}`;
    } else {
      if (list) flush();
      paragraph.push(line.trim());
    }
  }
  flush();
  return doc;
}
