// Blog posts are Markdown. Only what the posts use is understood: front matter between --- lines (title, slug,
// summary and tags, each a JSON value), ## and ### headings, paragraphs, - and 1. lists, **bold**, [links](/path or
// https://…), and numbered citations such as [3] or [2][7], which point into the list under a closing
// "## References" heading, one source a line: [n] Who, "Title", Publisher, Year. https://…
// Import-free, so the admin's editor and the public pages read a post the same way.

export type BlogBlock =
  | { kind: "h2"; id: string; text: string }
  | { kind: "h3"; id: string; text: string }
  | { kind: "p"; text: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; items: string[] };

export type BlogRef = { n: number; text: string; url: string | null };

export type FrontMatter = { title: string; slug: string; summary: string; tags: string[] };

export type ParsedBody = { blocks: BlogBlock[]; refs: BlogRef[]; words: number };

/** Words a minute for "7 min read": a comfortable pace for reading on a screen. */
const READING_SPEED = 225;

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** "Why the vein test lets you down" → "why-the-vein-test-lets-you-down", the anchor a heading gets. */
export const headingId = (text: string) =>
  text
    .toLowerCase()
    .replace(/\*\*|\[|\]\([^)]*\)/g, "")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** The post's details and its Markdown, or null when the front matter is missing or incomplete. */
export function parseFrontMatter(source: string): { meta: FrontMatter; body: string } | null {
  const m = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return null;
  const fields: Record<string, unknown> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^(\w+):\s*(.*)$/);
    if (!kv) continue;
    try {
      fields[kv[1]] = JSON.parse(kv[2]);
    } catch {
      fields[kv[1]] = kv[2].trim();
    }
  }
  const { title, slug, summary, tags } = fields;
  if (typeof title !== "string" || typeof slug !== "string" || typeof summary !== "string" || !SLUG_PATTERN.test(slug)) return null;
  const list = Array.isArray(tags) ? tags.filter((t): t is string => typeof t === "string") : [];
  return { meta: { title, slug, summary, tags: list }, body: m[2].trim() };
}

/** Straight quotes and apostrophes as printers set them: “like this”, and it’s. One stretch of text. */
function curl(s: string, atStart: boolean) {
  const open = atStart ? /(^|[\s([{“‘*—–-])"/g : /([\s([{“‘*—–-])"/g;
  const openSingle = atStart ? /(^|[\s([{“*—–-])'/g : /([\s([{“*—–-])'/g;
  return s.replace(open, "$1“").replace(/"/g, "”").replace(openSingle, "$1‘").replace(/'/g, "’");
}

/**
 * Curly quotes for the page, leaving the addresses of links alone. A quote straight after a link closes, as it
 * follows words.
 */
export const smartQuotes = (s: string) =>
  s
    .split(/(\]\([^)\s]*\))/)
    .map((part, i) => (i % 2 ? part : curl(part, i === 0)))
    .join("");

/** What a line of text says once its Markdown is taken away, for counting words. */
const plain = (s: string) => s.replace(/\*\*/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\[\d+\]/g, "");

export function parseBody(body: string): ParsedBody {
  const blocks: BlogBlock[] = [];
  const refs: BlogRef[] = [];
  const used = new Set<string>();
  const uniqueId = (text: string) => {
    let id = headingId(text) || "section";
    for (let n = 2; used.has(id); n++) id = `${headingId(text) || "section"}-${n}`;
    used.add(id);
    return id;
  };
  let paragraph: string[] = [];
  let list: { kind: "ul" | "ol"; items: string[] } | null = null;
  let inRefs = false;
  const flush = () => {
    if (paragraph.length) blocks.push({ kind: "p", text: paragraph.join(" ") });
    paragraph = [];
    if (list) blocks.push(list);
    list = null;
  };

  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (inRefs) {
      const ref = line.trim().match(/^\[(\d+)\]\s+(.+?)(?:\s+(https?:\/\/\S+))?$/);
      if (ref) refs.push({ n: Number(ref[1]), text: ref[2].trim(), url: ref[3] ?? null });
      continue;
    }
    const item = line.match(/^(-|\d+\.)\s+(.*)$/);
    if (!line.trim()) {
      flush();
    } else if (/^##\s+References\s*$/i.test(line)) {
      flush();
      inRefs = true;
    } else if (line.startsWith("## ") || line.startsWith("### ")) {
      flush();
      const text = line.replace(/^#+\s+/, "").trim();
      blocks.push({ kind: line.startsWith("### ") ? "h3" : "h2", id: uniqueId(text), text });
    } else if (item) {
      const kind = item[1] === "-" ? "ul" : "ol";
      if (paragraph.length || (list && list.kind !== kind)) flush();
      list ??= { kind, items: [] };
      list.items.push(item[2]);
    } else if (list && /^\s+\S/.test(raw)) {
      list.items[list.items.length - 1] += ` ${line.trim()}`;
    } else {
      if (list) flush();
      paragraph.push(line.trim());
    }
  }
  flush();

  const text = blocks.map((b) => ("items" in b ? b.items.join(" ") : b.text)).join(" ");
  const words = plain(text).split(/\s+/).filter(Boolean).length;
  return {
    blocks: blocks.map((b) => ("items" in b ? { ...b, items: b.items.map(smartQuotes) } : { ...b, text: smartQuotes(b.text) })),
    refs: refs.map((r) => ({ ...r, text: smartQuotes(r.text) })),
    words,
  };
}

/** "7 min read" */
export const readingTime = (words: number) => `${Math.max(1, Math.round(words / READING_SPEED))} min read`;

/**
 * The opening of a post as plain text, for the blog's list: its first paragraphs, up to the first heading, cut at a
 * word once past `chars`, and always ending in "…" since there's more to read.
 */
export function excerpt(blocks: BlogBlock[], chars = 260): string {
  let text = "";
  for (const b of blocks) {
    if (b.kind !== "p") {
      if (text) break;
      continue;
    }
    text = text ? `${text} ${plain(b.text)}` : plain(b.text);
    if (text.length >= chars) break;
  }
  text = text.replace(/\s+/g, " ").trim();
  if (text.length > chars) {
    const cut = text.lastIndexOf(" ", chars);
    text = text.slice(0, cut > chars / 2 ? cut : chars);
  }
  return text ? `${text.replace(/[\s.,;:!?…—–-]+$/u, "")}…` : "";
}

/**
 * What to fix before a post goes out: citations with no source, sources nobody cites, a missing summary. Empty when
 * there's nothing to fix.
 */
export function checkPost(meta: { title: string; summary: string }, body: string): string[] {
  const { blocks, refs } = parseBody(body);
  const problems: string[] = [];
  if (!meta.title.trim()) problems.push("Add a title.");
  if (!meta.summary.trim()) problems.push("Add a summary: it shows on the blog page and in search results.");
  if (meta.summary.length > 200) problems.push("Keep the summary to 200 characters, so search results show all of it.");
  if (!blocks.length) problems.push("The post has no text yet.");
  const listed = new Set(refs.map((r) => r.n));
  const cited = new Set<number>();
  for (const b of blocks) {
    for (const t of "items" in b ? b.items : [b.text]) for (const m of t.matchAll(/\[(\d{1,2})\](?!\()/g)) cited.add(Number(m[1]));
  }
  for (const n of [...cited].sort((a, b) => a - b)) if (!listed.has(n)) problems.push(`[${n}] is cited, but there’s no source [${n}] under References.`);
  for (const r of refs) {
    if (!cited.has(r.n)) problems.push(`Source [${r.n}] is listed under References but never cited.`);
    if (!r.url) problems.push(`Source [${r.n}] has no link.`);
  }
  return problems;
}
