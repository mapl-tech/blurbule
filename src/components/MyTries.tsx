import Link from "next/link";
import { photoSrcSet } from "@/lib/media";
import { Heart } from "@/components/icons";

/** One of the learner's own Tries, as their portal and "Your Tries" list it (lib/tries.ts myTries). */
export type MyTry = {
  id: string;
  photo: string;
  lookId: string;
  lookTitle: string;
  lookOpen: boolean;
  hearts: number;
  comments: { id: string }[];
  hidden: boolean;
  ago: string;
};

/** The learner's Tries as photo cards, each leading to it on its look's page. Members only, like the Tries themselves. */
export function MyTriesGrid({ tries, className = "" }: { tries: MyTry[]; className?: string }) {
  return (
    <ul role="list" className={`grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 ${className}`}>
      {tries.map((t) => {
        const inner = (
          <>
            <span className="relative block">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={t.photo} srcSet={photoSrcSet(t.photo)} sizes="(min-width: 1024px) 220px, 45vw" alt="" loading="lazy" className="aspect-[3/4] w-full rounded-[18px] bg-blush-100 object-cover" />
            </span>
            <span title={t.lookTitle} className="mt-2 line-clamp-2 block font-semibold text-ink [overflow-wrap:anywhere] group-hover:text-rose-700">
              {t.lookTitle}
            </span>
            <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-small text-ink-2">
              <span className="inline-flex items-center gap-1">
                <Heart filled={t.hearts > 0} className="size-4 text-rose-700" />
                <span>
                  {t.hearts}
                  <span className="sr-only"> {t.hearts === 1 ? "heart" : "hearts"}</span>
                </span>
              </span>
              <span>
                {t.comments.length} {t.comments.length === 1 ? "comment" : "comments"}
              </span>
              <span>{t.ago}</span>
            </span>
            {t.hidden && <span className="mt-1 block text-label font-semibold text-danger">Hidden by our team</span>}
            {!t.lookOpen && <span className="mt-1 block text-label text-ink-2">This look is off sale, so its Tries are out of sight.</span>}
          </>
        );
        return (
          <li key={t.id}>
            {t.lookOpen ? (
              <Link href={`/looks/${t.lookId}?try=${t.id}#try-${t.id}`} className="group block">
                {inner}
              </Link>
            ) : (
              <div>{inner}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
