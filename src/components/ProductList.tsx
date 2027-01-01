import type { LookProduct } from "@/lib/queries";
import { learnersSeeLink, storeLink } from "@/lib/affiliate";
import { CheckCircle, ExternalLink } from "@/components/icons";
import { Swatch } from "@/components/ui";

// A look's products, with their shades and store links: under a tutorial once it's unlocked, and on a live session's
// page once the session is over (the owner's notes, 2026-12-16; sessions/[id] productsShown). Every product shows with its link, checked or not, as some stores
// don't let us open their pages (the user, 2026-12-17: "Keep unverified products visible"); one whose link we've
// checked against the product has a badge. One the checker couldn't match is shown too, as the artist was asked to
// double-check it (the user, 2027-01-01). One that needs fixing isn't: the page doesn't exist, the link isn't allowed, it
// goes through a referral page, or our team found it's a different product (affiliate.ts learnersSeeLink).

function ProductLink({ p }: { p: LookProduct }) {
  // With Blurbule's code for the store as it is now, even on a link checked before the code was added.
  // A link to double-check is shown too (the user, 2027-01-01: "Learners should see a flagged link"; affiliate.ts).
  const href = learnersSeeLink(p) ? storeLink(p) : null;
  if (href) {
    return (
      <a href={href} target="_blank" rel="sponsored noopener noreferrer" className="btn btn-secondary btn-sm shrink-0">
        Buy at {p.retailer}
        <ExternalLink />
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    );
  }
  return <span className="shrink-0 text-label text-ink-3">{p.verify_status === "pending" ? "Store link being checked" : "No store link yet"}</span>;
}

export function ProductRow({ p }: { p: LookProduct }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3.5">
      <Swatch hex={p.shade_hex} glossy={p.category === "Lipstick"} className="h-7 w-14" />
      <div className="min-w-0 flex-1 basis-[12rem]">
        <p className="text-tag text-ink-3">{p.category}</p>
        <p className="text-small leading-snug text-ink">
          <span className="font-semibold">{p.brand}</span> {p.name}
        </p>
        {/* The shade, or a variation such as a size: on its own, as "Shade" would name a variation wrongly. */}
        {p.shade && <p className="text-label text-ink-2">{p.shade}</p>}
        {p.verify_status === "verified" && (
          <p className="mt-1 flex items-center gap-1 text-label font-semibold text-sage">
            <CheckCircle className="size-4 shrink-0" />
            Link verified
          </p>
        )}
      </div>
      <ProductLink p={p} />
    </li>
  );
}

