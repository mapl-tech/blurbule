import Image from "next/image";
import glow from "@/assets/hero/finished-look.jpg";
import { Coins } from "@/components/icons";
import { formatUsd, MAX_PRICE_CENTS, MIN_PRICE_CENTS } from "@/lib/money";

const price = (cents: number) => formatUsd(cents).replace(/\.00$/, "");

/**
 * Beside the artist sign-up form (/signup?role=expert), from 1024px up: what teaching here looks like, in place of the
 * learners' matches deck (the user, 2026-12-20: "/signup?role=expert needs to look more award winning"). A finished
 * look in the dark panel of the artist page's close, where "Create my artist account" was pressed, with a sample look
 * card and the price range. It stays in view while the form scrolls. Decorative: the heading and ticks beside it say
 * the same, so it's hidden from screen readers. The photo isn't one of the home page's (the user dislikes repeats).
 */
export function ArtistSignupShowcase() {
  return (
    <div className="su-art" aria-hidden>
      <div className="su-art-stage">
        <div className="su-art-photo">
          <Image
            src={glow}
            alt=""
            fill
            // Shown only from 1024px; below that the panel is hidden and the smallest file is enough. The photo is wide
            // (2.1:1) and covers a 360 by 453 frame, so it's drawn about 952px wide: the file is picked for that width.
            sizes="(min-width: 1024px) 952px, 1px"
            loading="eager"
            fetchPriority="high"
            className="object-cover"
            style={{ objectPosition: "76% 50%" }}
          />
        </div>
        <p className="su-art-note su-art-price">
          <span className="s-icon s-icon-sm s-icon-peach">
            <Coins />
          </span>
          <span>
            <strong className="block font-semibold text-cocoa">You set the price</strong>
            <span className="block text-cocoa-2">
              {price(MIN_PRICE_CENTS)} to {price(MAX_PRICE_CENTS)}
            </span>
          </span>
        </p>
        <div className="su-art-note su-art-look">
          <p className="display text-[18px] leading-snug text-cocoa">Peach glow, everyday</p>
          <p className="mt-2 flex flex-wrap gap-2">
            <span className="su-chip">Video tutorial</span>
            <span className="su-chip">Live session</span>
          </p>
        </div>
      </div>
    </div>
  );
}
