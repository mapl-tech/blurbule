import Image from "next/image";
import { Envelope } from "@/components/icons";
import { BrandLogo } from "@/components/Logo";
import { ScaledScreen } from "@/components/ScaledScreen";
import { livePosts } from "@/lib/blog";
import { blogCover, type BlogCover } from "@/lib/blog-covers";
import { DEFAULT_INTRO } from "@/lib/newsletter";

/** A newsletter laid out at a phone mail app's width, then scaled to fit (ScaledScreen); taller than any panel shows, so
 *  the panel's foot always cuts it. */
const MAIL = { width: 440, height: 760 };
/** The email's own type (lib/email.ts, renderEmailHtml): mail apps show the system's font. */
const MAIL_FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";

type Item = { title: string; text: string };

/**
 * The newsletter panel's picture: the newsletter as it arrives (lib/email.ts, renderEmailHtml: the logo, its opening
 * words, then each new guide's title and summary between thin lines), filled with the blog's two newest guides, their
 * real titles and summaries. Behind it, the newest guide's own picture: the email has no pictures, so the photo sits
 * beside it, never in it. Decoration: the list above the panel already names every guide.
 */
export async function NewsletterPicture() {
  const posts = (await livePosts()).slice(0, 2);
  return (
    <MailScene cover={posts[0] ? blogCover(posts[0].slug) : null} items={posts.map((p) => ({ title: p.title, text: p.summary }))} />
  );
}

/** While the guides load: the same picture, the same size, with soft bars for the words. */
export function NewsletterPictureFallback() {
  return <MailScene cover={null} items={null} />;
}

function MailScene({ cover, items }: { cover: BlogCover | null; items: Item[] | null }) {
  return (
    <>
      {(cover || !items) && (
        <div className="cta-cover">
          {cover ? (
            <Image
              src={cover.src}
              alt=""
              fill
              placeholder="blur"
              sizes="(min-width: 1024px) 280px, 220px"
              className="object-cover"
              style={cover.position ? { objectPosition: cover.position } : undefined}
            />
          ) : null}
        </div>
      )}
      <div className="cta-mail">
        <div className="cta-mail-card">
          <ScaledScreen {...MAIL}>
            <MailBody items={items} />
          </ScaledScreen>
        </div>
        <span className="cta-mail-badge">
          <Envelope className="size-6" />
        </span>
      </div>
    </>
  );
}

/** The email's card, as renderEmailHtml draws it: 32px in, the logo, the opening words, then the guides. */
function MailBody({ items }: { items: Item[] | null }) {
  return (
    <div className="h-full bg-white px-8 pt-8 text-left" style={{ fontFamily: MAIL_FONT }}>
      <BrandLogo className="mb-7 h-16 w-auto" />
      <p className="mb-4 text-[16px] leading-[1.55] text-cocoa">{DEFAULT_INTRO.general}</p>
      {items
        ? items.map((i) => (
            <div key={i.title} className="mb-5 border-b border-card-edge pb-5">
              <p className="text-[18px] leading-[1.35] font-bold text-tangerine-ink">{i.title}</p>
              <p className="mt-1.5 text-[15px] leading-[1.55] text-cocoa">{i.text}</p>
            </div>
          ))
        : [0, 1].map((n) => (
            <div key={n} className="mb-5 flex flex-col gap-2.5 border-b border-card-edge pb-5">
              <span className="h-5 w-4/5 rounded bg-blush-100" />
              <span className="h-3.5 w-full rounded bg-blush-100" />
              <span className="h-3.5 w-2/3 rounded bg-blush-100" />
            </div>
          ))}
    </div>
  );
}
