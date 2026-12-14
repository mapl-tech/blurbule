import Link from "next/link";
import type { ReactNode } from "react";
import { formatInZone } from "@/lib/zones";
import { ChevronLeft, ChevronRight } from "@/components/icons";

/*
 * The pieces every admin page is made of, after the dashboard the user built for another company (2026-12-12): a title
 * with one line saying what the page is for, figures with their money, the next thing coming up, filter pills with
 * counts, rows that say what's next, and a calendar with a dot on each busy day. Server-drawn: the filters and the
 * calendar are links, so each view has its own address and works without scripts.
 */

/** The page's title and the one line saying what it's for and what to do on it. */
export function PageIntro({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
      <div className="min-w-0">
        <h2 className="display display-3 text-ink">{title}</h2>
        <p className="mt-2 max-w-[46rem] text-ink-2">{children}</p>
      </div>
      {aside}
    </header>
  );
}

export type Stat = { label: string; value: string; note?: ReactNode; tone?: "warn" | "good" | "plain"; href?: string };

/** The figures: a count or sum, what it is, and a line of context (the money at stake, a comparison). */
export function Stats({ items, label }: { items: Stat[]; label: string }) {
  return (
    <section aria-label={label} className="mt-8">
      <ul role="list" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {items.map((s) => {
          const body = (
            <>
              <span className="text-label font-semibold text-ink-2">{s.label}</span>
              <span className={`display mt-2 block text-[26px] leading-none tabular-nums sm:text-[32px] ${s.tone === "warn" ? "text-rose-700" : "text-ink"}`}>{s.value}</span>
              {s.note && <span className="mt-2 block text-label text-ink-2">{s.note}</span>}
            </>
          );
          return (
            <li key={s.label} className={`card flex flex-col p-4 sm:p-5 ${s.tone === "warn" ? "border-rose-400" : ""}`}>
              {s.href ? (
                <Link href={s.href} className="flex flex-col hover:[&>span:first-child]:text-ink">
                  {body}
                </Link>
              ) : (
                body
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export type Pill = { label: string; count?: number; href: string; current: boolean };

/** Filter pills with how many each holds, the one in view lit. */
export function Pills({ items, label }: { items: Pill[]; label: string }) {
  return (
    <nav aria-label={label}>
      <ul role="list" className="-mx-1 flex flex-wrap gap-1.5 p-1">
        {items.map((p) => (
          <li key={p.label}>
            <Link href={p.href} aria-current={p.current ? "page" : undefined} className="portal-link gap-2 whitespace-nowrap ring-1 ring-line aria-[current=page]:ring-transparent">
              {p.label}
              {p.count !== undefined && <span className="tabular-nums text-ink-2 [[aria-current=page]_&]:text-rose-800">{p.count}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * Two or more views of the same page, side by side in one rounded box (learners or artists, a period), the one in view
 * filled. `count`: how many each holds. `keepScroll`: switching leaves the page where it is (a switch partway down).
 */
export function Segmented({ items, label, keepScroll = false }: { items: { label: string; href: string; current: boolean; count?: number }[]; label: string; keepScroll?: boolean }) {
  return (
    <nav aria-label={label}>
      <ul role="list" className="inline-flex max-w-full gap-1 overflow-x-auto rounded-full border border-line-strong bg-card p-1">
        {items.map((i) => (
          <li key={i.href}>
            <Link
              href={i.href}
              scroll={keepScroll ? false : undefined}
              aria-current={i.current ? "page" : undefined}
              className="group flex min-h-11 items-center gap-2 rounded-full px-3 text-small font-medium whitespace-nowrap text-ink-2 hover:text-ink aria-[current=page]:bg-cocoa aria-[current=page]:text-white sm:px-4"
            >
              {i.label}
              {i.count !== undefined && (
                <span className="tabular-nums text-ink-2 group-aria-[current=page]:text-white/85">{i.count}</span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** A search box that keeps the other filters (as hidden fields) and clears back to `clearHref`. */
export function SearchBox({ action, q, placeholder, keep = {}, clearHref, label }: { action: string; q: string; placeholder: string; keep?: Record<string, string>; clearHref: string; label: string }) {
  return (
    <form method="get" action={action} role="search" className="flex w-full max-w-[30rem] items-end gap-2">
      {Object.entries(keep).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <label htmlFor={`${action.replaceAll("/", "-")}-q`} className="text-label font-semibold text-ink">
          {label}
        </label>
        <input id={`${action.replaceAll("/", "-")}-q`} name="q" type="search" defaultValue={q} placeholder={placeholder} className="input text-small" />
      </div>
      <button className="btn btn-secondary btn-sm">Search</button>
      {q && (
        <Link href={clearHref} className="btn btn-ghost btn-sm">
          Clear
        </Link>
      )}
    </form>
  );
}

/** The day of something as a tile: weekday, date, month, in our team's zone. */
export function DateTile({ iso, timezone, tone = "plain" }: { iso: string; timezone: string; tone?: "plain" | "strong" | "muted" }) {
  const part = (o: Intl.DateTimeFormatOptions) => formatInZone(iso, timezone, o);
  const colours = tone === "strong" ? "bg-rose-700 text-white" : tone === "muted" ? "bg-paper-2 text-ink-2" : "bg-card text-ink ring-1 ring-line";
  return (
    <span className={`flex w-14 shrink-0 flex-col items-center rounded-[14px] py-1.5 text-center ${colours}`} aria-hidden>
      <span className="text-[12px] font-semibold">{part({ weekday: "short" })}</span>
      <span className="display text-[22px] leading-tight tabular-nums">{part({ day: "numeric" })}</span>
      <span className="text-[12px]">{part({ month: "short" })}</span>
    </span>
  );
}

/** "YYYY-MM-DD" of a moment in a zone. */
export const dayKey = (iso: string | Date, timezone: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: timezone });

/**
 * A month as a grid, Monday first, with a dot under each day that has something on, today ringed and the chosen day
 * filled. Each day links to `href(day)`; the arrows go a month either way.
 */
export function MonthCalendar({
  month,
  today,
  selected,
  dots,
  href,
  monthHref,
}: {
  /** "YYYY-MM" */
  month: string;
  today: string;
  selected: string | null;
  dots: Map<string, number>;
  href: (day: string) => string;
  monthHref: (month: string) => string;
}) {
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7;
  const shift = (n: number) => {
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  };
  const title = first.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`)];
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between">
        <Link href={monthHref(shift(-1))} className="btn btn-ghost btn-sm" aria-label="The month before">
          ‹
        </Link>
        <p className="font-semibold text-ink" aria-live="polite">
          {title}
        </p>
        <Link href={monthHref(shift(1))} className="btn btn-ghost btn-sm" aria-label="The month after">
          ›
        </Link>
      </div>
      <div className="mt-2 grid grid-cols-7 text-center text-[12px] font-semibold text-ink-2" aria-hidden>
        {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
          <span key={i} className="py-1">
            {d}
          </span>
        ))}
      </div>
      <ul role="list" className="grid grid-cols-7 gap-y-1 text-center">
        {cells.map((d, i) => {
          if (!d) return <li key={`x${i}`} aria-hidden />;
          const n = dots.get(d) ?? 0;
          const isSel = d === selected;
          const label = `${new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })}${n ? `, ${n} session${n === 1 ? "" : "s"}` : ""}`;
          return (
            <li key={d}>
              <Link
                href={href(d)}
                aria-label={label}
                aria-current={isSel ? "date" : undefined}
                className={`mx-auto flex size-10 flex-col items-center justify-center rounded-full text-small tabular-nums transition-colors ${
                  isSel ? "bg-rose-700 font-semibold text-white" : d === today ? "font-semibold text-ink ring-1 ring-rose-700" : "text-ink hover:bg-blush-100"
                }`}
              >
                {Number(d.slice(8))}
                <span className={`mt-0.5 size-1.5 rounded-full ${n ? (isSel ? "bg-white" : "bg-rose-700") : "bg-transparent"}`} aria-hidden />
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** How many rows a long list shows at a time: 25 unless our team picks 50. */
export const PER_PAGE = [25, 50] as const;
export type PerPage = (typeof PER_PAGE)[number];

/** The page size and page asked for in the address (`per`, `page`), the page kept within the list. */
export function pageOf(per: string, page: string, total: number): { per: PerPage; page: number; pages: number; offset: number } {
  const size: PerPage = per === "50" ? 50 : 25;
  const pages = Math.max(1, Math.ceil(total / size));
  const at = Math.min(pages, Math.max(1, Number.parseInt(page, 10) || 1));
  return { per: size, page: at, pages, offset: (at - 1) * size };
}

/** The page numbers to show: the first, the last and those either side of this one, with a gap (null) between. */
function pageNumbers(page: number, pages: number): (number | null)[] {
  const shown = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  const out: (number | null)[] = [];
  for (const n of shown) {
    const before = out.at(-1);
    // A gap of one page shows that page instead.
    if (typeof before === "number" && n - before === 2) out.push(before + 1);
    else if (typeof before === "number" && n - before > 2) out.push(null);
    out.push(n);
  }
  return out;
}

/**
 * Pages for a long list (the user, 2026-12-13: "admin should be able to navigate between different pages (25-50
 * notifications per page)"): which rows are in view, Previous, the page numbers and Next, and 25 or 50 to a page.
 * Changing the page size keeps the first row in view. Shown once the list is longer than the smallest page.
 */
export function Pager({
  page,
  per,
  total,
  href,
  noun,
  label,
}: {
  page: number;
  per: PerPage;
  total: number;
  href: (o: { page: number; per: PerPage }) => string;
  /** What the rows are, plural: "changes". */
  noun: string;
  label: string;
}) {
  if (total <= PER_PAGE[0]) return null;
  const pages = Math.max(1, Math.ceil(total / per));
  const first = (page - 1) * per + 1;
  const last = Math.min(total, page * per);
  const step = "flex min-h-11 items-center gap-1 rounded-full px-3.5 text-small font-medium ring-1";
  return (
    <div className="mt-10 flex flex-wrap items-center justify-between gap-x-8 gap-y-4 border-t border-line pt-6">
      <p className="text-small text-ink-2">
        Showing{" "}
        <span className="font-semibold text-ink tabular-nums">
          {first.toLocaleString("en-US")}–{last.toLocaleString("en-US")}
        </span>{" "}
        of <span className="tabular-nums">{total.toLocaleString("en-US")}</span> {noun}
      </p>
      {pages > 1 && (
        <nav aria-label={label} className="order-last w-full sm:order-none sm:w-auto">
          <ul role="list" className="flex flex-wrap items-center gap-1.5">
            <li>
              {page > 1 ? (
                <Link href={href({ page: page - 1, per })} className={`${step} text-ink ring-line hover:bg-blush-100`}>
                  <ChevronLeft className="size-4" />
                  Previous
                </Link>
              ) : (
                <span aria-disabled="true" className={`${step} text-ink-2/60 ring-line/60`}>
                  <ChevronLeft className="size-4" />
                  Previous
                </span>
              )}
            </li>
            {pageNumbers(page, pages).map((n, i) =>
              n === null ? (
                <li key={`gap${i}`} aria-hidden className="px-1 text-ink-2">
                  …
                </li>
              ) : (
                <li key={n}>
                  <Link
                    href={href({ page: n, per })}
                    aria-label={`Page ${n}`}
                    aria-current={n === page ? "page" : undefined}
                    className="grid min-h-11 min-w-11 place-items-center rounded-full px-2 text-small font-medium tabular-nums text-ink ring-1 ring-line hover:bg-blush-100 aria-[current=page]:bg-cocoa aria-[current=page]:text-white aria-[current=page]:ring-transparent"
                  >
                    {n}
                  </Link>
                </li>
              ),
            )}
            <li>
              {page < pages ? (
                <Link href={href({ page: page + 1, per })} className={`${step} text-ink ring-line hover:bg-blush-100`}>
                  Next
                  <ChevronRight className="size-4" />
                </Link>
              ) : (
                <span aria-disabled="true" className={`${step} text-ink-2/60 ring-line/60`}>
                  Next
                  <ChevronRight className="size-4" />
                </span>
              )}
            </li>
          </ul>
        </nav>
      )}
      <div className="flex items-center gap-3">
        <span aria-hidden className="text-small text-ink-2">
          Per page
        </span>
        <Segmented
          label={`${noun.charAt(0).toUpperCase()}${noun.slice(1)} per page`}
          items={PER_PAGE.map((n) => ({ label: String(n), href: href({ page: Math.floor((first - 1) / n) + 1, per: n }), current: n === per }))}
        />
      </div>
    </div>
  );
}

/** A row's next step, in words, with the deadline after it when there is one. */
export function NextStep({ children, tone = "plain" }: { children: ReactNode; tone?: "plain" | "warn" | "done" }) {
  return (
    <p className={`text-label ${tone === "warn" ? "font-semibold text-rose-700" : tone === "done" ? "text-ink-2" : "text-ink"}`}>
      <span className="text-ink-2">Next: </span>
      {children}
    </p>
  );
}

/** A row of a TableCard: stacked on a phone, the table's columns (its `grid`) once the table has room. */
export const TABLE_ROW = "flex flex-col gap-2.5 px-4 py-4 text-small sm:px-5";

/**
 * A list as a table, in the Reports tab's design (the user, 2026-12-13: "design the left to look like the table on the
 * right"): a card, the column names along its top once it's wide enough, a row per item (TABLE_ROW and the table's
 * `grid`) and a line under it. `grid` goes by the card's own width (container sizes such as @4xl:), so a table beside a
 * calendar becomes a table when it has room, not when the screen does. Each row also names its parts for screen readers.
 */
export function TableCard({
  grid,
  columns,
  label,
  footer,
  children,
}: {
  grid: string;
  columns: { name: string; end?: boolean }[];
  label: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="card @container overflow-hidden">
      <div aria-hidden className={`hidden border-b border-line px-5 pt-4 pb-3 text-label font-semibold text-ink-2 ${grid}`}>
        {columns.map((c, i) => (
          <span key={i} className={c.end ? "text-right" : undefined}>
            {c.name}
          </span>
        ))}
      </div>
      <ul role="list" aria-label={label} className="divide-y divide-line">
        {children}
      </ul>
      {footer && <div className="border-t border-line px-5 py-3 text-label text-ink-2">{footer}</div>}
    </div>
  );
}
