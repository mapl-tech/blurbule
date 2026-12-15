import Link from "next/link";
import { formatUsd, splitFees } from "@/lib/money";
import { describeSkin, skinHex } from "@/lib/face";
import { mediaUrl, photoSrcSet } from "@/lib/media";
import { ChevronLeft } from "@/components/icons";
import { formatInZone } from "@/lib/zones";

/** What a learner actually pays for an artist's price: the price plus the 10% service fee and their half of payment processing. */
export const allInCents = (priceCents: number) => splitFees(priceCents).totalCents;
export const formatAllIn = (priceCents: number) => formatUsd(allInCents(priceCents));

/**
 * Before and after side by side, same size and same crop, so the only thing that changes is the makeup. The pair
 * reads as one photo cut in two: round outer corners, tight inner ones, a hairline between. No frame: the photos sit
 * straight on the page. "sm" is for lookbook grids, "md" for a page, "lg" beside a form.
 */
export function BeforeAfter({
  before,
  after,
  name,
  size = "md",
  priority,
}: {
  before: string | null;
  after: string | null;
  name: string;
  size?: "sm" | "md" | "lg";
  priority?: boolean;
}) {
  const gap = size === "sm" ? "gap-1" : size === "md" ? "gap-1.5" : "gap-2";
  const outer = size === "sm" ? "18px" : size === "md" ? "22px" : "26px";
  const tag = size === "sm" ? "photo-tag px-2 py-1.5 left-2 bottom-2" : "photo-tag";
  // How wide one photo of the pair is drawn, so the browser fetches no more of it than that.
  const sizes =
    size === "sm"
      ? "(min-width: 1024px) 200px, (min-width: 768px) 25vw, 50vw"
      : size === "md"
        ? "(min-width: 1024px) 320px, 50vw"
        : "(min-width: 1024px) 300px, 50vw";
  return (
    <div className={`grid grid-cols-2 ${gap}`}>
      {(
        [
          ["Before", before, `${name} without makeup`],
          ["After", after, `${name} wearing the finished look`],
        ] as const
      ).map(([label, id, alt], i) => (
        <figure
          key={label}
          className="relative aspect-[4/5] overflow-hidden bg-blush-100"
          style={{ borderRadius: i === 0 ? `${outer} 6px 6px ${outer}` : `6px ${outer} ${outer} 6px` }}
        >
          {id ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={mediaUrl(id)!}
              srcSet={photoSrcSet(mediaUrl(id))}
              sizes={sizes}
              alt={alt}
              className="zoom size-full object-cover"
              loading={priority ? "eager" : "lazy"}
              fetchPriority={priority ? "high" : undefined}
              decoding="async"
            />
          ) : (
            <span className="flex size-full items-center justify-center p-4 text-center text-label text-ink-3">No photo yet</span>
          )}
          <figcaption className={tag}>{label}</figcaption>
        </figure>
      ))}
    </div>
  );
}

/** A product shade, painted like a swatch on the back of a hand. Decorative: the shade name sits beside it as text. */
export function Swatch({ hex, glossy, className = "h-7 w-14" }: { hex: string | null; glossy?: boolean; className?: string }) {
  if (!hex) {
    return <span aria-hidden className={`inline-block rounded-full border border-dashed border-line-strong/60 ${className}`} />;
  }
  return (
    <svg viewBox="0 0 96 40" aria-hidden className={`shrink-0 ${className}`} preserveAspectRatio="none">
      <path
        d="M6 22C4 13 15 6 33 5c17-1 41 0 53 4 8 3 7 11 2 16-8 8-31 10-52 10C19 35 8 31 6 22z"
        fill={hex}
      />
      <path d="M12 26c10 4 40 5 66 0" stroke="#000" strokeOpacity=".12" strokeWidth="2.2" fill="none" strokeLinecap="round" />
      {glossy ? (
        <path d="M22 13c14-3 36-3 52 0" stroke="#fff" strokeOpacity=".55" strokeWidth="3.2" fill="none" strokeLinecap="round" />
      ) : (
        <path d="M24 12c14-2 30-2 44 0" stroke="#fff" strokeOpacity=".18" strokeWidth="5" fill="none" strokeLinecap="round" />
      )}
    </svg>
  );
}

/** A skin tone as a chip: the swatch, in the person's undertone when it's known, then the words. */
/** Someone's skin as a chip: the swatch (split in two for someone on two shades) and its name. */
export function ToneDot({ shades, undertone }: { shades: number[]; undertone?: string | null }) {
  const [a, b] = shades.map((d) => skinHex(d, undertone));
  return (
    <span className="chip">
      <span
        aria-hidden
        className="inline-block size-4 rounded-full"
        style={{ background: b ? `linear-gradient(90deg, ${a} 50%, ${b} 50%)` : a, boxShadow: "inset 0 0 0 1px rgb(0 0 0 / 0.14)" }}
      />
      {describeSkin(shades, undertone)}
    </span>
  );
}

/** "3 looks", "3 verified looks" or "3 looks (2 verified)": an artist's published looks, and how many have the Verified badge. */
export function looksCount(total: number, verified: number) {
  if (total > 0 && verified >= total) return `${total} verified look${total === 1 ? "" : "s"}`;
  return `${total} look${total === 1 ? "" : "s"}${verified > 0 ? ` (${verified} verified)` : ""}`;
}

/** On a tutorial whose video a learner's checklist has confirmed (lib/badge.ts). Never on an artist. */
export function VerifiedBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-sage-soft px-2.5 py-0.5 text-tag font-semibold text-sage">
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden>
        <path d="M8 1l1.9 1.4 2.3-.2.8 2.2 2 1.2-.6 2.3.6 2.3-2 1.2-.8 2.2-2.3-.2L8 15l-1.9-1.4-2.3.2-.8-2.2-2-1.2.6-2.3L1 5.8l2-1.2.8-2.2 2.3.2z" fill="currentColor" />
        <path d="M5.5 8.2l1.7 1.6 3.3-3.4" stroke="#fff" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      Verified
    </span>
  );
}

/** Money laid out like a receipt: label, dotted leader, amount. The last row is the total. */
export function Receipt({ rows, label }: { rows: [string, string][]; label?: string }) {
  return (
    <dl className="receipt" aria-label={label}>
      {rows.map(([term, amount], i) => (
        <div key={term} className={i === rows.length - 1 ? "receipt-total" : undefined}>
          <dt>{term}</dt>
          <dd>{amount}</dd>
        </div>
      ))}
    </dl>
  );
}

/** An empty list, said plainly, with the one thing to do next. Three swatches stand in for the missing content. */
/** `heading`: the title as the page's own heading, when the empty state is the whole page. */
export function EmptyState({ title, body, action, heading = false }: { title: string; body: string; action?: { href: string; label: string }; heading?: boolean }) {
  const Title = heading ? "h1" : "p";
  return (
    <div className="flex flex-col items-center gap-3 rounded-[28px] border-2 border-card-edge bg-tint-soft px-6 py-14 text-center md:py-16">
      <span aria-hidden className="mb-3 flex items-center">
        {["#f8cb73", "#ef5a3c", "#d91c6b"].map((c, i) => (
          <Swatch key={c} hex={c} className={`h-6 w-14 ${i > 0 ? "-ml-4" : ""}`} />
        ))}
      </span>
      <Title className="display display-4 text-ink">{title}</Title>
      <p className="max-w-[460px] text-ink-2">{body}</p>
      {action && (
        <Link href={action.href} className="btn btn-primary mt-4">
          {action.label}
        </Link>
      )}
    </div>
  );
}

/** The one way back up a level, the same on every page: a quiet chevron and the name of where it goes. */
export function BackLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="btn btn-ghost btn-sm -ml-3.5 mb-5 gap-1.5 md:mb-6">
      <ChevronLeft className="size-[18px]" />
      {children}
    </Link>
  );
}

export function PageSkeleton() {
  return (
    <div className="container-page py-12" aria-busy="true" aria-label="Loading">
      <div className="mb-4 h-11 w-2/3 max-w-md animate-pulse rounded-xl bg-blush-100" />
      <div className="mb-10 h-5 w-1/2 max-w-sm animate-pulse rounded bg-blush-100" />
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-80 animate-pulse rounded-[14px] bg-blush-100" />
        ))}
      </div>
    </div>
  );
}

/** "Tue, Dec 8, 10:00 AM EST": the zone named the way people say it (lib/zones.ts). */
export function formatWhen(iso: string, timezone: string, opts: Intl.DateTimeFormatOptions = {}) {
  return formatInZone(iso, timezone, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
    ...opts,
  });
}
