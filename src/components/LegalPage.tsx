import Link from "next/link";
import type { ReactNode } from "react";
import type { Block, LegalDoc } from "@/lib/legal-doc";
import { LegalContents } from "./LegalContents";

// The Privacy Policy and the Terms of Service: a reading column about 68 characters wide, the summary first, then
// the sections, with their contents beside the text from 1024px (and folded under the summary below that).

const INLINE = /\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|(\[[A-Z][A-Z0-9 ,:/&.'’-]*\])(?!\()/g;

/** Something still to be filled in before launch, such as the company's registered address. */
function Placeholder({ children }: { children: ReactNode }) {
  return <mark className="rounded-[4px] bg-amber-soft px-1 font-semibold text-amber [box-decoration-break:clone]">{children}</mark>;
}

/** A link in the text: to a section of this page, another page, an email address, or another site (in a new tab). */
function DocLink({ href, path, children }: { href: string; path: string; children: ReactNode }) {
  if (href.startsWith("mailto:")) {
    return (
      <a href={href} className="link break-words">
        {children}
      </a>
    );
  }
  if (/^https?:\/\//.test(href)) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className="link">
        {children}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    );
  }
  const [page, hash] = href.split("#");
  if (hash && (page === path || page === "")) {
    return (
      <a href={`#${hash}`} className="link">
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

function Inline({ text, path }: { text: string; path: string }) {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) {
      out.push(
        <strong key={m.index} className="font-semibold text-ink">
          <Inline text={m[1]} path={path} />
        </strong>,
      );
    } else if (m[2] !== undefined) {
      out.push(
        <DocLink key={m.index} href={m[3]} path={path}>
          {m[2]}
        </DocLink>,
      );
    } else {
      out.push(<Placeholder key={m.index}>{m[4]}</Placeholder>);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

/** Key facts set apart on a card, each behind a rose dot: the summary at the top, and the start of a section. */
function CardList({ items, path, className = "" }: { items: string[]; path: string; className?: string }) {
  return (
    // Its padding follows the card's own width rather than the window's.
    <div className={`@container ${className}`}>
      {/* role="list": without bullets Safari stops reading it out as a list (the Sentinel review, 2026-12-20). */}
      <ul role="list" className="flex flex-col gap-3 rounded-[20px] bg-paper-2 p-6 text-body leading-[1.7] text-ink @xl:px-8">
        {items.map((item, j) => (
          <li key={j} className="flex gap-3 text-pretty">
            {/* Level with the first line where the font sets its own bullet (•), a little above the middle of the
                lowercase letters: measured 5.95px above the baseline against the bullet's 5.67px. */}
            <span aria-hidden className="mt-[0.65em] size-1.5 shrink-0 rounded-full bg-rose-700" />
            <span>
              <Inline text={item} path={path} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Blocks({ blocks, path }: { blocks: Block[]; path: string }) {
  return blocks.map((b, i) => {
    // 24px above and below: the paragraph after it brings 16px of its own.
    if (b.kind === "card") return <CardList key={i} items={b.items} path={path} className="mt-6 mb-2" />;
    if (b.kind === "h3") {
      return (
        <h3 key={i} id={b.id} className="mt-10 text-title font-semibold text-ink">
          {b.text}
        </h3>
      );
    }
    if (b.kind === "p") {
      return (
        <p key={i} className="mt-4 text-body leading-[1.7] text-pretty text-ink">
          <Inline text={b.text} path={path} />
        </p>
      );
    }
    const List = b.kind === "ul" ? "ul" : "ol";
    return (
      <List
        key={i}
        className={`mt-4 flex flex-col gap-3 text-body leading-[1.7] text-ink marker:text-rose-700 ${
          b.kind === "ul" ? "list-disc pl-6" : "list-decimal pl-7 marker:font-semibold"
        }`}
      >
        {b.items.map((item, j) => (
          <li key={j} className="pl-1 text-pretty">
            <Inline text={item} path={path} />
          </li>
        ))}
      </List>
    );
  });
}

/** The summary before the first section: its lines as a short list, set apart, with the sentences around it. */
function Summary({ blocks, path }: { blocks: Block[]; path: string }) {
  return blocks.map((b, i) =>
    b.kind === "ul" || b.kind === "card" ? (
      <CardList key={i} items={b.items} path={path} className="mt-6" />
    ) : b.kind === "p" ? (
      <p key={i} className={i === 0 ? "lede mt-6" : "mt-6 text-body leading-[1.7] text-pretty text-ink-2"}>
        <Inline text={b.text} path={path} />
      </p>
    ) : (
      <Blocks key={i} blocks={[b]} path={path} />
    ),
  );
}

export function LegalPage({ doc, path }: { doc: LegalDoc; path: string }) {
  const items = doc.sections.map((s) => ({ id: s.id, title: s.title }));
  return (
    <div className="container-page pt-8 md:pt-14">
      <div className="grid gap-x-16 lg:grid-cols-[13.5rem_minmax(0,40rem)] xl:grid-cols-[15rem_minmax(0,40rem)] xl:gap-x-24">
        <div className="hidden lg:block">
          <LegalContents items={items} variant="rail" />
        </div>

        <article className="min-w-0">
          <header>
            <h1 className="display display-2 text-ink">{doc.title}</h1>
            <p className="mt-4 text-small text-ink-2">
              Last updated: <Inline text={doc.updated} path={path} />
            </p>
            {doc.hasPlaceholders && (
              <p className="notice notice-warn mt-6">
                This is a draft. <Placeholder>[LIKE THIS]</Placeholder> marks the details still to be filled in.
              </p>
            )}
          </header>

          <Summary blocks={doc.intro} path={path} />

          <div className="mt-10 lg:hidden">
            <LegalContents items={items} variant="fold" />
          </div>

          {doc.sections.map((s) => (
            <section key={s.id} aria-labelledby={s.id} className="mt-10 border-t border-line pt-8 md:mt-14 md:pt-12">
              <h2 id={s.id} className="display display-4 text-balance text-ink">
                {s.title}
              </h2>
              <Blocks blocks={s.blocks} path={path} />
            </section>
          ))}

          <p className="mt-14 border-t border-line pt-6 text-body">
            <a href="#main" className="link inline-flex min-h-11 items-center">
              Back to the top
            </a>
          </p>
        </article>
      </div>
    </div>
  );
}
