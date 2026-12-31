import Link from "next/link";
import { formatUsd, splitFees, tutorialShownCents } from "@/lib/money";
import { describeSkin, skinHex } from "@/lib/face";
import { mediaUrl, photoSrcSet } from "@/lib/media";
import { ChevronLeft } from "@/components/icons";
import { formatInZone } from "@/lib/zones";

/**
 * The price learners see for a live session: its artist's price with a third added (money.ts; the user, 2026-12-24). The
 * card processing fee and any taxes are added at checkout.
 */
export const learnerPriceCents = (priceCents: number) => splitFees(priceCents).shownCents;
export const formatLearnerPrice = (priceCents: number) => formatUsd(learnerPriceCents(priceCents));

/**
 * The price learners see for a tutorial: a third added, rounded up to the next whole dollar, as the iPhone app sells it
 * (money.tutorialShownCents; the user, 2026-12-28). The card processing fee and any taxes are added at checkout.
 */
export const tutorialPriceCents = (priceCents: number) => tutorialShownCents(priceCents);
export const formatTutorialPrice = (priceCents: number) => formatUsd(tutorialShownCents(priceCents));

/**
 * A look's finished photo, with the bare face small in its bottom-left corner (the user, 2026-12-19: "i like this
 * design but lets try with a smaller before picture so it doesnt block the after picture, also remove the before
 * after tags", and "everywhere but designed properly"). No labels: the small corner photo reads as the before, and
 * each photo's alt text says which it is. Always the whole photo, in the 3:4 frame (a phone selfie's shape) the studio shows the artist when
 * they add it (the user, 2026-12-19: "the photo shouldnt be cutoff, everything should be contained in what you see"):
 * where a card has no height for it, the photo is drawn narrower, beside the words, never cropped. "sm" is for cards,
 * "md" for a page, "lg" beside a form; `sizes` says how wide it's drawn where that isn't a card's width.
 */
export function BeforeAfter({
  before,
  after,
  name,
  size = "md",
  priority,
  sizes: drawn,
}: {
  before: string | null;
  after: string | null;
  name: string;
  /** deck: on a swipe-deck card, its corners a share of the card's width (DeckCardFrame), as the home page's picture of the deck shows them. */
  size?: "sm" | "md" | "lg" | "deck";
  priority?: boolean;
  /** How wide the finished photo is drawn (an img `sizes`), where that isn't a card's width. */
  sizes?: string;
}) {
  // The deck's are the home page's picture of the deck (DeckDemo: 22px, 10px in and 12px on a 354px card), in shares of
  // the card's width, so a card the fit makes smaller is rounded as that picture is (the user, 2026-12-19: "use this
  // border radius").
  const round = { sm: "rounded-[18px]", md: "rounded-[22px]", lg: "rounded-[26px]", deck: "rounded-[6.2cqw]" }[size];
  const corner = {
    sm: "left-2 bottom-2 rounded-[10px]",
    md: "left-2.5 bottom-2.5 rounded-[12px]",
    lg: "left-3 bottom-3 rounded-[14px]",
    deck: "left-[2.8cqw] bottom-[2.8cqw] rounded-[3.4cqw]",
  }[size];
  // How wide the finished photo is drawn, so the browser fetches no more of it than that.
  const sizes = drawn ?? (size === "sm" ? "(min-width: 1024px) 400px, (min-width: 640px) 50vw, 100vw" : "(min-width: 1024px) 480px, 100vw");
  return (
    <figure className={`relative aspect-[3/4] overflow-hidden ${round} bg-blush-100`}>
      {before ? (
        <span className={`ba-before ${corner} w-1/4`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={mediaUrl(before)!}
            srcSet={photoSrcSet(mediaUrl(before))}
            sizes="112px"
            alt={`${name} without makeup`}
            className="size-full object-cover"
            loading={priority ? "eager" : "lazy"}
            decoding="async"
          />
        </span>
      ) : null}
      {after ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={mediaUrl(after)!}
          srcSet={photoSrcSet(mediaUrl(after))}
          sizes={sizes}
          alt={`${name} wearing the finished look`}
          className="zoom size-full object-cover"
          loading={priority ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : undefined}
          decoding="async"
        />
      ) : (
        <span className="flex size-full items-center justify-center p-4 text-center text-label text-ink-3">
          {before ? "No photo of the finished look yet" : "No photo yet"}
        </span>
      )}
    </figure>
  );
}

/**
 * Just the finished look, on the artist's own list of looks (the user, 2026-12-18: "on the artist page here only put
 * the after look"): one photo in the pair's 3:4 frame, with its outer corners. No label: there's no before beside it.
 * `children`: what sits on the photo (the Looks page's tags in its corner).
 */
export function AfterPhoto({ after, name, children }: { after: string | null; name: string; children?: React.ReactNode }) {
  return (
    <figure className="relative aspect-[3/4] overflow-hidden rounded-[22px] bg-blush-100">
      {after ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={mediaUrl(after)!}
          srcSet={photoSrcSet(mediaUrl(after))}
          sizes="(min-width: 1024px) 320px, (min-width: 640px) 45vw, 90vw"
          alt={`${name} wearing the finished look`}
          className="zoom size-full object-cover"
          loading="lazy"
          decoding="async"
        />
      ) : (
        <span className="flex size-full items-center justify-center p-4 text-center text-label text-ink-3">No photo of the finished look yet</span>
      )}
      {children}
    </figure>
  );
}

/** A product shade, painted like a swatch on the back of a hand. Decorative: the shade name sits beside it as text. */
export function Swatch({ hex, glossy, className = "h-7 w-14" }: { hex: string | null; glossy?: boolean; className?: string }) {
  if (!hex) {
    // A product with no shade (a clear primer, a translucent powder, a colour not given): a dashed circle in the swatch's
    // space, keeping the names in line (the user, 2026-12-31: "use dashed circle for each", of the empty space there).
    return (
      <span aria-hidden className={`inline-flex shrink-0 items-center justify-center ${className}`}>
        <svg viewBox="0 0 28 28" className="h-full max-h-7 w-auto">
          <circle cx="14" cy="14" r="12.5" fill="none" stroke="var(--line-strong)" strokeWidth="1.5" strokeDasharray="3.2 2.6" />
        </svg>
      </span>
    );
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

/** On a tutorial whose video a learner's checklist, or our team's check, has confirmed (lib/badge.ts). Never on an artist. */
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
export function EmptyState({ title, body, action, heading = false, children }: { title: string; body: string; action?: { href: string; label: string }; heading?: boolean; children?: React.ReactNode }) {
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
      {children}
    </div>
  );
}

/**
 * An email address inside a sentence, with the punctuation that follows it (`after`). It moves to the next line whole
 * where it fits, so a hyphen in it is never split like a word at a line's end ("lf-" / "prev@…"), and its full stop
 * stays with it. Only an address longer than the line breaks inside it (the body's overflow-wrap). 2026-12-21.
 */
export function InlineEmail({ email, after = "", className = "font-semibold" }: { email: string; after?: string; className?: string }) {
  return (
    <span className="inline-block max-w-full">
      <span className={className}>{email}</span>
      {after}
    </span>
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
