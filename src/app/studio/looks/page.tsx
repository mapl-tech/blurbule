import Link from "next/link";
import { firstName } from "@/lib/names";
import { Suspense } from "react";
import { requireArtist } from "@/lib/artist-gate";
import { all, one } from "@/lib/db";
import { CARD_LOOK_ORDER } from "@/lib/queries";
import { CardLookBadge, CardLookStar } from "@/components/CardLookStar";
import { formatUsd, withCardFee } from "@/lib/money";
import { createLook } from "@/app/actions/studio";
import { Plus } from "@/components/icons";
import { SlideIntoView } from "@/components/SlideIntoView";
import { AfterPhoto, EmptyState, PageSkeleton } from "@/components/ui";
import { LookStatusTags, LookStatusWords } from "@/components/LookStatusTags";
import { BADGE_SQL } from "@/lib/badge";
import { isFullLook, lookKindLabel } from "@/lib/look-kinds";
import { lengthWords } from "@/lib/booking-rules";
import { PaymentNote } from "@/components/PaymentNote";
import { ACCOUNT_ISSUES } from "@/lib/payment-issues";
import { COUNTS_SQL, FREE_LOOKS, LOOK_WEIGHT_SQL, SPOT_CENTS, draftOf, looksWords, renewalQuote, renewalQuotes, spotHistory, spotQuotes, spotsOf, type SpotRow } from "@/lib/look-spots";
import { artistCard, artistDebt, settleCharge, usableCard } from "@/lib/payments";
import { taxLabel } from "@/lib/sales-tax";
import { orderNumber } from "@/lib/order-number";
import { formatDay } from "@/lib/learner-payments";
import { BuySpotsForm, PayOwedForm, RenewChoiceForm, SpotActions, type RenewQuoteView, type SpotQuoteView } from "@/components/LookSpotsForms";
import { CheckNudge, VerifyLook, type CheckOfferView } from "@/components/CheckNudge";
import { LookKindFilter } from "@/components/LookKindFilter";
import { checkOffer } from "@/lib/look-checks";

export const metadata = { title: "Your looks" };

/** "January 12", in the artist's own time zone. */
const dayIn = (iso: string, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "long", day: "numeric" }).format(new Date(iso));
/** "Jan 12": for a chip, which has less room. */

/** "“Glow”, “Soft glam” and “Bold brow”". */
const titles = (looks: { title: string }[]) => {
  const t = looks.map((l) => `“${l.title}”`);
  return t.length < 2 ? t.join("") : `${t.slice(0, -1).join(", ")} and ${t[t.length - 1]}`;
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
async function LookSpots({ userId, tz, asked, className = "" }: { userId: string; tz: string; asked: boolean; className?: string }) {
  const s = await spotsOf(userId);
  const quotes = await spotQuotes(userId);
  const card = await usableCard(userId);
  const saved = card ?? (await artistCard(userId));
  const renewal = s.until && s.extra ? await renewalQuote(userId, s.extra) : null;
  const owe = s.owed ? await artistDebt(userId) : 0;
  // Paying it now by card: the card fee, and GST/HST on it for an artist in Canada (payments.settleCharge).
  const oweCharge = owe > 0 ? await settleCharge(userId, owe) : null;
  const history: SpotHistory[] = await spotHistory(userId);
  // Free for the month running (they had looks above the free ones before look spots began).
  const free = !!s.until && history.some((r) => r.cycle_end === s.until && r.kind === "grace");
  const views: SpotQuoteView[] = quotes.map((q) => ({
    n: q.n, cents: q.cents, taxLabel: q.tax ? taxLabel(q.tax.province) : null, taxCents: q.tax?.cents ?? 0,
    cardFee: q.cardFee, total: q.total, prorated: q.prorated, raised: q.raised, days: q.days, until: dayIn(q.end, tz), singleCents: q.singleCents,
  }));
  // Above the free ones with no spot: only for a moment, while a month that just ended renews.
  const renewing = !s.owed && !s.until && s.extra > 0;
  // Choosing which looks renew (the user, 2026-12-18: "the cancel renewal button would mean they can choose how many looks
  // they want to renew"): while a month runs and something renews, or they've chosen already.
  const choosing = !s.owed && !!s.until && (s.extra > 0 || s.ending.length > 0);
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
      last4={card?.card_last4 ?? null}
    />
  ) : null;
  // One taught both as a tutorial and live counts as 2 (the user, 2026-12-18): the pans and words count that way.
  const usedFree = Math.min(s.looks, FREE_LOOKS);
  const usedPaid = Math.min(Math.max(0, s.looks - FREE_LOOKS), s.paid);
  // Room to publish: drafts are free, one at a time (the user, 2026-12-19), so a look takes its room when it's published.
  const room = s.room
    ? `room for ${s.room} more ${s.room === 1 ? "look" : "looks"}`
    : s.owed
      ? "nothing more can be published until what you owe is paid"
      : "buy a look spot to publish another";
  const day = s.until ? dayIn(s.until, tz) : null;
  const held = `${s.paid === 1 ? "Your look spot is" : `Your ${s.paid} look spots are`} ${free ? "free" : "paid"} until ${day}`;
  // What renews and when, only while something does (what's owed has its own box below).
  const renews = renewing
    ? "Your look spots are renewing now: check back in a few minutes."
    : s.owed || !day
      ? null
      : renewal
        ? `${s.paid ? `${held}. Then` : `On ${day},`} ${looksWords(s.extra)} above ${FREE_LOOKS} ${s.extra === 1 ? "renews" : "renew"} for ` +
          `${formatUsd(renewal.total)}${card ? `, charged to your card ending ${card.card_last4}` : ""}.`
        : s.paid
          ? `${held}, and nothing renews then${s.ending.length ? ": the looks you keep are all free" : ""}.`
          : null;

  return (
    <section id="spots" aria-labelledby="spots-h" className={`card mt-8 scroll-mt-24 p-5 md:mt-10 md:p-8 ${className}`.trim()}>
      <h2 id="spots-h" className="display display-4 text-ink">
        Look spots
      </h2>
      <p className="mt-2 max-w-[40rem] text-ink-2">
        Your first {FREE_LOOKS} published looks are free. Each one after that takes a look spot: {formatUsd(SPOT_CENTS)} a month, or
        less in a bundle.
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
              : `You’re using all ${s.paid ? "your free looks and look spots" : `${FREE_LOOKS} free looks`}. Buy a look spot below to publish another.`}
        </p>
      )}

      {/* Where they stand: the palette, and the same in words beside it. */}
      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
        <SpotPalette looks={s.looks} paid={s.paid} />
        <div className="min-w-[14rem] flex-1">
          <p className="text-ink">
            <span className="font-semibold tabular-nums">
              {usedFree} of {FREE_LOOKS}
            </span>{" "}
            free looks
            {s.paid ? (
              <>
                {" "}and <span className="font-semibold tabular-nums">{usedPaid} of {s.paid}</span> look {s.paid === 1 ? "spot" : "spots"}
              </>
            ) : null}{" "}
            used, {room}.
          </p>
          {s.twoWays > 0 && (
            <p className="mt-0.5 text-small text-ink-2">
              {s.twoWays === 1 ? "1 look is taught both ways, so it counts twice." : `${s.twoWays} looks are taught both ways, so each counts twice.`}
            </p>
          )}
          {renews && <p className="mt-1.5 text-small text-ink-2">{renews}</p>}
          {!s.owed && day && s.ending.length > 0 && (
            <p className="mt-0.5 text-small text-ink-2">
              {s.ending.length === 1 ? "1 look you chose not to renew is deleted" : `${s.ending.length} looks you chose not to renew are deleted`} on {day}.
            </p>
          )}
        </div>
      </div>

      {s.owed ? (
        // A renewal their card couldn't pay: what's hidden, when it's deleted, and the way to pay now.
        <section aria-labelledby="owed-h" className="mt-6 rounded-[20px] border-2 border-danger bg-white p-5 md:p-6">
          <h3 id="owed-h" className="text-title font-semibold text-ink">
            We couldn’t charge your card for your look spots
          </h3>
          <p className="mt-2 max-w-[40rem] text-ink-2">
            {s.hidden.length
              ? `Until it’s paid, ${s.hidden.length === 1 ? "this look is" : "these looks are"} hidden: ${titles(s.hidden)}. ` +
                `If it isn’t paid by ${dayIn(s.owed.cycle_end, tz)}, ${s.hidden.length === 1 ? "it’s" : "they’re"} deleted, and learners ` +
                `who bought or booked ${s.hidden.length === 1 ? "it keep it" : "one keep it"}. `
              : ""}
            It’s on your balance meanwhile, so it also comes off your future earnings.
          </p>
          {card ? (
            <PayOwedForm
              owe={owe}
              total={oweCharge!.total}
              tax={oweCharge!.tax ? { label: taxLabel(oweCharge!.tax.province), cents: oweCharge!.tax.cents } : null}
              raised={oweCharge!.total > withCardFee(owe + (oweCharge!.tax?.cents ?? 0))}
              last4={card.card_last4!}
              more={owe > s.owed.cents + s.owed.tax_cents}
            />
          ) : (
            <p className="mt-5">
              <Link href="/studio/payouts?tab=card" className="btn btn-primary w-full sm:w-auto">
                {saved ? "Save a new card to pay" : "Save a card to pay"}
              </Link>
            </p>
          )}
        </section>
      ) : renewing ? null : card ? (
        // Buttons that open their forms (the user, 2026-12-18: "the 'buy look spot' is a button and that should be
        // obvious"), with Cancel renewal beside Buy look spots (the user, 2026-12-18).
        <div className="mt-6">
          <SpotActions open={asked && !s.room ? "buy" : null} buy={<BuySpotsForm quotes={views} last4={card.card_last4!} />} renew={renewForm} />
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
  const looks = await all<{
    id: string; title: string; status: string; kind: string; badge: number; price_cents: number; photo_before: string | null;
    photo_front: string | null; removed_at: string | null; held_at: string | null; hidden_at: string | null;
    unpaid_at: string | null; ticked: number; sell_tutorial: number; sell_live: number; live_minutes: number | null;
    live_price_cents: number | null; renew_off_until: string | null; checking: string | null;
  }>(
    `SELECT l.id, l.title, l.status, l.kind, ${BADGE_SQL} AS badge, l.price_cents, l.photo_before, l.photo_front, l.removed_at, l.held_at,
            l.hidden_at, l.unpaid_at, l.sell_tutorial, l.sell_live, l.live_minutes, l.live_price_cents, l.renew_off_until,
            EXISTS (SELECT 1 FROM checklists c WHERE c.kind = 'tutorial' AND c.look_id = l.id AND c.video_file = l.video_file) AS ticked,
            (SELECT k.status FROM look_checks k WHERE k.look_id = l.id AND k.status IN ('pending','waiting','changes')
              ORDER BY k.created_at DESC LIMIT 1) AS checking
       FROM looks l WHERE l.expert_id = ? AND l.deleted_at IS NULL ORDER BY l.created_at DESC`,
    user.id,
  );
  // The look learners see on their card in the decks, with the gold star (lib/queries.ts CARD_LOOK_ORDER): the published
  // full look they starred, else the one chosen for them. Their other published full looks can be starred instead.
  const cardLook = await one<{ id: string }>(
    `SELECT l.id FROM looks l JOIN expert_profiles e ON e.user_id = l.expert_id
      WHERE l.expert_id = ? AND l.status = 'published' AND l.kind = 'full' ORDER BY ${CARD_LOOK_ORDER} LIMIT 1`,
    user.id,
  );
  const starrable = (l: { status: string; kind: string }) => l.status === "published" && l.kind === "full";
  const first = firstName(user.name);
  const tz = user.timezone || "UTC";
  // Published tutorials our team could check now: offered under the list of looks (CheckNudge), and each under its own
  // card (VerifyLook), for that look alone.
  const toCheck = await checkOffer(user.id);
  const checkOne = (id: string): CheckOfferView | null => {
    const look = toCheck?.looks.find((x) => x.id === id);
    return toCheck && look ? { looks: [look], quotes: toCheck.quotes.slice(0, 1), last4: toCheck.last4, expired: toCheck.expired } : null;
  };
  // Their draft: one at a time (the user, 2026-12-19: "any unpublished draft has to be deleted or published to clear up
  // room to create another draft"). New look, pressed with a draft, comes back here saying so (createLook, ?draft=1), and
  // the page slides down to it. The draft opens from its card below, and is deleted inside it (Delete draft); the Open
  // your draft and Delete draft buttons are off this page (the user, 2026-12-20).
  const draft = await draftOf(user.id);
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
          on you. List every product and shade used, and teach it as a video tutorial, live, or both. Save it as a draft any
          time, free: only you see it until you publish.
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
      <LookSpots userId={user.id} tz={tz} asked={sp.spot === "1"} className={toCheck ? "min-[1360px]:col-start-1 min-[1360px]:row-start-1" : ""} />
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
            Drafts and published, newest first. Open a look to change it or publish it.
            {cardLook
              ? looks.filter(starrable).length > 1
                ? " Learners see your starred look first on your card as they swipe through artists, and can tap through more of your full looks. To put another first, tap its star."
                : " Learners see your starred look on your card as they swipe through artists."
              : ""}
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
                      {/* How it's taught (the user, 2026-12-12): one line each, with its own price. */}
                      {!isFullLook(l.kind) && <p className="mt-1.5 text-small text-ink-2">{lookKindLabel(l.kind)}</p>}
                      {l.sell_tutorial ? (
                        <p className="mt-1.5 text-small text-ink-2">
                          {/* Its price only, not how many sold (the user, 2026-12-20: "remove number sold"). */}
                          Tutorial: {l.price_cents ? formatUsd(l.price_cents) : "no price yet"}
                        </p>
                      ) : null}
                      {l.sell_live ? (
                        <p className="mt-1 text-small text-ink-2">
                          Live: {l.live_minutes && l.live_price_cents ? `${lengthWords(l.live_minutes)}, ${formatUsd(l.live_price_cents)}` : "no length and price yet"}
                        </p>
                      ) : null}
                      {!l.sell_tutorial && !l.sell_live && <p className="mt-1.5 text-small text-ink-2">Not set up yet</p>}
                      {/* The Verified badge, earned by a learner's checklist or our team's check (lib/badge.ts). */}
                      {l.status === "published" && l.badge ? <p className="mt-1 text-small font-semibold text-sage">Verified</p> : null}
                      {/* On sale since before checklists began (lib/checklists.ts): it stays on sale, and its artist is asked. */}
                      {l.status === "published" && l.sell_tutorial && !l.ticked ? <p className="mt-1 text-small font-semibold text-rose-700">Tick the checklist for your video</p> : null}
                      {/* Our team's check under way, in the words of its page (VerifiedBox in [id]/page.tsx). */}
                      {l.status === "published" && !l.badge && (l.checking === "waiting" || l.checking === "pending") ? (
                        <p className="mt-1 text-small font-semibold text-ink-2">With our team for its check</p>
                      ) : null}
                      {l.status === "published" && !l.badge && l.checking === "changes" ? (
                        <p className="mt-1 text-small font-semibold text-rose-700">What to change for the Verified badge</p>
                      ) : null}
                    </Link>
                    {/* The star in the photo's corner: gold on the look learners see on the card, a button on the other published
                        full looks (CardLookStar.tsx). */}
                    {l.id === cardLook?.id ? <CardLookBadge title={l.title} /> : starrable(l) ? <CardLookStar lookId={l.id} title={l.title} /> : null}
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
