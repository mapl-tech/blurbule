import type { StaticImageData } from "next/image";
import undertones from "@/assets/blog/undertones-explained-warm-cool-neutral-olive.jpg";
import deepSkin from "@/assets/blog/deep-skin-foundation-shade-ranges.jpg";

/**
 * A post's picture, shown on its card in the blog list and at the top of the post (the user, 2026-12-20: "add pictures").
 * Kept here by the post's slug, cropped 3:2 to 1800x1200 in src/assets/blog/ (named by the slug). A post without one keeps
 * the card without a picture. `alt` is for the post page only: on a card the picture sits inside a link that its title
 * already names, so there it's decoration. `credit` shows under the picture on the post page. Never a close-up of part of
 * a face: whole faces, head and shoulders or wider (the user, 2026-12-20: "Do not have zoomed in images like this on the
 * blogs", about the copper-eye close-up the undertones post had).
 */
export type BlogCover = { src: StaticImageData; alt: string; credit?: string; position?: string };

const COVERS: Record<string, BlogCover> = {
  // Two of the site's own head-and-shoulders photos (the swipe deck's), side by side at their own framing, 12px apart.
  "undertones-explained-warm-cool-neutral-olive": {
    src: undertones,
    alt: "Two women in soft everyday makeup: one with wavy dark hair and a rust top, one with long black hair and a mustard top.",
  },
  "deep-skin-foundation-shade-ranges": {
    src: deepSkin,
    alt: "A smiling woman with deep skin and short natural hair, wearing glowing foundation, peach eyeshadow and coral lipstick.",
    position: "50% 30%",
  },
};

export const blogCover = (slug: string): BlogCover | null => COVERS[slug] ?? null;
