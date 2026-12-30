import Link from "next/link";
import { LIVE_LOOKS, NO_LIVE_LENGTH, liveLooksOf } from "@/lib/live-looks";
import { formatUsd } from "@/lib/money";
import { lengthWords } from "@/lib/booking-rules";
import { firstName } from "@/lib/names";
import { AfterPhoto } from "@/components/ui";
import { LookStatusTags, LookStatusWords } from "@/components/LookStatusTags";

/**
 * The looks an artist teaches live, each with its own length and price (the user, 2026-12-12), drafts too, with their
 * finished photos (the user, 2026-12-15: "should have the looks (picture) up"). On the artist's Live sessions page, with
 * the sessions booked from them (the user, 2026-12-19: "move this into the artist live session tab"). On the page itself,
 * each look in a white card of its own (the user, 2026-12-20: "make this individual boxes too"; it had been one white
 * card holding them all), the same in design and size as the Looks page's (the user, 2026-12-20: "align the artist live
 * session page to look same as well (individual box design and size)"): three to a row on computers, two on tablets, one
 * on phones, with the same tag on the photo's corner (LookStatusTags.tsx).
 */
export async function LiveLooks({ artistId, artistName, tz, className = "" }: { artistId: string; artistName: string; tz: string; className?: string }) {
  const looks = await liveLooksOf(artistId);
  const you = firstName(artistName);
  return (
    <section className={className} aria-labelledby="looks-h">
      <h2 id="looks-h" className="display display-4 text-ink">
        {LIVE_LOOKS.title}
      </h2>
      {looks.length ? (
        <>
          <p className="mt-2 max-w-[40rem] text-small text-ink-2">{LIVE_LOOKS.intro}</p>
          {/* Each look's finished photo up top (its before photo is the artist's bare face, the same on every card); the
              whole card opens the look, and lifts a little when pointed at (globals.css .lift-card). */}
          <ul role="list" className="mt-6 grid gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3 lg:gap-6">
            {looks.map((l) => (
              <li key={l.id} className="lift-card card relative flex flex-col rounded-[28px] p-3 pb-4">
                <Link href={`/studio/looks/${l.id}`} className="look-link flex-1">
                  <AfterPhoto after={l.photo_front} name={you}>
                    <LookStatusTags look={{ ...l, removed_at: null }} tz={tz} />
                  </AfterPhoto>
                  {/* Two lines of it at most, ending in "…", as on the Looks page; all of it when pointed at. */}
                  <h3 title={l.title} className="look-title display mt-3 line-clamp-2 text-[17px] leading-tight text-ink md:text-[19px]">
                    {l.title}
                  </h3>
                  <LookStatusWords look={{ ...l, removed_at: null }} tz={tz} />
                  <p className="mt-1.5 text-small text-ink-2 tabular-nums">
                    {l.live_minutes && l.live_price_cents ? `${lengthWords(l.live_minutes)}, ${formatUsd(l.live_price_cents)}` : NO_LIVE_LENGTH}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="mt-3 max-w-[40rem] text-ink-2">
          {LIVE_LOOKS.none.before}<span className="font-semibold text-ink">{LIVE_LOOKS.none.strong}</span>{LIVE_LOOKS.none.after}
        </p>
      )}
      <Link href="/studio/looks" className="btn btn-secondary btn-sm mt-8">
        {LIVE_LOOKS.button}
      </Link>
    </section>
  );
}
