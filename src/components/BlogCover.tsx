import Image from "next/image";
import type { BlogCover } from "@/lib/blog-covers";

/**
 * A post's picture (lib/blog-covers.ts), 3:2 in the site's photo frame (22px corners, like the looks' photos), shown as
 * its own blurred copy while it loads. `decorative` on the blog list's cards, whose link is named by the post's title;
 * `eager` for the one picture near the top of a page (loading="eager" + fetchPriority, as Next 16's docs advise in place
 * of the deprecated `priority`).
 */
export function BlogCoverImage({
  cover,
  sizes,
  eager = false,
  decorative = false,
  className = "",
}: {
  cover: BlogCover;
  sizes: string;
  eager?: boolean;
  decorative?: boolean;
  className?: string;
}) {
  return (
    <div className={`relative aspect-[3/2] overflow-hidden rounded-[22px] bg-blush-100 ${className}`}>
      <Image
        src={cover.src}
        alt={decorative ? "" : cover.alt}
        fill
        placeholder="blur"
        sizes={sizes}
        loading={eager ? "eager" : "lazy"}
        fetchPriority={eager ? "high" : undefined}
        className="object-cover"
        style={cover.position ? { objectPosition: cover.position } : undefined}
      />
    </div>
  );
}
