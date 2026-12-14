import type { LookProduct } from "@/lib/queries";
import { storeLink } from "@/lib/affiliate";
import { ExternalLink } from "@/components/icons";
import { Swatch } from "@/components/ui";

// A look's products, with their shades and checked store links: under a tutorial once it's unlocked, and on a live
// session's page once it's confirmed (the user, 2026-12-12).

function ProductLink({ p }: { p: LookProduct }) {
  // With Blurbule's code for the store as it is now, even on a link checked before the code was added.
  const href = p.verify_status === "verified" ? storeLink(p) : null;
  if (href) {
    return (
      <a href={href} target="_blank" rel="sponsored noopener noreferrer" className="btn btn-secondary btn-sm shrink-0">
        Buy at {p.retailer}
        <ExternalLink />
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    );
  }
  return <span className="shrink-0 text-label text-ink-3">Store link being checked</span>;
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
        {p.shade && <p className="text-label text-ink-2">Shade {p.shade}</p>}
      </div>
      <ProductLink p={p} />
    </li>
  );
}

