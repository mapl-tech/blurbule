import Link from "next/link";
import Image, { getImageProps, type StaticImageData } from "next/image";
import type { ReactNode } from "react";
import { TONE_FACES } from "@/lib/tone-faces";
import { SKIN_DEPTHS, skinHex } from "@/lib/face";
import { DeckPhone } from "@/components/DeckDemo";
import { RevealPortrait } from "@/components/RevealPortrait";
import { HeroCtaWatch } from "@/components/HeroCtaWatch";
import { HomeMotion } from "@/components/HomeMotion";
import { FaqList } from "@/components/FaqList";
import { HOME_FAQ } from "@/lib/faq";
import heroPhoto from "@/assets/hero/artist-at-work.jpg";
import whyBare from "@/assets/sample/why-bare.jpg";
import whyAfter from "@/assets/sample/why-after.jpg";
import {
  ArrowRight,
  Bell,
  Bookmark,
  Camera,
  CardStack,
  Check,
  Drop,
  Phone,
  PlaySquare,
  Sparkle,
  UndoArrow,
} from "@/components/icons";

// The home page: the promise over a full-width photo, why it works with its proof, how it works, the matches deck, the
// range of skin, learning and teaching, questions, and a closing ask, each section opening with a pill label and a
// headline with one gradient phrase. No artist's face appears on it: the photos are sample faces that belong to the site.

const STEPS = [
  {
    title: "Snap a selfie",
    body: "Just the one: bare face, straight on, natural light. Your device reads your face shape, eyes, lips, brows and skin tone. You add your eyelids and undertone, and you get the final say.",
    icon: <Camera />,
    tint: "s-tint-peach",
    tile: "s-icon-peach",
  },
  {
    title: "Meet your Blurbule matches",
    body: "Pros are ranked by how close their skin tone and features are to yours. Nobody can pay to jump the queue.",
    icon: <CardStack />,
    tint: "s-tint-nude",
    tile: "s-icon-nude",
  },
  {
    title: "Steal the look",
    body: "Unlock a video tutorial with every product and shade listed, or book a live session: watch the whole look done on your pro’s own face while you ask anything.",
    icon: <PlaySquare />,
    tint: "s-tint-olive",
    tile: "s-icon-olive",
  },
] as const;

// Real tricks that work on one face and fail on another, each a feature the match compares (lib/face.ts).
const MISMATCHES = [
  [
    "Hooded lids",
    "Transition eyeshadow blended into the natural crease disappears on hooded lids the moment your eyes open. Pros with hooded lids blend it higher, where it stays visible.",
    "s-tint-peach",
  ],
  [
    "Downturned eyes",
    "Eyeliner that follows your lower lash line can make downturned eyes look even more droopy. Pros with downturned eyes angle the wing upward from the outer corner instead.",
    "s-tint-pink",
  ],
  [
    "A long face",
    "Blush blended upward toward the temples can make a long face look even longer. Pros with long faces blend it horizontally across the apples of the cheeks instead.",
    "s-tint-nude",
  ],
] as const;

// Everything the match score weighs (lib/face.ts matchScore), skin tone first because it counts most.
const COMPARED = [
  "Skin tone",
  "Undertone",
  "Eyelids",
  "Eye shape",
  "Eye tilt",
  "Eye spacing",
  "Face shape",
  "Face proportions",
  "Nose",
  "Lips",
  "Brows",
];

// Facts, each true of the product as built: the numbers come from the face scan and the matching.
const DECK_FEATURES = [
  { title: "Best matches first", body: "The deck starts with the artists whose skin tone and features are closest to yours.", icon: <CardStack /> },
  { title: "Swipe right to save", body: "Or tap Save. They’ll be waiting in your Saved list whenever you’re ready.", icon: <Bookmark /> },
  { title: "Swiped too fast?", body: "Undo brings back the last card, and everyone you passed stays in your Passed list.", icon: <UndoArrow /> },
  { title: "Skip to the good part", body: "Video tutorials list every product and shade, and when the artist adds timestamps, you can jump straight to any step.", icon: <PlaySquare /> },
  { title: "Ask a pro, live", body: "Watch a full look done on your artist’s own face, and ask anything as it happens.", icon: <Camera /> },
  { title: "Ping! New match", body: "Turn on notifications and we’ll ping you every time a new artist matches you.", icon: <Bell /> },
] as const;

/** How wide the proof's photo is drawn: the phone is 300px, or 320px from 768px, less its bezel and padding. */
const SHOWCASE_SIZES = "(min-width: 768px) 290px, 270px";

/** A photo from the site's own assets, with the widths the image optimizer makes of it. */
function optimized(src: StaticImageData, alt: string) {
  const { props } = getImageProps({ src, alt, sizes: SHOWCASE_SIZES });
  return { src: props.src, srcSet: props.srcSet, alt };
}

/**
 * The proof beside "Why it works": the first example, worked. One sample face with hooded lids (the site's own photo,
 * never an artist's), bare and in a look made for them, split on one photo you can drag between the two.
 */
function Showcase() {
  return (
    <PhoneFrame>
      <RevealPortrait
        before={optimized(whyBare, "The same photo before any makeup")}
        after={optimized(whyAfter, "A sample photo of a woman with light–medium skin and hooded eyelids, in finished makeup: rose-brown eyeshadow blended above the fold of her lids, winged liner and a pink lip")}
        label="Compare the face before and after makeup"
        intro
        sizes={SHOWCASE_SIZES}
        className="rounded-[26px]"
      />
      {/* Never cut off (WCAG 1.4.12): wider letter spacing wraps the words and the card grows. */}
      <div className="min-h-[76px] px-1.5 pt-3.5 [overflow-wrap:anywhere]">
        <p className="display text-[21px] leading-tight text-cocoa">Soft glam for hooded lids</p>
        <ul role="list" aria-label="Her skin and eyes" className="mt-2.5 flex flex-wrap gap-1.5">
          <li className="s-mini-chip">Light–medium skin</li>
          <li className="s-mini-chip">Hooded eyes</li>
        </ul>
      </div>
    </PhoneFrame>
  );
}

/** A drawn phone: bezel, notch and a status bar, all decoration, round whatever it shows. */
function PhoneFrame({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[300px] md:max-w-[320px]">
      <div className="s-phone">
        <div className="s-phone-screen">
          <span aria-hidden className="s-phone-notch" />
          <div aria-hidden className="flex h-11 items-end justify-between px-7 pb-0.5 text-[13px] font-semibold text-cocoa tabular-nums">
            <span>9:41</span>
            <span className="flex items-center gap-1">
              <span className="h-2.5 w-4 rounded-[3px] border-[1.5px] border-cocoa" />
            </span>
          </div>
          <div className="px-2.5 pt-2.5 pb-3">{children}</div>
        </div>
      </div>
    </div>
  );
}

/**
 * The range of skin, fair to very deep: ten shades, each an AI portrait made to show it (never an artist's face) over a
 * stripe of the shade itself, like a foundation shade card. It shows how skin varies, so it carries no counts or
 * links; the button beneath it finds your own shade.
 */
function ToneStrip({ labelledBy }: { labelledBy: string }) {
  // Laid out by its own width, not the window's: ten across once each shade gets about 96px, which keeps
  // "Light–medium" on one line; two rows of five below that, so the whole range still shows at a glance on a phone.
  return (
    <div className="mt-10 @container md:mt-14">
      <ol role="list" aria-labelledby={labelledBy} data-motion="tones" className="grid grid-cols-5 gap-x-2 gap-y-6 @md:gap-x-4 @md:gap-y-8 @min-[67rem]:grid-cols-10 @min-[67rem]:gap-x-3">
        {SKIN_DEPTHS.map((d) => {
          const face = TONE_FACES[d.depth];
          const hex = skinHex(d.depth);
          return (
            <li key={d.depth} className="flex flex-col">
              <span aria-hidden data-motion="tone-face" className="relative block aspect-[4/5] overflow-hidden rounded-[12px] @md:rounded-[18px]" style={{ background: hex }}>
                {face && (
                  <Image
                    src={face}
                    alt=""
                    fill
                    placeholder="blur"
                    sizes="(min-width: 1240px) 100px, (min-width: 1100px) 9vw, 20vw"
                    className="object-cover"
                  />
                )}
              </span>
              <span aria-hidden data-motion="tone-stripe" className="mt-3 block h-1.5 rounded-full" style={{ background: hex, boxShadow: "inset 0 0 0 1px rgb(0 0 0 / 0.06)" }} />
              {/* Named shades in bold, the steps between them plainly, as in the skin tone picker. */}
              <span className={`mt-2 text-[12px] leading-snug text-balance @md:text-small @min-[67rem]:text-label ${d.named ? "font-semibold text-cocoa" : "text-cocoa-2"}`}>
                {d.name}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Checks({ items }: { items: string[] }) {
  return (
    <ul role="list" className="s-checks">
      {items.map((t) => (
        <li key={t}>
          <Check />
          {t}
        </li>
      ))}
    </ul>
  );
}

export default function Home() {
  return (
    <div className="sorbet-page">

      {/* Hero: the promise beside a makeup artist at work, the photo crisp in a rounded frame like the site's
          cards. From 1024px they share a row, words on the left; below that the photo sits on top. */}
      <section className="s-hero">
        <div className="container-page s-hero-body">
          <div className="s-hero-photo">
            <Image
              src={heroPhoto}
              alt="A makeup artist brushes shimmer onto a woman’s closed eyelid as a palette of peach and bronze shadows rests against her cheek"
              fill
              // The first thing on screen: fetched straight away, ahead of the scripts (Next 16 pairs these two for an
              // image at the top of the page, rather than preload).
              loading="eager"
              fetchPriority="high"
              placeholder="blur"
              sizes="(min-width: 1280px) 500px, (min-width: 1024px) 42vw, calc(100vw - 40px)"
              className="object-cover"
            />
          </div>
          <div className="s-hero-text">
            {/* On phones the label gives its room to the photo, so the main button still ends on the first screen. */}
            <p className="rise s-label s-label-nude max-sm:hidden">
              <Sparkle />
              Matched to your face
            </p>
            {/* Two sentences, each kept whole and balanced on its own lines. */}
            <h1 className="rise display s-h1 text-cocoa [--delay:60ms] sm:mt-6">
              <span className="block text-balance">Find your makeup crush.</span>{" "}
              <span className="grad-words block text-balance">Steal their tricks.</span>
            </h1>
            <p className="rise s-lede mt-6 max-w-[30rem] [--delay:140ms]">
              Snap one selfie. We read your features and match you with{" "}
              <strong className="s-accent">makeup pros who share them</strong>. They teach, you learn. Simple as that.
            </p>
            <div className="rise mt-8 flex flex-col gap-3 [--delay:220ms] sm:flex-row sm:items-center">
              <Link id="hero-cta" href="/start" className="btn btn-primary btn-lg w-full sm:w-auto">
                Find my matches
                <ArrowRight />
              </Link>
              {/* The way in for artists. The hidden words say where it goes; the name still starts with what's shown. */}
              <Link href="/signup?role=expert" className="btn btn-secondary btn-lg w-full sm:w-auto">
                I&rsquo;m a makeup pro<span className="sr-only">: teach on Blurbule</span>
              </Link>
            </div>
            <div className="rise mt-6 [--delay:300ms]">
              <Checks items={["Browse matches for free", "Every shade, fair to very deep", "No sign-up needed"]} />
            </div>
            <HeroCtaWatch target="hero-cta" />
          </div>
        </div>
      </section>

      {/* Why: a tutorial lands differently on a different face. One card, like a definition of the product, with the
          proof beside it: a sample face with hooded lids, bare and in a look made for them. */}
      <section className="s-section overflow-x-clip" aria-labelledby="why-h">
        <div className="container-page">
          <div className="s-card mx-auto grid max-w-[60rem] gap-10 px-5 py-10 md:px-14 md:py-14 lg:max-w-none lg:grid-cols-12 lg:items-center lg:gap-x-12">
            <div className="text-center lg:col-span-7 lg:text-left">
              <p className="s-label s-label-peach">Why it works</p>
              <h2 id="why-h" className="display s-h2 mx-auto mt-5 text-cocoa lg:mx-0">
                Why that viral tutorial <span className="grad-words">flopped on you</span>
              </h2>
              <p className="s-lede mx-auto mt-5 max-w-[36rem] lg:mx-0">The same trick lands differently on a different face. Three examples:</p>
              <dl className="mx-auto mt-8 grid max-w-[40rem] gap-3 text-left md:mt-10 md:gap-4 lg:mx-0 lg:max-w-none lg:gap-3">
                {MISMATCHES.map(([feature, effect, tint]) => (
                  <div key={feature} className={`s-tint ${tint} md:!p-6`}>
                    <dt className="display s-h4 s-tint-ink">{feature}</dt>
                    <dd className="s-body mt-1.5 text-cocoa">{effect}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="lg:col-span-5">
              <Showcase />
            </div>
            <div className="text-center lg:col-span-12">
              <p id="compare-h" className="text-[15px] font-semibold text-balance text-cocoa">
                What we compare between you and each artist
              </p>
              <ul role="list" aria-labelledby="compare-h" className="mx-auto mt-3 flex max-w-[44rem] flex-wrap justify-center gap-2">
                {COMPARED.map((c) => (
                  <li key={c} className="s-chip">
                    {c}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* How it works: a real sequence, so it is numbered, one tint per step. */}
      <section id="how-it-works" className="s-section !pt-0" aria-labelledby="steps-h">
        <div className="container-page">
          <div className="s-head">
            <p className="s-label s-label-pink">How it works</p>
            <h2 id="steps-h" className="display s-h2 mt-5 text-cocoa">
              Get the makeup look you want
              <br className="max-md:hidden" /> <span className="grad-words grad-words-pink">in three easy steps</span>
            </h2>
          </div>
          <ol role="list" className="mx-auto mt-10 grid max-w-[44rem] gap-4 md:mt-14 lg:max-w-none lg:grid-cols-3 lg:gap-6">
            {STEPS.map((s, i) => (
              <li key={s.title} className={`s-tint ${s.tint} flex flex-col`}>
                <div className="flex items-start justify-between gap-4">
                  <span className={`s-icon ${s.tile}`}>{s.icon}</span>
                  <span className="s-numeral" aria-hidden>
                    0{i + 1}
                  </span>
                </div>
                <h3 className="display s-h3 s-tint-ink mt-5">{s.title}</h3>
                <p className="s-body mt-2 text-cocoa">{s.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* The deck: the matches page on a phone, beside what it does. On phones the heading comes first, then the
          phone, then the rest. */}
      <section className="s-section s-white overflow-x-clip" aria-labelledby="deck-h">
        <div className="container-page grid gap-x-16 gap-y-10 [grid-template-areas:'head'_'phone'_'rest'] lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:[grid-template-areas:'phone_head'_'phone_rest']">
          <div className="[grid-area:head] lg:self-end">
            <p className="s-label s-label-cocoa">
              <Phone />
              On your phone or computer
            </p>
            <h2 id="deck-h" className="display s-h2 mt-5 text-cocoa">
              Swipe right on <span className="grad-words grad-words-pink">your makeup crush</span>
            </h2>
            <p className="s-lede mt-5 max-w-[36rem]">
              Your matches come as a deck of cards, closest first. Swipe right to save, left to pass, and change your mind
              whenever you like.
            </p>
          </div>
          <div className="mx-auto w-full max-w-[300px] [grid-area:phone] lg:max-w-[360px] lg:self-center">
            <DeckPhone />
          </div>
          <div className="[grid-area:rest]">
            <ul role="list" className="grid gap-3 sm:grid-cols-2 sm:gap-4">
              {DECK_FEATURES.map((f) => (
                <li key={f.title} className="s-card flex gap-4 !p-5 sm:block">
                  <span className="s-icon s-icon-sm s-icon-soft">{f.icon}</span>
                  <div className="sm:mt-3.5">
                    <h3 className="display s-h4 text-cocoa">{f.title}</h3>
                    <p className="s-body mt-1">{f.body}</p>
                  </div>
                </li>
              ))}
            </ul>
            <Link href="/start" className="btn btn-primary btn-lg mt-10 w-full sm:w-auto md:mt-12">
              Find my matches
              <ArrowRight />
            </Link>
          </div>
        </div>
      </section>

      {/* The range of skin, fair to very deep, in one card. */}
      <section className="s-section overflow-x-clip" aria-labelledby="tones-h">
        <div className="container-page">
          <div className="s-tones px-4 py-10 md:px-12 md:py-14">
            <div className="s-head">
              <p className="s-label s-label-nude">
                <Drop />
                Every shade
              </p>
              <h2 id="tones-h" className="display s-h2 mt-5 text-cocoa">
                Skin tones, <span className="grad-words grad-words-skin">fair to very deep</span>
              </h2>
              <p className="s-lede mt-5 max-w-[38rem]">
                Ten shades plus your undertone: warm, cool, neutral or olive. Not sure of your shade? One photo will tell
                you.
              </p>
            </div>
            <ToneStrip labelledBy="tones-h" />
            <div className="mt-10 flex justify-center md:mt-12">
              <Link href="/skin-tone" className="btn btn-secondary w-full sm:w-auto">
                Find my shade
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Learning and teaching, side by side; the artists' card wears the gradient. No prices or fees: those are
          itemised at checkout. */}
      <section className="s-section overflow-x-clip" aria-labelledby="both-h">
        <div className="container-page">
          <div className="s-head">
            <p className="s-label s-label-peach">Learners and artists</p>
            <h2 id="both-h" className="display s-h2 mt-5 text-cocoa">
              Learn on your own time.
              <br className="max-sm:hidden" /> <span className="grad-words">Teach on yours.</span>
            </h2>
          </div>
          <div className="mt-10 grid gap-5 md:mt-14 lg:grid-cols-2 lg:gap-6">
            <div className="s-card flex flex-col md:!p-10">
              <p className="s-label s-label-peach self-start">For learners</p>
              <h3 className="display s-h3 mt-5 text-cocoa">Learn at your pace. Keep every lesson.</h3>
              <ul role="list" className="mt-5 flex flex-col gap-3 text-[17px] leading-relaxed text-cocoa">
                {[
                  "Get the looks everyone wants, plus the hidden gems.",
                  "No more guessing: each look lists every product and shade you need.",
                  "Rewatch every tutorial you unlock, as often as you like.",
                  "Live sessions are recorded, so the replay lives in your library.",
                ].map((t) => (
                  <li key={t} className="flex gap-3">
                    <Check className="mt-1.5 size-4 text-olive-ink" />
                    {t}
                  </li>
                ))}
              </ul>
              <div className="mt-auto pt-8">
                <Link href="/start" className="btn btn-primary w-full sm:w-auto">
                  Find my matches
                  <ArrowRight />
                </Link>
              </div>
            </div>
            <div id="teach" className="s-grad-card flex flex-col">
              <p className="s-label s-label-glass self-start">For makeup artists</p>
              <h3 className="display s-h3 mt-5 text-white">No more gatekeeping. Get paid for your looks.</h3>
              <ul role="list" className="mt-5 flex flex-col gap-3 text-[17px] leading-relaxed text-white">
                {[
                  "Set the price your work is worth, and earn every time someone unlocks your look.",
                  "Teach with tutorials, live sessions, or both.",
                  "When a learner who bought your tutorial confirms it had everything, it earns the Verified badge and comes first on your page.",
                ].map((t) => (
                  <li key={t} className="flex gap-3">
                    <Check className="mt-1.5 size-4" />
                    {t}
                  </li>
                ))}
              </ul>
              <div className="mt-auto pt-8">
                <Link href="/signup?role=expert" className="btn btn-light w-full sm:w-auto">
                  Start teaching
                  <ArrowRight />
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Questions people ask before they start, answered plainly, costs and cancelling included. */}
      <section className="s-section s-white" aria-labelledby="faq-h">
        <div className="container-page">
          <div className="s-head">
            <p className="s-label s-label-nude">Questions</p>
            <h2 id="faq-h" className="display s-h2 mt-5 text-cocoa">
              Asking for <span className="grad-words">a friend?</span>
            </h2>
          </div>
          <div className="mx-auto mt-10 max-w-[48rem] md:mt-14">
            <FaqList items={HOME_FAQ} />
            <p className="mt-10 text-center md:mt-12">
              <Link href="/faq" className="btn btn-secondary">
                See all questions
              </Link>
            </p>
          </div>
        </div>
      </section>

      <HomeMotion />

      {/* The closing ask, after everything above has made the case. */}
      <section className="s-section" aria-labelledby="close-h">
        <div className="container-page">
          <div className="s-panel">
            <p className="s-label s-label-glass">Free to browse</p>
            <h2 id="close-h" className="display s-h2 mx-auto mt-5 text-white">
              Your makeup crush is
              <br className="max-md:hidden" /> <span className="s-panel-accent">one selfie away</span>
            </h2>
            <p className="mx-auto mt-5 max-w-[32rem] text-[18px] leading-relaxed text-white">
              Go bare, snap once, and meet the pros whose features are closest to yours.
            </p>
            <Link href="/start" className="btn btn-light btn-lg mt-8 w-full sm:w-auto">
              Find my matches
              <ArrowRight />
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
