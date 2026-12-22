import Link from "next/link";
import type { ReactNode } from "react";
import type { BlogBlock, BlogRef } from "@/lib/blog-markdown";

// A blog post's text: headings with anchors, paragraphs and lists in a comfortable reading measure, and numbered
// citations that jump to the source they name in the References list at the end.

const INLINE = /\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|\[(\d{1,2})\](?!\()/g;

type Ctx = {
  /** The source numbers the post lists, so a citation only links when its source is there. */
  refs: Set<number>;
  /** Posts that are out: a link to one that isn't yet reads as plain words, never as a dead end. */
  live: Set<string>;
};

/** "www.nhs.uk/conditions/rosacea" → "nhs.uk", what a source's link shows. */
export const sourceHost = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

function PostLink({ href, ctx, children }: { href: string; ctx: Ctx; children: ReactNode }) {
  if (/^https?:\/\//.test(href)) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className="link">
        {children}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    );
  }
  const post = href.match(/^\/blog\/([a-z0-9-]+)\/?(?:#.*)?$/);
  if (post && !ctx.live.has(post[1])) return <>{children}</>;
  if (href.startsWith("#")) {
    return (
      <a href={href} className="link">
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className="link">
      {children}
    </Link>
  );
}

function Inline({ text, ctx }: { text: string; ctx: Ctx }) {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    // A citation sits right against the word before it.
    if (m.index > last) out.push(m[4] !== undefined ? text.slice(last, m.index).trimEnd() : text.slice(last, m.index));
    if (m[1] !== undefined) {
      out.push(
        <strong key={m.index} className="font-semibold text-cocoa">
          <Inline text={m[1]} ctx={ctx} />
        </strong>,
      );
    } else if (m[2] !== undefined) {
      out.push(
        <PostLink key={m.index} href={m[3]} ctx={ctx}>
          {m[2]}
        </PostLink>,
      );
    } else if (ctx.refs.has(Number(m[4]))) {
      out.push(
        <sup key={m.index} className="leading-none">
          <a
            href={`#ref-${m[4]}`}
            // Sized to its own text, so it sits tight against the word (a 24px box left gaps either side), at least
            // 12px to read; the invisible ::after keeps a finger-sized target (design review, 2026-12-19). Underlined so it
            // reads as a link (the user's design C, "yes, build", 2026-12-19); hover and focus thicken the line.
            className="relative text-[length:max(0.75em,12px)] font-semibold text-rose-700 underline decoration-1 underline-offset-2 after:absolute after:-inset-x-1 after:-inset-y-2.5 hover:decoration-2 focus-visible:decoration-2"
            aria-label={`Source ${m[4]}`}
          >
            [{m[4]}]
          </a>
        </sup>,
      );
    } else {
      out.push(m[0]);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

/** `after`: what the page adds once the post's own words end, before its References (the shade finder line). */
export function BlogBody({ blocks, refs, live, after }: { blocks: BlogBlock[]; refs: BlogRef[]; live: string[]; after?: ReactNode }) {
  const ctx: Ctx = { refs: new Set(refs.map((r) => r.n)), live: new Set(live) };
  return (
    <>
      {blocks.map((b, i) => {
        if (b.kind === "h2") {
          return (
            <h2 key={i} id={b.id} className="display mt-14 scroll-mt-24 text-[1.625rem] leading-[1.2] text-balance text-cocoa md:text-[1.875rem]">
              <Inline text={b.text} ctx={ctx} />
            </h2>
          );
        }
        if (b.kind === "h3") {
          return (
            <h3 key={i} id={b.id} className="display s-h4 mt-9 scroll-mt-24 text-cocoa">
              <Inline text={b.text} ctx={ctx} />
            </h3>
          );
        }
        if (b.kind === "p") {
          return (
            <p key={i} className="mt-5 text-[1.0625rem] leading-[1.75] text-pretty text-cocoa-2">
              <Inline text={b.text} ctx={ctx} />
            </p>
          );
        }
        const List = b.kind === "ul" ? "ul" : "ol";
        return (
          <List
            key={i}
            className={`mt-5 flex flex-col gap-3 text-[1.0625rem] leading-[1.7] text-cocoa-2 marker:text-rose-700 ${
              b.kind === "ul" ? "list-disc pl-6" : "list-decimal pl-7 marker:font-semibold"
            }`}
          >
            {b.items.map((item, j) => (
              <li key={j} className="pl-1 text-pretty">
                <Inline text={item} ctx={ctx} />
              </li>
            ))}
          </List>
        );
      })}
      {after}
      {refs.length > 0 && (
        <section aria-labelledby="refs-h" className="mt-16 border-t border-line pt-8">
          <h2 id="refs-h" className="display s-h4 text-cocoa">
            References
          </h2>
          <ol role="list" className="mt-5 flex flex-col gap-2 text-small leading-relaxed text-cocoa-2">
            {refs.map((r) => (
              // A citation lands here: the source it points to is lit up, so it's easy to find.
              <li key={r.n} id={`ref-${r.n}`} className="flex scroll-mt-24 gap-3 rounded-[10px] px-2 py-1.5 -mx-2 target:bg-blush-100">
                <span className="w-6 shrink-0 font-semibold text-cocoa tabular-nums">{r.n}.</span>
                <span className="min-w-0 text-pretty">
                  {r.text}{" "}
                  {r.url && (
                    <a href={r.url} target="_blank" rel="noopener noreferrer" className="link break-words">
                      {sourceHost(r.url)}
                      <span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  )}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}
