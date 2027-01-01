import Link from "next/link";
import { firstName } from "@/lib/names";
import { Suspense } from "react";
import { requireArtist } from "@/lib/artist-gate";
import { IN_APP_BUY, openedByApp } from "@/lib/auth";
import { all } from "@/lib/db";
import { CardLookBadge, CardLookStar } from "@/components/CardLookStar";
import { formatUsd, withCardFee } from "@/lib/money";
import { createLook } from "@/app/actions/studio";
import { Plus } from "@/components/icons";
import { SlideIntoView } from "@/components/SlideIntoView";
import { AfterPhoto, EmptyState, PageSkeleton } from "@/components/ui";
import { LookStatusTags, LookStatusWords } from "@/components/LookStatusTags";
import { PaymentNote } from "@/components/PaymentNote";
import { ACCOUNT_ISSUES } from "@/lib/payment-issues";
import { COUNTS_SQL, FREE_LOOKS, LOOK_WEIGHT_SQL, SPOT_CENTS, draftOf, looksWords, renewalQuotes, spotQuotes, type SpotRow } from "@/lib/look-spots";
import { allLooksIntro, cardLookOf, dayIn, lookLines, spotSummary, starrable, studioLooksOf, type LookLineKind } from "@/lib/studio-looks";
import { artistCard, artistDebt, settleCharge } from "@/lib/payments";
import { taxLabel } from "@/lib/sales-tax";
import { orderNumber } from "@/lib/order-number";
import { formatDay } from "@/lib/learner-payments";
import { BuySpotsForm, PayOwedForm, RenewAgreeForm, RenewChoiceForm, SpotActions, type RenewQuoteView, type SpotQuoteView } from "@/components/LookSpotsForms";
import { coversSpotsAndChecks } from "@/lib/legal";
import { CheckNudge, VerifyLook, type CheckOfferView } from "@/components/CheckNudge";
import { LookKindFilter } from "@/components/LookKindFilter";
import { checkOffer } from "@/lib/look-checks";

export const metadata = { title: "Your looks" };

/** How each line under a look's title looks (lib/studio-looks.ts lookLines): how it's taught in plain words, what it
 * has earned in green, and what it needs in red. */
const LINE_CLASS: Record<LookLineKind, string> = {
  kind: "mt-1.5 text-small text-ink-2",
  tutorial: "mt-1.5 text-small text-ink-2",
  live: "mt-1 text-small text-ink-2",
  unset: "mt-1.5 text-small text-ink-2",
  verified: "mt-1 text-small font-semibold text-sage",
  checklist: "mt-1 text-small font-semibold text-rose-700",
  checking: "mt-1 text-small font-semibold text-ink-2",
  changes: "mt-1 text-small font-semibold text-rose-700",
};

/**
 * The artist's looks drawn as the pans of a makeup palette: their free ones, then one for each look spot they have.
 * A filled pan is a look; an empty one is room for a new look. A look above them with no spot (while a renewal is owed
 * or going through) is drawn in red. Hidden from screen readers: the words beside it say the same.
 */
function SpotPalette({ looks, paid }: { looks: number; paid: number }) {
  const slots = Math.max(looks, FREE_LOOKS + paid);
  // Past this many, the words beside it say it better than pans.
  if (slots > 30) return null;
  const pans = (from: number, to: number, kind: "free" | "paid" | "none") =>
    Array.from({ length: Math.max(0, to - from) }, (_, i) => {
      const used = from + i < looks;
      return <span key={from + i} className={`spot-pan ${!used ? "spot-pan-empty" : kind === "none" ? "spot-pan-none" : `spot-pan-${kind}`}`} />;
    });
  return (
    <div className="spot-palette" aria-hidden="true">
      <div className="spot-group">
        <div className="spot-pans">{pans(0, FREE_LOOKS, "free")}</div>
        <p className="spot-group-label" aria-hidden="true">Free</p>
      </div>
      {paid > 0 && (
        <div className="spot-group">
          <div className="spot-pans">{pans(FREE_LOOKS, FREE_LOOKS + paid, "paid")}</div>
          <p className="spot-group-label" aria-hidden="true">{paid === 1 ? "Look spot" : "Look spots"}</p>
        </div>
      )}
      {looks > FREE_LOOKS + paid && (
        <div className="spot-group">
          <div className="spot-pans">{pans(FREE_LOOKS + paid, looks, "none")}</div>
          <p className="spot-group-label" aria-hidden="true">No spot</p>
        </div>
      )}
    </div>
  );
}

type SpotHistory = SpotRow & { total_cents: number | null };

/** One line of the artist's look spot payments: what it was for, and what it came to. */
function historyWords(r: SpotHistory, tz: string) {
  const spots = r.spots === 1 ? "1 look spot" : `${r.spots} look spots`;
  const until = dayIn(r.cycle_end, tz);
  const what =
    r.kind === "grace"
      ? `${looksWords(r.spots)} above ${FREE_LOOKS}, free until ${until}`
      : r.kind === "renew"
        ? `${spots} renewed until ${until}`
        : `${spots} bought, until ${until}`;
  const owedCents = r.cents + r.tax_cents;
  const amount =
    r.status === "free"
      ? "Free"
      : r.status === "paid"
        ? formatUsd(r.total_cents ?? owedCents)
        : r.status === "pending"
          ? "Going through"
          : `${formatUsd(owedCents)} owed`;
  const note =
    r.status === "owed"
      ? "We couldn’t charge your card."
      : r.status === "lapsed"
        ? "Not paid in time, so the looks hidden for it were deleted."
        : r.status === "paid" && r.payment_id
          ? `Order ${orderNumber(r.payment_id)}`
          : null;
  return { what, amount, note };
}

/**
 * Look spots (lib/look-spots.ts; the user, 2026-12-15: "the looks should have 3 maximum free (tutorials and live sessions
 * combined)"): where the artist stands, what renews and when, buying more, and paying what's owed when a renewal
 * couldn't be charged. Kept short (the user, 2026-12-19: "the look spots tab is too long with a lot of information on it,
 * simplify it greatly, condense the information greatly with the important things still there"): what's free and what a
 * spot costs, how many they use and have room for, and what renews when, only while something does. The rest is said
 * where it's acted on: the card fee, any applicable taxes, the monthly renewal and no refunds where spots are bought
 * (BuySpotsForm), what happens to a look that doesn't renew where that's chosen (RenewChoiceForm), and all of it in the FAQ.
 */
async function LookSpots({ userId, tz, asked, inApp, className = "" }: { userId: string; tz: string; asked: boolean; inApp: boolean; className?: string }) {
  // Where they stand, in the words the iPhone app's Looks tab shows too (lib/studio-looks.ts).
  const { s, card, history: spotRows, renewing, choosing, usedFree, usedPaid, spots, room, renews, twoWays, ending, owed, app, agreeToRenew } = await spotSummary(userId, tz);
  // A card saved in the iPhone app under its shorter agreement: the website's is asked once before it's charged for look
  // spots (the user approved the card agreement proposal, 2026-12-29), never on a page the app opens.
  const agree = !!card && !coversSpotsAndChecks(card.debit_consent_version);
  const history: SpotHistory[] = spotRows;
  const quotes = await spotQuotes(userId);
  const saved = card ?? (await artistCard(userId));
  // Opened inside the iPhone app (inApp, read by the page): look spots are bought there through Apple, never with the card
  // here (auth.openedByApp).
  const owe = s.owed ? await artistDebt(userId) : 0;
  // Paying it now by card: the card fee, and GST/HST on it for an artist in Canada (payments.settleCharge).
  const oweCharge = owe > 0 ? await settleCharge(userId, owe) : null;
  const views: SpotQuoteView[] = quotes.map((q) => ({
    n: q.n, cents: q.cents, taxLabel: q.tax ? taxLabel(q.tax.province) : null, taxCents: q.tax?.cents ?? 0,
    cardFee: q.cardFee, total: q.total, prorated: q.prorated, raised: q.raised, days: q.days, until: dayIn(q.end, tz), singleCents: q.singleCents,
  }));
  // Choosing which looks renew (the user, 2026-12-18: "the cancel renewal button would mean they can choose how many looks
  // they want to renew"): while a month runs and something renews, or they've chosen already.
  const choice = choosing
    ? await all<{ id: string; title: string; weight: number; off: number }>(
        `SELECT l.id, l.title, ${LOOK_WEIGHT_SQL()} AS weight, (l.renew_off_until IS NOT NULL) AS off FROM looks l
          WHERE l.expert_id = ? AND ${COUNTS_SQL()} ORDER BY l.created_at DESC, l.id`,
        userId,
      )
    : [];
  const renewViews: RenewQuoteView[] = choosing
    ? (await renewalQuotes(userId, Math.max(0, s.looks - FREE_LOOKS))).map((q) => {
        const taxCents = q.tax?.cents ?? 0;
        return { cents: q.cents, taxLabel: q.tax ? taxLabel(q.tax.province) : null, taxCents, cardFee: q.total ? q.total - q.cents - taxCents : 0, total: q.total };
      })
    : [];
  const renewForm = choosing ? (
    <RenewChoiceForm
      looks={choice.map((l) => ({ id: l.id, title: l.title, weight: Number(l.weight), renews: !Number(l.off) }))}
      quotes={renewViews}
      day={dayIn(s.until!, tz)}
      // Not said to be charged to a card saved in the app until they agree to the website's (2026-12-29).
      last4={agree ? null : card?.card_last4 ?? null}
    />
  ) : null;
  return (
    <section id="spots" aria-labelledby="spots-h" className={`card mt-8 scroll-mt-24 p-5 md:mt-10 md:p-8 ${className}`.trim()}>
      <h2 id="spots-h" className="display display-4 text-ink">
        Look spots
      </h2>
      <p className="mt-2 max-w-[40rem] text-ink-2">
        Your first {FREE_LOOKS} published looks are free. Each one after that takes a look spot: from {formatUsd(SPOT_CENTS)} a month,
        or less each in a bundle.
      </p>

      {/* Sent here to buy a look spot (?spot=1): the page slides down to this box (the user, 2026-12-19: "it could slide
          down to where they have to purchase a look spot instead of nothing happening"). */}
      {asked && <SlideIntoView id="spots" />}
      {asked && (
        <p className="notice notice-info mt-5" role="status">
          {s.owed
            ? "Pay what you owe for your look spots first: then you can publish more looks."
            : s.room
              ? `You have room to publish ${s.room === 1 ? "1 more look" : `${s.room} more looks`} now.`
              : s.app
                ? `You’re using all your free looks and look spots. Choose more room on the Looks tab in the Blurbule app to publish another.`
                : `You’re using all ${s.paid ? "your free looks and look spots" : `${FREE_LOOKS} free looks`}. Buy a look spot below to publish another.`}
        </p>
      )}

      {/* Where they stand: the palette, and the same in words beside it. */}
      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
        <SpotPalette looks={s.looks} paid={spots} />
        <div className="min-w-[14rem] flex-1">
          <p className="text-ink">
            <span className="font-semibold tabular-nums">
              {usedFree} of {FREE_LOOKS}
            </span>{" "}
            free looks
            {spots ? (
              <>
                {" "}and <span className="font-semibold tabular-nums">{usedPaid} of {spots}</span> look {spots === 1 ? "spot" : "spots"}
              </>
            ) : null}{" "}
            used, {room}.
          </p>
          {twoWays && <p className="mt-0.5 text-small text-ink-2">{twoWays}</p>}
          {renews && <p className="mt-1.5 text-small text-ink-2">{renews}</p>}
          {app && <p className="mt-1.5 text-small text-ink-2">{app}</p>}
          {ending && <p className="mt-0.5 text-small text-ink-2">{ending}</p>}
        </div>
      </div>

      {s.owed && owed ? (
        // A renewal their card couldn't pay: what's hidden, when it's deleted, and the way to pay now.
        <section aria-labelledby="owed-h" className="mt-6 rounded-[20px] border-2 border-danger bg-white p-5 md:p-6">
          <h3 id="owed-h" className="text-title font-semibold text-ink">
            {owed.title}
          </h3>
          <p className="mt-2 max-w-[40rem] text-ink-2">{owed.body}</p>
          {card && agree && inApp ? null : card ? (
            <PayOwedForm
              owe={owe}
              total={oweCharge!.total}
              tax={oweCharge!.tax ? { label: taxLabel(oweCharge!.tax.province), cents: oweCharge!.tax.cents } : null}
              raised={oweCharge!.total > withCardFee(owe + (oweCharge!.tax?.cents ?? 0))}
              last4={card.card_last4!}
              more={owe > s.owed.cents + s.owed.tax_cents}
              agree={agree}
            />
          ) : (
            <p className="mt-5">
              <Link href="/studio/payouts?tab=card" className="btn btn-primary w-full sm:w-auto">
                {saved ? "Save a new card to pay" : "Save a card to pay"}
              </Link>
            </p>
          )}
        </section>
      ) : renewing || app ? null : card ? (
        // Buttons that open their forms (the user, 2026-12-18: "the 'buy look spot' is a button and that should be
        // obvious"), with Cancel renewal beside Buy look spots (the user, 2026-12-18).
        <div className="mt-6">
          {inApp && <p className="notice notice-info mb-4">{IN_APP_BUY}</p>}
          <SpotActions open={asked && !s.room && !inApp ? "buy" : null} buy={inApp ? null : <BuySpotsForm quotes={views} last4={card.card_last4!} agree={agree} />} renew={renewForm} />
          {/* Before a renewal it would charge to a card saved in the app: the website's agreement, asked once. Kept in
              place while it isn't needed (show), so its thanks stays once they've agreed and the page refreshes. */}
          {!inApp && <RenewAgreeForm show={agreeToRenew} />}
        </div>
      ) : (
        <div className="mt-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="max-w-[36rem] text-ink-2">
              {saved
                ? "Your card on file has expired. Save a new one on your Payouts page to buy look spots."
                : "Look spots are charged to the card you save on your Payouts page. Save one to buy them."}
            </p>
            <Link href="/studio/payouts?tab=card" className="btn btn-secondary w-full shrink-0 sm:w-auto">
              {saved ? "Save a new card" : "Save a card"}
            </Link>
          </div>
          {/* Without a card, they can still choose which looks renew, so fewer are hidden if it can't be charged. */}
          {renewForm && (
            <div className="mt-5">
              <SpotActions open={null} buy={null} renew={renewForm} />
            </div>
          )}
        </div>
      )}

      {history.length > 0 && (
        <details className="group mt-6 border-t border-line pt-5">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 text-title font-semibold text-ink [&::-webkit-details-marker]:hidden">
            Your look spot payments
            <span aria-hidden="true" className="text-ink-3 transition-transform group-open:rotate-180">
              ▾
            </span>
          </summary>
          <ul role="list" className="mt-3 divide-y divide-line">
            {history.map((r) => {
              const h = historyWords(r, tz);
              return (
                <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3.5">
                  <div className="min-w-0">
                    <p className="text-ink">{h.what}</p>
                    <p className="mt-0.5 text-small text-ink-2">
                      {formatDay(r.created_at, tz)}
                      {h.note ? `. ${h.note}` : ""}
                    </p>
                  </div>
                  <p className={`tabular-nums ${r.status === "owed" || r.status === "lapsed" ? "font-semibold text-danger" : "text-ink"}`}>{h.amount}</p>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-small text-ink-2">Each payment’s receipt was emailed to you.</p>
        </details>
      )}
    </section>
  );
}

async function Looks({ searchParams }: { searchParams: PageProps<"/studio/looks">["searchParams"] }) {
  const user = await requireArtist("/studio/looks");
  const sp = await searchParams;
  // Whether the page was opened inside the iPhone app is read here, with the rest of the request, and handed to LookSpots:
  // read further down, it could come after the page was sent, where Next.js refuses it.
  const inApp = await openedByApp();
  // The rest is read at once rather than one after another (the user, 2026-12-31: "Things are really slow"): each only
  // reads. Published tutorials our team could check now: offered under the list of looks (CheckNudge), and each under its
  // own card (VerifyLook), for that look alone; not for the card in a page opened inside the iPhone app (auth.openedByApp).
  // Their draft: one at a time (the user, 2026-12-19: "any unpublished draft has to be deleted or published to clear up
  // room to create another draft"). New look, pressed with a draft, comes back here saying so (createLook, ?draft=1), and
  // the page slides down to it. The draft opens from its card below, and is deleted inside it (Delete draft); the Open
  // your draft and Delete draft buttons are off this page (the user, 2026-12-20).
  const [looks, cardLook, toCheck, draft] = await Promise.all([
    studioLooksOf(user.id),
    cardLookOf(user.id),
    inApp ? null : checkOffer(user.id),
    draftOf(user.id),
  ]);
  const first = firstName(user.name);
  const tz = user.timezone || "UTC";
  const checkOne = (id: string): CheckOfferView | null => {
    const look = toCheck?.looks.find((x) => x.id === id);
    return toCheck && look ? { looks: [look], quotes: toCheck.quotes.slice(0, 1), last4: toCheck.last4, expired: toCheck.expired, agree: toCheck.agree } : null;
  };
  // New look, with a plus so it reads as adding one, in the box of the looks it adds to (the user, 2026-12-20: "change the
  // new look button to be obvious that it means add a new look (for e.g. a plus sign). also consider moving it into the
  // 'all your looks' box"), on the filter's row at its right end (the user, 2026-12-20: "put the 'add new look' button on
  // same row as this"), or in the empty box before the first. Phones have it under the words, above the filter: the
  // three pills and the button don't fit in one row there. One shows at a time, so the keyboard meets it where it's seen.
  const newLook = (
    <form action={createLook} className="shrink-0">
      <button className="btn btn-primary w-full sm:w-auto">
        <Plus />
        New look
      </button>
    </form>
  );
  return (
    <div className="container-page pt-8 md:pt-14">
      <header className="max-w-[40rem]">
        <h1 className="display display-2 text-ink">Your looks</h1>
        <p className="lede mt-4">
          No more gatekeeping. Each look is done on your face: you can apply the makeup yourself, or have someone else apply it
          on you. List every product and shade used, and teach it as a video tutorial, live, or both.
        </p>
      </header>
      {/* Only what stops publishing here, a card or tax information (the user, 2026-12-20: the payout account's reminder
          taken off this page); the account's stay on the overview and the Payouts page. */}
      <PaymentNote className="mt-8" skip={ACCOUNT_ISSUES} />
      {/* On wide screens the look spots and our team's check share a row, the same height (the user, 2026-12-20: "can
          these share horizontal space"), with the looks under both: from 1360px, as the portal's side menu leaves
          the look spots too narrow below that. Otherwise the check stays under the looks (the user, 2026-12-19:
          "put the verified sooner thing below the white box holding all the looks"). */}
      <div className={toCheck ? "min-[1360px]:grid min-[1360px]:grid-cols-[minmax(0,1fr)_minmax(0,21rem)] min-[1360px]:gap-x-8" : undefined}>
      <LookSpots userId={user.id} tz={tz} asked={sp.spot === "1"} inApp={inApp} className={toCheck ? "min-[1360px]:col-start-1 min-[1360px]:row-start-1" : ""} />
      {looks.length === 0 ? (
        <div className="mt-8 md:mt-10">
          <EmptyState
            title="No looks yet"
            body="Start with your signature look, the one people always ask you about. Add your before and finished photos and the products, choose to teach it as a video, live or both, then publish when it’s ready."
          >
            <div className="mt-4">{newLook}</div>
          </EmptyState>
        </div>
      ) : (
        // On the page itself, each look in a white card of its own, as the Library's tutorials, the Saved page's artists and
        // the Live sessions page's looks are (the user, 2026-12-20, of "All your looks": "show me preview" of individual
        // boxes); from 2026-12-18 they had shared one white card ("put the looks into a white box too").
        <section id="all-looks" aria-labelledby="all-looks-h" className="mt-8 scroll-mt-24 md:mt-10 min-[1360px]:col-span-2 min-[1360px]:row-start-2">
          <h2 id="all-looks-h" className="display display-4 text-ink">
            All your looks
          </h2>
          <p className="mt-2 max-w-[40rem] text-small text-ink-2">
            {allLooksIntro(cardLook, looks)}
          </p>
          <div className="mt-4 sm:hidden">{newLook}</div>
          {/* New look pressed while they have a draft (createLook): said here, by the button, and the page slides down to it. */}
          {sp.draft === "1" && draft && (
            <>
              <SlideIntoView id="all-looks" />
              <p className="notice notice-info mt-5" role="status">
                You already have a draft,{" "}
                <Link href={`/studio/looks/${draft.id}`} className="link">
                  “{draft.title}”
                </Link>
                . Publish it or delete it to start a new look: you can have one draft at a time.
              </p>
            </>
          )}
          {/* All, Tutorials or Live sessions (LookKindFilter): each look says how it's taught, for the filter. */}
          <LookKindFilter
            counts={{ tutorial: looks.filter((l) => l.sell_tutorial).length, live: looks.filter((l) => l.sell_live).length }}
            action={<div className="hidden shrink-0 sm:block">{newLook}</div>}
          >
            <ul role="list" className="mt-5 grid gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3 lg:gap-6">
              {looks.map((l) => {
                return (
                  // The box lifts a little when the look is pointed at, not over its star or Verify button (globals.css .lift-card).
                  <li key={l.id} className="lift-card card relative flex flex-col rounded-[28px] p-3 pb-4" data-tutorial={l.sell_tutorial ? "" : undefined} data-live={l.sell_live ? "" : undefined}>
                    <Link href={`/studio/looks/${l.id}`} className="look-link flex-1">
                      {/* Where it stands, in a white tag on the photo's corner, as the Live sessions page's looks have it (the
                          user, 2026-12-20: "put the draft/published tag like this and designed like this"), and when it goes
                          if they chose not to renew it (Cancel renewal); trouble in red. The same tags as the Live sessions
                          page's (LookStatusTags.tsx). The star has the other corner, and the name keeps the card's whole
                          width below (the user, 2026-12-18: "how will it look if the title is long?"). */}
                      <AfterPhoto after={l.photo_front} name={first}>
                        <LookStatusTags look={l} tz={tz} />
                      </AfterPhoto>
                      {/* Two lines of it at most, ending in "…" (the user, 2026-12-18), 19px on computers and 17px on phones (the
                          user, 2026-12-18: "yes"); all of it when pointed at, and on its page. */}
                      <h3 title={l.title} className="look-title display mt-3 line-clamp-2 text-[17px] leading-tight text-ink md:text-[19px]">
                        {l.title}
                      </h3>
                      <LookStatusWords look={l} tz={tz} />
                      {/* How it's taught, each with its own price, then what it has earned or needs (lib/studio-looks.ts lookLines). */}
                      {lookLines(l).map((line) => (
                        <p key={line.kind} className={LINE_CLASS[line.kind]}>
                          {line.text}
                        </p>
                      ))}
                    </Link>
                    {/* The star in the photo's corner: gold on the look learners see on the card, a button on the other published
                        full looks (CardLookStar.tsx). */}
                    {l.id === cardLook ? <CardLookBadge title={l.title} /> : starrable(l) ? <CardLookStar lookId={l.id} title={l.title} /> : null}
                    {/* Its own button to have our team check it (the user, 2026-12-19: "Each unveirfied tutorial should have a
                        'verify' something that they can click to pay to verify that particular look"), outside the card's
                        link, at its foot. */}
                    {(() => {
                      const one = checkOne(l.id);
                      return one ? <VerifyLook offer={one} /> : null;
                    })()}
                  </li>
                );
              })}
            </ul>
          </LookKindFilter>
        </section>
      )}
      {/* Our team's check, under the looks rather than among them (the user, 2026-12-19: "no put the verified
          sooner thing below the white box holding all the looks"), as narrow as a card so its button stays a button's
          width; on wide screens beside the look spots, its words in the middle of the height they share. Its button opens
          the choice of which tutorials to have checked. */}
      {toCheck && (
        <CheckNudge
          className="mt-8 max-w-md md:mt-10 min-[1360px]:col-start-2 min-[1360px]:row-start-1 min-[1360px]:flex min-[1360px]:max-w-none min-[1360px]:flex-col min-[1360px]:justify-center"
          offer={toCheck}
        />
      )}
      </div>
    </div>
  );
}

export default function LooksPage(props: PageProps<"/studio/looks">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Looks searchParams={props.searchParams} />
    </Suspense>
  );
}
