import Link from "next/link";
import { Suspense } from "react";
import { requireArtist } from "@/lib/artist-gate";
import { availabilityOf } from "@/lib/availability";
import { AVAILABILITY_WORDS as AW, CARD_PAGE, LIVE_RULES } from "@/lib/availability-words";
import { LiveSettingsForm } from "@/components/StudioForms";
import { ZoneFirst } from "@/components/ZoneFirst";
import { AvailabilityCalendar } from "@/components/AvailabilityCalendar";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Availability" };

// The page's words are in lib/availability-words.ts and its data in lib/availability.ts, shared with the iPhone app's
// own screen (lib/app-availability.ts).

async function Live() {
  const user = await requireArtist("/studio/live");
  const v = await availabilityOf(user);
  return (
    <div className="container-page max-w-[860px] pt-8 md:pt-14">
      <header>
        <h1 className="display display-2 text-ink">{AW.title}</h1>
        <p className="lede mt-4 max-w-[40rem]">{AW.intro}</p>
      </header>
      {/* Hidden from learners after missing a session (bookings.hideArtist), or by our team after a report or a suspension:
          their hours stay, but nobody can book them. */}
      {v.hidden ? (
        <p className="notice notice-warn mt-8" role="status">
          {AW.hidden[v.hidden]}
        </p>
      ) : null}
      {/* An expired or removed card pauses new bookings until a new one is saved (the user, 2026-12-15). */}
      {v.paused && (
        <p className="notice notice-warn mt-8" role="status">
          {AW.paused.before(v.paused.card)}{" "}
          <Link href={CARD_PAGE} className="link font-semibold">
            {AW.paused.link}
          </Link>
          {AW.paused.after}
        </p>
      )}

      <section className="card mt-10 p-6 md:p-8" aria-labelledby="set-h">
        <h2 id="set-h" className="display display-4 mb-6 text-ink">
          {AW.settings}
        </h2>
        <LiveSettingsForm enabled={v.enabled} consented={v.consented} card={v.card} waiting={v.waiting} />
      </section>

      <section className="card mt-8 p-6 md:p-8" aria-labelledby="av-h">
        <h2 id="av-h" className="display display-4 text-ink">
          {AW.hours}
        </h2>
        <p className="mt-2 max-w-[40rem] text-small text-ink-2">{AW.hoursIntro}</p>
        <div className="mt-6">
          <ZoneFirst current={user.timezone} confirmedBefore={v.zoneSet} before={AW.zoneBefore}>
            <AvailabilityCalendar
              today={v.today}
              firstDate={v.first}
              firstFrom={v.firstFrom}
              lastDate={v.last}
              hours={v.hours}
              booked={v.booked}
              sessionMinutes={v.sessionMinutes}
              timezone={user.timezone}
              zoneSet={v.zoneSet}
            />
          </ZoneFirst>
        </div>
      </section>

      {/* One rule per row, label beside it on wider screens: no gaps between rules of different lengths (the owner's
          notes, 2026-12-16). All of them shown, with no scrolling inside the box (the user, 2026-12-19: "remove the
          scroll in 'if plans change' box"; it scrolled after "shorten this box and make it scrollable inside instead",
          and is shorter now that its "Before you join" and "Fees you owe" rows are gone). */}
      <section className="card mt-8 p-6 md:p-8" aria-labelledby="policy-h">
        <h2 id="policy-h" className="display display-4 text-ink">
          {AW.rules}
        </h2>
        <dl className="mt-4 divide-y divide-line">
          {LIVE_RULES.map(([when, then]) => (
            <div key={when} className="grid gap-1 py-4 sm:grid-cols-[13rem_1fr] sm:gap-8">
              <dt className="font-semibold text-ink">{when}</dt>
              <dd className="text-ink-2">
                {typeof then === "string" ? (
                  then
                ) : (
                  <ul className="grid gap-2">
                    {then.map((part) => (
                      <li key={part.label}>
                        <strong className="font-semibold text-ink">{part.label}:</strong> {part.text}
                      </li>
                    ))}
                  </ul>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

export default function LivePage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Live />
    </Suspense>
  );
}
