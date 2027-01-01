import type { Metadata } from "next";
import type { ReactNode } from "react";
import { cache, Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { ARTIST_SERVICE_PERCENT, BOOKING_WINDOW_DAYS, CANCEL_PERCENT, REPORT_HOURS, lengthWords } from "@/lib/booking-rules";
import { FAQ_GROUPS, type FaqItem } from "@/lib/faq";
import { CHECK_CENTS } from "@/lib/look-check-rules";
import { LIVE_LENGTHS } from "@/lib/look-kinds";
import { FREE_LOOKS, SPOT_BUNDLE_WORDS, SPOT_PRICE_WORDS } from "@/lib/look-spot-rules";
import { formatUsd, MAX_PRICE_CENTS, MIN_PRICE_CENTS } from "@/lib/money";
import { FaqList } from "@/components/FaqList";
import { HeroCtaWatch } from "@/components/HeroCtaWatch";
import { ArrowRight, Bank, Calendar, Check, CheckBadge, ChevronDown, Clock, Face, Home, Receipt } from "@/components/icons";
// The hero photo (2026-12-20): an artist filming a tutorial at home, the home page's photo until the user had the two
// swapped ("swap this image for the 'start teaching' page hero"). The one made for here, the artist getting ready to
// film (artist-getting-ready.jpg), is the home page's now. The before/after slider before both stays in ./BeforeAfter.tsx.
import filmingAtHome from "@/assets/hero/filming-at-home.jpg";
import atWork from "@/assets/hero/artist-at-work.jpg";
import mustardSweater from "@/assets/sample/mustard-sweater.jpg";
import rainbowLiner from "@/assets/sample/rainbow-liner.jpg";
import ivoryKnit from "@/assets/sample/ivory-knit.jpg";

/*
 * The landing page for makeup artists (the user, 2026-12-20: "Clicking start your teaching takes you to sign up page for
 * artist, it needs to link to a landing page for artists that detail all the benefit for artists. and a CTA for artist to
 * sign up"; then "the artist page needs to look more award winning", "use the same tone we use, make sure it is high
 * conversion", "Get paid to do what you love" for the title, and "it is very word heavy"). So: pictures and numbers
 * first, one short line where words are needed, and the details one tap away ("The fine print", the answers). Every
 * "Start teaching" and "I'm a makeup pro" on the site leads here, and /teach sends visitors here too. Each line stays
 * true of the site: the numbers come from the rules files, fees are named by percentage with "any applicable taxes",
 * and the answers are the FAQ's own. No artist counts, earnings figures or testimonials: there are none to show yet.
 */

export const metadata: Metadata = {
  title: "Get paid to do what you love",
  description:
    "Teach your makeup looks to learners who share your skin tone and features. Free to join, your first 3 looks are free, and you set your own prices for video tutorials and live sessions.",
  alternates: { canonical: "/for-artists" },
};

/** A price without cents when it has none: "$1", "$1,000", "$1.99". */
const price = (cents: number) => formatUsd(cents).replace(/\.00$/, "");
const SHORTEST = lengthWords(LIVE_LENGTHS[0]);
const LONGEST = lengthWords(LIVE_LENGTHS[LIVE_LENGTHS.length - 1]);

type Cta = { href: string; label: string };
const GUEST: Cta = { href: "/signup?role=expert", label: "Create my artist account" };

/**
 * The page's one action, for whoever is reading: a visitor creates an artist account, a learner adds teaching to the
 * account they have ("Teach with the account you have", /teach), and an artist goes to their studio. Read once per page.
 */
const ctaFor = cache(async (): Promise<Cta> => {
  const user = await getCurrentUser();
  if (!user || user.role === "admin") return GUEST;
  return user.teaches ? { href: "/studio", label: "Go to my studio" } : { href: "/teach", label: "Add teaching to my account" };
});

type CtaLook = { id?: string; big?: boolean };

function CtaLink({ cta, id, big }: { cta: Cta } & CtaLook) {
  return big ? (
    <Link id={id} href={cta.href} className="fa-cta">
      {cta.label}
      <span className="fa-cta-arrow" aria-hidden>
        <ArrowRight />
      </span>
    </Link>
  ) : (
    <Link id={id} href={cta.href} className="btn btn-primary btn-lg w-full sm:w-auto">
      {cta.label}
      <ArrowRight />
    </Link>
  );
}

async function CtaForReader(look: CtaLook) {
  return <CtaLink cta={await ctaFor()} {...look} />;
}

/** The visitor's button is in the page from the start, the same size as the one a member gets, so nothing moves. */
function Join(look: CtaLook) {
  return (
    <Suspense fallback={<CtaLink cta={GUEST} {...look} />}>
      <CtaForReader {...look} />
    </Suspense>
  );
}

/** What it costs to start, right under each button. */
function Ticks({ items, className = "" }: { items: string[]; className?: string }) {
  return (
    <ul role="list" className={`s-checks !text-[16px] ${className}`}>
      {items.map((t) => (
        <li key={t}>
          <Check />
          {t}
        </li>
      ))}
    </ul>
  );
}

const STEPS: { title: string; body: string }[] = [
  { title: "Create your free account", body: "Your styles, your story." },
  { title: "Snap one bare-face photo", body: "For matching only. Learners never see it." },
  { title: "Add your first look", body: "Drafts are free, so take your time." },
  { title: "Set up payouts and publish", body: "Then learners can find you." },
];

/** Every fee, big: the number and a few words. The rest of each is in "The fine print" just under. */
// The user's three, in their order (2026-12-20: "order: free to join, 0 followers needed and 3 looks free to start, remove
// the rest"). The paid fees (each look after the free ones, the platform fee, the team check, a late cancel) are all in
// the fine print below, from the same rules.
const STATS: { big: string; small: string }[] = [
  { big: "Free", small: "to join" },
  { big: "0", small: "followers needed" },
  { big: `${FREE_LOOKS} looks`, small: "free to start" },
];

/** Every fee in full, in the order they'd meet it. Taken from the rules, so it always matches the FAQ. */
const FEES: { what: string; cost: string; note: string }[] = [
  { what: "Joining", cost: "Free", note: "No sign-up fee, and drafts are always free." },
  { what: `Your first ${FREE_LOOKS} looks`, cost: "Free", note: "A look you teach both as a tutorial and live counts as 2." },
  {
    what: "Each look after that",
    cost: `From ${SPOT_PRICE_WORDS} a month`,
    note: `Less each in bundles: ${SPOT_BUNDLE_WORDS}. Stop a look’s renewal any time from your Looks page.`,
  },
  {
    what: "Each sale",
    cost: `${ARTIST_SERVICE_PERCENT}% platform fee`,
    // The learner pays the card processing fee, all of it (the user, 2026-12-31: "each person will cover costs related to
    // their thing"), and Wise's fee comes off each payout ("yes and fees from payout").
    note: "Plus any applicable taxes on our fees. Wise’s fee comes off each payout.",
  },
  {
    what: "A check by our team",
    cost: `${price(CHECK_CENTS)} a tutorial`,
    // The check doesn't buy the badge: only a tutorial that meets the whole checklist gets it (faq.ts, "verified" and
    // "team-check").
    note: "Only if you ask for one: if it meets the checklist, it gets the Verified badge without waiting for a learner. Checking it again after changes is free.",
  },
  {
    what: "Cancelling a live session late",
    cost: `${CANCEL_PERCENT}% of your price`,
    note: "Within 24 hours of the session, or if you don’t show up. Cancel earlier and you only cover the card costs of refunding the learner.",
  },
];

// "pill" is what the green pills under the fees say on their own (the user, 2026-12-31: "i dont understnad the green
// bullet points, make them more rrelevant"): each says how getting paid works in plain words; the fine print keeps the
// titles with the details.
const PAID: { title: string; pill: string; body: string; icon: ReactNode }[] = [
  { title: "Through Wise", pill: "Paid to your bank", body: "To a bank or Wise account in your name. Wise’s fee comes off each transfer.", icon: <Bank /> },
  {
    title: "Sale by sale",
    pill: "Paid per sale",
    body: `Sent once the learner confirms it had everything, or ${REPORT_HOURS} hours later if they report no problem.`,
    icon: <Clock />,
  },
  // Replaced the no-shows pill (the user, 2026-12-20: "yes replace it"). The Earnings page lists each sale with the
  // artist's share after fees and when Wise sends it (studio/earnings).
  {
    title: "Track every sale",
    pill: "Track payouts",
    body: "Your Earnings page shows each sale, your share after fees, and when Wise sends it.",
    icon: <Receipt />,
  },
];

/** A number stays on the same line as its unit ("2 weeks", "4 hours") when a line wraps on a phone. */
const keepTogether = (s: string) => s.replace(/(\d) (?=\S)/g, "$1\u00a0");

const LIVE: string[] = [
  `Your hours, up to ${BOOKING_WINDOW_DAYS / 7} weeks ahead`,
  `Sessions from ${SHORTEST} to ${LONGEST}`,
  "Recorded, so your learner can rewatch",
  // The no-show line was taken out (the user, 2026-12-20: "remove this, replace with something better or leave out").
  // Calls run in the site's own room (sessions/[id]/room), so nothing to install.
  "Video calls right in your browser",
].map(keepTogether);

/** The FAQ's own answers to what an artist wonders before joining; the money ones are told above, the rest one tap away. */
const QUESTIONS = ["from-home", "own-face", "artist-face", "change-look", "is-there-an-app"];
const artistItems = FAQ_GROUPS.find((g) => g.id === "artists")?.items ?? [];
const allItems = FAQ_GROUPS.flatMap((g) => g.items);
// The artists' own answer first; "Is there an app?" is in the general questions.
const QUESTION_ITEMS = QUESTIONS.map((id) => artistItems.find((q) => q.id === id) ?? allItems.find((q) => q.id === id)).filter(
  (q): q is FaqItem => !!q,
);

const LINK = "font-semibold text-tangerine-ink underline decoration-tangerine-ink/40 underline-offset-4 hover:decoration-tangerine-ink";
// The frame is 3:4 and the photo wider (about 1.23:1), so it's drawn at the frame's height: about 720px wide once the
// frame is its full 448px (from 640px), and about 1.6 times the frame's width below that.
const HERO_SIZES = "(min-width: 640px) 720px, calc(163.5vw - 80px)";

export default function ForArtistsPage() {
  return (
    <div className="sorbet-page">
      {/* The hero: the user's title, one line on what this is, the button and what it costs to start, beside an artist
          filming a tutorial at home, with the look she's teaching as learners will find it. */}
      <section className="s-section !pb-0 md:!pt-20" aria-labelledby="fa-title">
        <div className="container-page grid items-center gap-12 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:gap-16">
          <div className="fa-hero-copy max-w-[38rem]">
            <p className="s-label s-label-pink">For makeup artists</p>
            {/* Two lines at every width: fa-h1 sizes the title by its column, so "do what you love" fits on one line. The
                lines may still wrap (not nowrap), so a reader's own wider letter spacing (WCAG 1.4.12) moves a word down
                instead of pushing it off the screen. */}
            <h1 id="fa-title" className="display s-h1 fa-h1 mt-5 text-cocoa">
              <span className="block">Get paid to</span>{" "}
              <span className="grad-words block">do what you love</span>
            </h1>
            <p className="s-lede mt-6 max-w-[30rem]">Teach your looks to learners who share your features. You set the price.</p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-6">
              <Join id="hero-cta" />
            </div>
            <Ticks className="mt-6" items={["Free to join", "Approved instantly", "No following needed"]} />
            {/* The header's button is the artists' own here, and steps back while this one shows. */}
            <span hidden data-header-cta="teach" />
            <HeroCtaWatch target="hero-cta" />
          </div>

          <figure className="fa-figure fa-figure-shot mx-auto w-full max-w-[28rem] lg:mr-0">
            <div className="fa-shot">
              <Image
                src={filmingAtHome}
                alt="A makeup artist films a tutorial at home: smiling toward her camera, she sweeps a blush brush across her cheek and holds up a peach palette"
                fill
                sizes={HERO_SIZES}
                // The first thing on screen: fetched straight away, ahead of the scripts.
                loading="eager"
                fetchPriority="high"
                placeholder="blur"
                className="object-cover"
              />
            </div>
            {/* The look she's teaching, as learners will find it. */}
            <div className="fa-look-float">
              <p className="display text-[19px] leading-snug text-cocoa">Peach blush, everyday</p>
              <p className="mt-2 flex flex-wrap items-center gap-2">
                <span className="fa-chip">Video tutorial</span>
                <span className="fa-chip">Live session</span>
                <span className="fa-chip fa-chip-olive">
                  <CheckBadge />
                  Verified
                </span>
              </p>
            </div>
            <p className="fa-note fa-note-match">
              <span className="s-icon s-icon-sm s-icon-peach" aria-hidden>
                <Face />
              </span>
              <span>
                <strong className="block font-semibold text-cocoa">Matched by features</strong>
                <span className="block text-cocoa-2">not by followers</span>
              </span>
            </p>
          </figure>
        </div>
      </section>

      {/* What they get, in tiles of different sizes: the price range as the picture, a tutorial as a thumbnail. */}
      <section className="s-section md:!pt-28" aria-labelledby="fa-why-h">
        <div className="container-page">
          <div className="s-head">
            <h2 id="fa-why-h" className="display s-h2 text-cocoa">
              <span className="whitespace-nowrap">Your looks.</span> <span className="whitespace-nowrap">Your prices.</span>{" "}
              <span className="grad-words grad-words-pink whitespace-nowrap">Your hours.</span>
            </h2>
          </div>
          <ul role="list" className="fa-bento mt-10 md:mt-14">
            <li className="s-tint s-tint-nude fa-tile fa-tile-price">
              <h3 className="display s-h4 s-tint-ink">Name your price</h3>
              <p className="fa-price">
                <span className="grad-words">{price(MIN_PRICE_CENTS)}</span>
                <span className="fa-price-to">to</span>
                <span className="grad-words">{price(MAX_PRICE_CENTS)}</span>
              </p>
              <p className="s-body text-cocoa">For every tutorial and live session.</p>
            </li>
            <li className="s-card fa-tile fa-tile-film">
              <div className="fa-thumb">
                <Image
                  src={atWork}
                  alt="A makeup artist brushes shimmer onto a woman’s closed eyelid as a palette of peach and bronze shadows rests against her cheek"
                  fill
                  sizes="(min-width: 1024px) 360px, (min-width: 768px) 45vw, calc(100vw - 64px)"
                  placeholder="blur"
                  className="object-cover"
                />
                {/* A still, not a player: the play mark sits in the label, not as a big button that would ask for a tap
                    and do nothing. */}
                <span className="fa-chip fa-thumb-chip">
                  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                    <path d="M8 5.6v12.8a1 1 0 0 0 1.5.86l10.4-6.4a1 1 0 0 0 0-1.72L9.5 4.74A1 1 0 0 0 8 5.6Z" />
                  </svg>
                  Video tutorial
                </span>
              </div>
              <h3 className="display s-h4 text-cocoa">
                <span className="whitespace-nowrap">Film it once.</span> <span className="whitespace-nowrap">Sell it on repeat.</span>
              </h3>
              <p className="s-body text-cocoa">You earn every time it’s unlocked.</p>
            </li>
            <li className="s-tint s-tint-olive fa-tile">
              <span className="s-icon s-icon-olive" aria-hidden>
                <Home />
              </span>
              <h3 className="display s-h4 s-tint-ink">Make money from your couch</h3>
              <p className="s-body text-cocoa">Film at home. Teach live by video call.</p>
            </li>
            <li className="s-tint s-tint-pink fa-tile">
              <span className="fa-chip fa-chip-olive fa-chip-lg">
                <CheckBadge />
                Verified
              </span>
              <h3 className="display s-h4 s-tint-ink">Wear the Verified badge</h3>
              <p className="s-body text-cocoa">Verified tutorials come first on your page.</p>
            </li>
            {/* No approval step (the user, 2026-12-30: "approval is immediate and that they can start selling look
                immediately after signing up, no waitlist"; wording "Approved instantly"): publishing needs only their
                face profile and artist profile (lib/studio.ts, publishProblems); learners see it once their card is saved. Runs the full width
                under the others from 768px. */}
            <li className="s-tint s-tint-peach fa-tile fa-tile-wide">
              <span className="s-icon s-icon-peach" aria-hidden>
                <Check />
              </span>
              <div>
                <h3 className="display s-h4 s-tint-ink">Approved instantly</h3>
                <p className="s-body mt-2 text-cocoa">No waitlist. Set up your profile and start selling looks right away.</p>
              </div>
            </li>
          </ul>
        </div>
      </section>

      <section className="s-section !pt-0" aria-labelledby="fa-live-h">
        <div className="container-page">
          <div className="s-grad-card grid gap-8 md:!p-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-center lg:gap-14">
            <div>
              <p className="s-label s-label-glass">
                <Calendar />
                Live sessions
              </p>
              <h2 id="fa-live-h" className="display s-h2 mt-5 text-white">
                One-on-one, on your hours
              </h2>
            </div>
            <ul role="list" className="flex flex-col gap-4">
              {LIVE.map((t) => (
                <li key={t} className="flex gap-3 text-[16px] leading-relaxed text-balance text-white sm:text-[18px]">
                  <Check className="mt-[0.4em] size-4 shrink-0" />
                  {t}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="s-section s-white" aria-labelledby="fa-how-h">
        <div className="container-page">
          <div className="s-head">
            <h2 id="fa-how-h" className="display s-h2 text-cocoa">
              Four steps to <span className="grad-words">your first look</span>
            </h2>
          </div>
          <ol role="list" className="fa-steps mt-10 md:mt-14">
            {STEPS.map((s, i) => (
              <li key={s.title} className="fa-step">
                <span className="fa-step-n" aria-hidden>
                  {i + 1}
                </span>
                <div>
                  <h3 className="display s-h4 text-cocoa">{s.title}</h3>
                  <p className="s-body mt-1">{s.body}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className="mt-10 flex justify-center md:mt-14">
            <Join />
          </div>
        </div>
      </section>

      {/* Every fee before the sign-up (no cost that shows up late): big numbers first, every word of them one tap away. */}
      <section id="costs" className="s-section" aria-labelledby="fa-costs-h">
        <div className="container-page">
          <div className="s-head">
            <h2 id="fa-costs-h" className="display s-h2 text-cocoa">
              Every fee, <span className="grad-words">up front</span>
            </h2>
          </div>
          <ul role="list" className="fa-stats mt-10 md:mt-14">
            {STATS.map((s) => (
              <li key={s.small} className="fa-stat">
                <span className="fa-stat-big">{s.big}</span>
                <span className="fa-stat-small">{s.small}</span>
              </li>
            ))}
          </ul>
          <p className="mx-auto mt-5 max-w-[44rem] text-center text-[16px] leading-relaxed text-balance text-cocoa-2">
            Every other fee is in the fine print below.
          </p>
          <ul role="list" aria-label="How you get paid" className="fa-paid mt-12">
            {PAID.map((p) => (
              <li key={p.title} className="fa-pill">
                <span className="s-icon s-icon-sm s-icon-round s-icon-olive" aria-hidden>
                  {p.icon}
                </span>
                {p.pill}
              </li>
            ))}
          </ul>
          <details className="s-faq fa-fine mx-auto mt-6 max-w-[56rem]">
            <summary>
              The fine print
              <span className="s-faq-chevron" aria-hidden>
                <ChevronDown />
              </span>
            </summary>
            <div className="s-faq-body">
              <dl className="fa-fees">
                {FEES.map((f) => (
                  <div key={f.what} className="fa-fee">
                    <dt className="fa-fee-what">{f.what}</dt>
                    <dd className="fa-fee-cost">{f.cost}</dd>
                    <dd className="fa-fee-note">{f.note}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-4 border-t border-line pt-4">
                Look spots, checks and cancellation fees go on your card on file, with the card processing fee and any
                applicable taxes. The platform fee comes out of each sale.
              </p>
              <ul role="list" className="mt-4 flex flex-col gap-3 border-t border-line pt-4">
                {PAID.map((p) => (
                  <li key={p.title}>
                    <strong className="font-semibold text-cocoa">{p.title}:</strong> {p.body}
                  </li>
                ))}
              </ul>
              <Link href="/faq#artists" className="s-faq-link">
                More in our answers for artists
              </Link>
            </div>
          </details>
          <div className="mt-12 flex justify-center">
            <Join />
          </div>
        </div>
      </section>

      <section className="s-section !pt-0" aria-labelledby="fa-q-h">
        <div className="container-page max-w-[52rem]">
          <div className="s-head">
            <h2 id="fa-q-h" className="display s-h2 text-cocoa">
              You’re probably wondering
            </h2>
          </div>
          <div className="mt-10">
            <FaqList items={QUESTION_ITEMS} />
          </div>
          <p className="mt-6 text-center text-[16px] text-cocoa-2">
            <Link href="/faq#artists" className={`inline-flex min-h-11 items-center ${LINK}`}>
              All our answers for artists
            </Link>
          </p>
        </div>
      </section>

      {/* The last ask (the user, 2026-12-20: "Remove Your first 3 looks are on us", "make the CTA more award winning"): a
          dark panel after the cream page, three finished looks fanned like the cards learners swipe, one big button.
          The user, 2026-12-21: an LGBTQ person in makeup here, rainbow liner chosen, on the left, and the look that was on
          the left moved to the right. The middle look is a Black woman in bronze glam and an ivory knit (the user picked
          the photo and the top, 2026-12-21). */}
      <section className="s-section !pt-0" aria-labelledby="fa-final-h">
        <div className="container-page">
          <div className="fa-final">
            <div className="fa-fan" aria-hidden>
              <div className="fa-fan-card">
                <Image src={rainbowLiner} alt="" fill sizes="(min-width: 1024px) 230px, 170px" placeholder="blur" className="object-cover" />
              </div>
              <div className="fa-fan-card">
                <Image src={ivoryKnit} alt="" fill sizes="(min-width: 1024px) 250px, 190px" placeholder="blur" className="object-cover" />
              </div>
              <div className="fa-fan-card">
                <Image src={mustardSweater} alt="" fill sizes="(min-width: 1024px) 230px, 170px" placeholder="blur" className="object-cover" />
              </div>
            </div>
            <div className="fa-final-copy">
              {/* Sized to the panel, so "when you are" fits on one line; it may still wrap (not nowrap), so a reader's own
                  wider letter spacing (WCAG 1.4.12) moves it to a new line instead of the panel cutting it off. */}
              <h2 id="fa-final-h" className="display s-h1 fa-final-title">
                <span className="block">Ready</span> <span className="fa-final-grad block">when you are</span>
              </h2>
              <div className="mt-8 md:mt-10">
                <Join big />
              </div>
              <ul role="list" className="fa-final-ticks mt-6">
                {["Free to join", "No following needed"].map((t) => (
                  <li key={t}>
                    <Check />
                    {t}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
