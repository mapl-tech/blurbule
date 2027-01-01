import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { TONE_FACES } from "@/lib/tone-faces";
import { SKIN_DEPTHS, skinHex } from "@/lib/face";
import { DeckPhone } from "@/components/DeckDemo";
import { ShuffleCards } from "@/components/ShuffleCards";
import { HeroCtaWatch } from "@/components/HeroCtaWatch";
import { HomeMotion } from "@/components/HomeMotion";
import { SITE_URL } from "@/lib/site-url";
import { organizationLd } from "@/lib/site-nav";
// The hero photo (2026-12-21): seen over a learner's shoulder at her makeup desk, she follows a makeup artist on her
// laptop, one hand on the keys and a powder brush in the other, while the artist on the screen smiles and holds up a
// blush palette. The user picked it over the vanity photo ("use version 1 on the home page instead of option 2") and
// asked for the artist lower on the screen ("she sits too high"): the screen's picture was moved down a tenth of its
// height, keeping her face and hands as they were, with the top of her hair and the wall above filled in. Two small
// spots were retouched so it holds up close: faint marks on the round mirror and a made-up word on the lash case. The
// photo before it, an artist filming a tutorial at her vanity (tutorial-at-the-vanity.jpg), is kept, as are
// learning-at-home.jpg, artist-getting-ready.jpg, recording-tutorial.jpg and artist-at-work.jpg.
// The blush round (2026-12-30, the user picked option 2): the artist on the screen brushes blush onto her cheek.
import heroPhoto from "@/assets/hero/following-along-sage-shirt.jpg";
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

// The home page: the promise over a full-width photo, why it works with its proof, how it works, the looks people saved
// and never tried, the matches deck, the range of skin, learning and teaching, questions, and a closing ask, each section opening with a pill label and a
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
    body: "Unlock a video tutorial with every product and shade listed, or book a live session, just you and your pro on a video call: watch the whole look done on their face while you ask anything.",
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
  { title: "Ask a pro, live", body: "One-to-one on a video call: watch a look done on your artist’s face, from bare to finished, and ask anything as it happens.", icon: <Camera /> },
  { title: "Ping! New match", body: "Turn on notifications and we’ll ping you every time a new artist matches you.", icon: <Bell /> },
] as const;

/** How wide one photo card is drawn: about three quarters of the stack, which is 25rem at most. */
const SHOWCASE_SIZES = "(min-width: 520px) 304px, 62vw";

/**
 * The proof beside "Why it works": the first example, worked. One sample face with hooded lids (the site's own photo,
 * never an artist's), bare and in a look made for them, on two photo cards stacked so they overlap heavily; a tap
 * shuffles them (ShuffleCards). Remade on 2026-12-21 (the user: "recreate a pretty asian-american lady without makeup",
 * then picked her bare photo and a full glam for hooded lids, "make sure the hair is same as bare faced. only the
 * makeup changes"): the made-up photo is lined up on the bare one and only its face is used, pasted onto the bare
 * photo through a soft mask, so her hair, ears, neck, top and the wall are the bare photo's own pixels. Both photos are
 * framed the same, facing forward with her nose on the centre line, because the Learn/Teach circle below splits the
 * two down the middle. Then the user: "make the skin tone light not medium", saw Light–medium, Light and Fair–light
 * side by side, and chose "light-medium and soften the makeup a bit": her skin (face, ears, neck) was lightened to the
 * Light–medium shade in both photos, leaving hair, brows, lashes, liner, eyes and lips, and her chip says so; the
 * makeup was then eased 25% of the way back toward her bare skin, evenly over the whole face. Then "give the lip a
 * better pop of color and lets call this 'soft glam'": her lips were given the dusty rose of a lipstick photo the user sent
 * ("use this color"; its colour only), then redone "put on properly with a liner, it should not look cartoony or drawn
 * on": the lip shape is found from the photo itself (lips are pinker than the skin around them), so the colour follows
 * her own lip line, with the lips' texture and shine kept; then "it should properly outline the lip": a liner a shade deeper traces the
 * whole lip line, crisp at the edge, the skin just outside tidied, and the corners tapered. Then the user saw other
 * colours and picked a peachy nude with no outline ("i like peachy nude but i dont like the lip outline"): the colour
 * sits on her own lip line with a soft natural edge.
 * The card's title went Soft glam, then Full glam ("change soft glam to full glam"), then Soft glam for good ("change full
 * glam to soft glam").
 */
function Showcase() {
  return (
    <ShuffleCards
      intro
      sizes={SHOWCASE_SIZES}
      className="mx-auto w-full max-w-[25rem]"
      before={{ label: "Before", src: whyBare, alt: "A sample photo of a woman with light–medium skin and hooded eyelids, before any makeup" }}
      after={{
        label: "After",
        src: whyAfter,
        alt: "The same photo in soft glam makeup: filled, softly lifted brows, warm bronze shadow blended above the fold with a lifted black wing and wispy lashes, soft contour under the cheekbones, a peach-rose blush and peachy nude lips",
      }}
      caption={
        <>
          <span className="display block text-[21px] leading-tight text-cocoa">Soft glam for hooded lids</span>
          <ul role="list" aria-label="Her skin and eyes" className="mt-2.5 flex flex-wrap justify-center gap-1.5">
            <li className="s-mini-chip">Light–medium skin</li>
            <li className="s-mini-chip">Hooded eyes</li>
          </ul>
        </>
      }
    />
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

/** The home page's one address, whatever is added to it (search engines, and assistants that cite pages). */
export const metadata: Metadata = { alternates: { canonical: "/" } };

/**
 * For search engines: the site (its name, as Google shows it in results) and who Blurbule is, with its own social
 * accounts.
 */
const ORGANIZATION = JSON.stringify({
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebSite", "@id": `${SITE_URL}/#website`, name: "Blurbule", url: `${SITE_URL}/`, publisher: { "@id": `${SITE_URL}/#organization` } },
    organizationLd(SITE_URL),
  ],
}).replace(/</g, "\\u003c");

export default function Home() {
  return (
    <div className="sorbet-page">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ORGANIZATION }} />

      {/* The sections in the user's order (2026-12-20): hero, How it works, Swipe right, Why it works, Skin tones,
          Learn and teach, and nothing after it: "Asking for a friend?" left for the FAQ page (its six answers were
          always the FAQ's own), the Pinterest card went ("there is already a CTA"), then the closing banner too (the
          user: "Remove this CTA on the home page"). Neighbours on the same cream share one gap (!pt-0); the white
          Swipe right band keeps its space on both sides. */}
      {/* Hero: the promise beside a learner following an artist on her laptop, the photo crisp in a rounded frame
          like the site's cards. From 1024px they share a row, words on the left; below that the photo sits on top. */}
      <section className="s-hero">
        <div className="container-page s-hero-body">
          <div className="s-hero-photo">
            <Image
              src={heroPhoto}
              alt="A learner at her desk follows a makeup artist on her laptop, brush in hand, as the artist sweeps blush onto her cheek and explains"
              fill
              // The first thing on screen: fetched straight away, ahead of the scripts (Next 16 pairs these two for an
              // image at the top of the page, rather than preload).
              loading="eager"
              fetchPriority="high"
              placeholder="blur"
              // From 1024px the frame is tall and the photo a little wider for its height (about 13:14), so it's drawn
              // at the frame's height, 664px, and about 620px wide. Below, it fills the frame's width: the page keeps 32px each side
              // from 768px, 20px under.
              sizes="(min-width: 1024px) 620px, (min-width: 768px) calc(100vw - 64px), calc(100vw - 40px)"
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
              {/* The way in for artists: their own page first, with the sign-up on it (the user, 2026-12-20: “Clicking start your teaching takes you to sign up page for artist, it needs to link to a landing page for artists”). The hidden words
                  say where it goes; the name still starts with what's shown. */}
              <Link href="/for-artists" className="btn btn-secondary btn-lg w-full sm:w-auto">
                I&rsquo;m a makeup pro<span className="sr-only">: teach on Blurbule</span>
              </Link>
            </div>
            <div className="rise mt-6 [--delay:300ms]">
              <Checks items={["Browse matches for free", "Every shade, fair to very deep", "No sign-up needed"]} />
            </div>
            {/* The user, 2026-12-31: "add a coming soon to app store and google app on the home page hero", then "i want
                it designed better to look like the badge", then a picture of the two store badges: "this is the font and size
                i was referring to". So: the stores' badge type and proportions (black, grey hairline, a small lead line over a
                large name, the system font), but our own: a phone instead of their logos, since their badges and logos are
                only for apps people can already get, and they may not be changed. Not links, so they never compete with the
                buttons. Then a picture: "COMING SOON TO THE" in capitals over "App Store": "make this"; then a badge with a
                "COMING SOON" ribbon across its corner: "yes show me the ribbon version". Swap in the official
                badges, as links, once each app is out. */}
            {/* Then (the user, 2026-12-31): "make it one banner that says app store and google play and center it on
                mobile": one badge naming both, centred while the hero is one column. */}
            <p className="rise mt-5 flex justify-center lg:justify-start [--delay:360ms]">
              <span className="s-store s-store-both">
                {/* Read aloud as the plain truth; the badge and its ribbon are only what the eye sees. */}
                <span className="sr-only">Coming soon to the App Store and Google Play</span>
                <Phone className="size-[24px] min-[470px]:size-[28px] lg:max-xl:size-[24px]" />
                <span aria-hidden>
                  <small className="s-store-caps">Available on</small>
                  <span className="s-store-name">App Store &amp; Google Play</span>
                </span>
                <span aria-hidden className="s-store-ribbon">
                  Coming soon
                </span>
              </span>
            </p>
            <HeroCtaWatch target="hero-cta" />
          </div>
        </div>
      </section>

      {/* How it works: a real sequence, so it is numbered, one tint per step. */}
      <section id="how-it-works" className="s-section" aria-labelledby="steps-h">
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

      {/* The range of skin, fair to very deep, in one card. */}
      <section className="s-section overflow-x-clip !pt-0" aria-labelledby="tones-h">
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

      {/* Learning and teaching (the user, 2026-12-20: "Make this CTA on the home page look more award winning"): one panel in
          two halves, white for learners and the gradient for artists, joined by one face, bare on the learners' side and in
          a finished look on the artists', the look this page showed in "Why it works". Pointing at a half shows more of its
          side of the face. No prices or fees: those are itemised at checkout. The user, 2026-12-20: "Use a different picture
          that was not used on the home page"; no realistic before/after pair that isn't already on the page exists yet, so
          this one stays until one is made or chosen. */}
      <section className="s-section overflow-x-clip !pt-0" aria-labelledby="both-h">
        <div className="container-page">
          <div className="s-head">
            <p className="s-label s-label-peach">Learners and artists</p>
            <h2 id="both-h" className="display s-h2 mt-5 text-cocoa">
              Learn on your own time.
              <br className="max-sm:hidden" /> <span className="grad-words">Teach on yours.</span>
            </h2>
          </div>
          <div className="lt">
            <div className="lt-half lt-learn">
              <p className="s-label s-label-peach lt-label">For learners</p>
              <h3 className="display lt-title">Learn at your pace. Keep every lesson.</h3>
              <ul role="list" className="lt-ticks">
                {[
                  "Get the looks everyone wants, plus the hidden gems.",
                  "No more guessing: each look lists every product and shade you need.",
                  // Ad-free (the user, 2026-12-21: "where appropriate add or say that learners can watch tutorials and
                  // live sessions uninterrupted, ad-free"). "ad-free" stays on one line: split at its hyphen, it read
                  // "ad-" at the end of a line on computers.
                  <>
                    Watch every tutorial you unlock uninterrupted and <span className="whitespace-nowrap">ad-free</span>, as often as you like.
                  </>,
                  <>
                    Live sessions are <span className="whitespace-nowrap">ad-free</span> too. They’re recorded, and the replay stays in your library to watch
                    again.
                  </>,
                ].map((t, i) => (
                  <li key={i}>
                    <span className="lt-tick" aria-hidden>
                      <Check />
                    </span>
                    {/* One box for the words: the row is a flex row, and a sentence with a span in it would split. */}
                    <span>{t}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-auto pt-8">
                <Link href="/start" className="btn btn-primary lt-btn">
                  Find my matches
                  <span className="lt-btn-icon" aria-hidden>
                    <ArrowRight />
                  </span>
                </Link>
              </div>
            </div>
            {/* The face that joins the halves: a picture only, the words beside it say what each side is. */}
            <div className="lt-face" aria-hidden>
              <Image src={whyBare} alt="" fill sizes="(min-width: 1280px) 260px, (min-width: 1024px) 220px, 200px" placeholder="blur" className="object-cover" />
              <div className="lt-face-done">
                <Image src={whyAfter} alt="" fill sizes="(min-width: 1280px) 260px, (min-width: 1024px) 220px, 200px" placeholder="blur" className="object-cover" />
              </div>
              <span className="lt-face-line" />
            </div>
            <div id="teach" className="lt-half lt-teach">
              <p className="s-label s-label-glass lt-label">For makeup artists</p>
              <h3 className="display lt-title">No more gatekeeping. Get paid for your looks.</h3>
              <ul role="list" className="lt-ticks">
                {[
                  "Set the price your work is worth, and earn every time someone unlocks your look.",
                  // The user, 2026-12-18: "teach from the comfort of your home" / "make money straight from your couch", then "shouldnt be exact and redundant, use common sense and creativty": each place says it its own way.
                  "Teach from the comfort of your home, with tutorials, live sessions or both.",
                  "Gain credibility with a Verified badge on your tutorials.",
                ].map((t) => (
                  <li key={t}>
                    <span className="lt-tick" aria-hidden>
                      <Check />
                    </span>
                    {t}
                  </li>
                ))}
              </ul>
              <div className="mt-auto pt-8">
                {/* To the artists' own page, which has the sign-up on it. */}
                <Link href="/for-artists" className="btn btn-light lt-btn">
                  Start teaching
                  <span className="lt-btn-icon" aria-hidden>
                    <ArrowRight />
                  </span>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      <HomeMotion />
    </div>
  );
}
