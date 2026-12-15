import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, Camera, Check, CheckCircle, Coins, Drop, Face, Lock, Shield, Sparkle, Swatches } from "@/components/icons";

export const metadata: Metadata = {
  title: "About Blurbule",
  description:
    "Why Blurbule matches you with makeup artists who share your skin tone, undertone and features, how tutorials earn the Verified badge, and what you can count on when you learn or teach here.",
};

/** What changes when the artist shares your features: the story's promises, one card each. */
const WHAT_CHANGES: { title: string; body: string; icon: ReactNode; tint: string; tile: string }[] = [
  {
    title: "Matched to your face",
    body: "Snap a bare-face selfie. Your device reads your skin tone and most of your features, you add your eyelids and undertone, and the artists closest to you come first.",
    icon: <Face className="size-6" />,
    tint: "s-tint-peach",
    tile: "s-icon-peach",
  },
  {
    title: "No more getting ghosted",
    body: "Asked “what eyeshadow palette was that?” and heard nothing back? We’ve all been there. Every look here lists every product and shade the artist used.",
    icon: <Swatches className="size-6" />,
    tint: "s-tint-pink",
    tile: "s-icon-pink",
  },
  {
    title: "Fewer wasted products",
    body: "Skip the rounds of trial and error, and the products you use once and throw away. Learn what works on features like yours.",
    icon: <Coins className="size-6" />,
    tint: "s-tint-nude",
    tile: "s-icon-nude",
  },
  {
    title: "One-on-one, when you want it",
    body: "Book a live session and watch the look done on an artist’s own face, asking anything you like along the way.",
    icon: <Camera className="size-6" />,
    tint: "s-tint-olive",
    tile: "s-icon-olive",
  },
];

/** How trust works: earned by complete videos, never bought. Each line must stay true of the site. */
const TRUST: { title: string; body: string; icon: ReactNode }[] = [
  {
    title: "Checked by the people who bought it",
    body: "After buying a tutorial, learners tick a checklist: it plays all the way through, shows the complete look from bare skin to finished, and lists every product with its shade. A tutorial earns the Verified badge once a learner ticks every item, with no problem reported.",
    icon: <CheckCircle className="size-5" />,
  },
  {
    title: "Verified tutorials come first",
    body: "Tutorials that learners have confirmed are complete come first on an artist’s page.",
    icon: <Sparkle className="size-5" />,
  },
  {
    title: "Nobody can pay to jump the queue",
    body: "Artists can’t buy a badge or a better spot. Your matches are ordered by how close each artist’s features are to yours, so we never push someone who isn’t right for you.",
    icon: <Shield className="size-5" />,
  },
];

const PROMISES: { title: string; body: string; icon: ReactNode }[] = [
  {
    title: "Your face data is yours",
    body: "It’s measured on your own device, never sold, and you can delete it whenever you like.",
    icon: <Lock className="size-5" />,
  },
  {
    title: "The full price before you pay",
    body: "The price you see is the price you pay, nothing renews, and seeing your matches is free.",
    icon: <Coins className="size-5" />,
  },
  {
    title: "Every shade, fair to very deep",
    body: "Ten shades and four undertones, and you can choose two shades if your skin sits between them.",
    icon: <Drop className="size-5" />,
  },
  {
    title: "Artists name their price",
    body: "Each artist decides what their work is worth, and earns every time someone unlocks one of their looks.",
    icon: <Coins className="size-5" />,
  },
];

/** What Blurbule is for and why, from what the site does. No founder story, team, history or numbers. */
export default function AboutPage() {
  return (
    <div className="sorbet-page">
      <section className="s-section !pb-0" aria-labelledby="about-title">
        <div className="container-page">
          <div className="s-head">
            <p className="s-label s-label-nude">About Blurbule</p>
            <h1 id="about-title" className="display s-h2 mt-5 text-cocoa md:text-[3.5rem]">
              Makeup lessons from pros <span className="grad-words">who share your features</span>
            </h1>
            <p className="s-lede mt-5 max-w-[36rem]">
              Their skin tone, undertone and features are close to your own, so what they teach is more likely to work when you try it.
            </p>
          </div>
        </div>
      </section>

      {/* The story: why a look flops, and what we built to fix it, beside its headline. */}
      <section className="s-section" aria-labelledby="why-h">
        <div className="container-page">
          <div className="s-card mx-auto grid max-w-[64rem] gap-6 px-5 py-10 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:gap-12 md:px-12 md:py-14">
            <div>
              <p className="s-label s-label-peach">Why we exist</p>
              <h2 id="why-h" className="display s-h3 mt-5 text-cocoa md:text-[2rem] md:leading-[1.15]">
                Followed a tutorial to the letter and <span className="grad-words">the look still flopped?</span>
              </h2>
            </div>
            <div className="s-body flex flex-col gap-4 text-[17px] md:pt-12">
              <p>
                You blended where they blended and lined where they lined. It still looked nothing like theirs, and you
                couldn&rsquo;t work out why.
              </p>
              <p>
                Here&rsquo;s the thing: it probably wasn&rsquo;t the look, and it definitely wasn&rsquo;t you. It was a good
                look. It just wasn&rsquo;t made for your features. Crease shadow disappears on hooded lids. Liner that hugs
                the lower lashes can make downturned eyes droop even more. Blush swept up to the temples can make a long face
                look longer.
              </p>
              <p className="font-medium text-cocoa">
                Blurbule was made to fix exactly that. We match you with makeup artists who share your skin tone and
                features, so the look you end up with is much closer to the look you set out to get.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="s-section !pt-0" aria-labelledby="do-h">
        <div className="container-page">
          <div className="s-head">
            <p className="s-label s-label-pink">What changes</p>
            <h2 id="do-h" className="display s-h2 mt-5 text-cocoa">
              Less guesswork, <span className="grad-words grad-words-pink">more looks you love</span>
            </h2>
          </div>
          <ul role="list" className="mt-10 grid gap-4 md:mt-14 md:grid-cols-2 md:gap-6">
            {WHAT_CHANGES.map((d) => (
              <li key={d.title} className={`s-tint ${d.tint}`}>
                <span className={`s-icon ${d.tile}`} aria-hidden>
                  {d.icon}
                </span>
                <h3 className="display s-h4 s-tint-ink mt-5">{d.title}</h3>
                <p className="s-body mt-2 text-cocoa">{d.body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Trust: verification is about complete videos, and nobody can buy it or a better place. */}
      <section className="s-section !pt-0" aria-labelledby="trust-h">
        <div className="container-page">
          <div className="s-card mx-auto max-w-[64rem] px-5 py-10 md:px-12 md:py-14">
            <div className="s-head">
              <p className="s-label s-label-olive">Verified tutorials</p>
              <h2 id="trust-h" className="display s-h2 mt-5 text-cocoa">
                Trust you can&rsquo;t buy, <span className="grad-words">only earn</span>
              </h2>
            </div>
            <ul role="list" className="mt-10 grid gap-6 md:mt-12 md:grid-cols-3 md:gap-8">
              {TRUST.map((t) => (
                <li key={t.title}>
                  <span className="s-icon s-icon-round s-icon-olive !size-11" aria-hidden>
                    {t.icon}
                  </span>
                  <h3 className="display s-h4 mt-4 text-cocoa">{t.title}</h3>
                  <p className="s-body mt-2 text-cocoa">{t.body}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="s-section s-white" aria-labelledby="promise-h">
        <div className="container-page">
          <div className="s-head">
            <p className="s-label s-label-olive">What you can count on</p>
            <h2 id="promise-h" className="display s-h2 mt-5 text-cocoa">
              Four things <span className="grad-words">we always do</span>
            </h2>
          </div>
          <ul role="list" className="mx-auto mt-10 grid max-w-[60rem] gap-3 md:mt-12 md:grid-cols-2 md:gap-4">
            {PROMISES.map((p) => (
              <li key={p.title} className="s-row !items-start !py-4">
                <span className="s-icon s-icon-round s-icon-peach !size-11" aria-hidden>
                  {p.icon}
                </span>
                <span>
                  <span className="display block text-[17px] leading-snug text-cocoa">{p.title}</span>
                  <span className="mt-1 block text-[15px] leading-relaxed text-cocoa-2">{p.body}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-8 text-center text-[15px] text-cocoa-2">
            The details are in our{" "}
            <Link href="/privacy" className="font-semibold text-tangerine-ink underline decoration-tangerine-ink/40 underline-offset-4 hover:decoration-tangerine-ink">
              Privacy Policy
            </Link>
            ,{" "}
            <Link href="/terms" className="font-semibold text-tangerine-ink underline decoration-tangerine-ink/40 underline-offset-4 hover:decoration-tangerine-ink">
              Terms
            </Link>{" "}
            and{" "}
            <Link href="/faq" className="font-semibold text-tangerine-ink underline decoration-tangerine-ink/40 underline-offset-4 hover:decoration-tangerine-ink">
              answers to common questions
            </Link>
            .
          </p>
        </div>
      </section>

      <section className="s-section" aria-labelledby="about-close-h">
        <div className="container-page">
          <div className="s-panel">
            <h2 id="about-close-h" className="display s-h2 mx-auto text-white">
              Ready to meet your makeup crush?
            </h2>
            <p className="mx-auto mt-5 max-w-[32rem] text-[18px] leading-relaxed text-white">
              Snap one bare-face selfie and see your closest matches straight away, no sign-up needed.
            </p>
            <Link href="/start" className="btn btn-light btn-lg mt-8 w-full sm:w-auto">
              Find my matches
              <ArrowRight />
            </Link>
            <ul role="list" className="s-checks mt-6">
              {["Browse matches for free", "No sign-up needed"].map((t) => (
                <li key={t}>
                  <Check />
                  {t}
                </li>
              ))}
            </ul>
            <p className="mt-8 text-[16px] text-white">
              Makeup pro?{" "}
              <Link href="/signup?role=expert" className="inline-flex min-h-11 items-center font-semibold underline decoration-white/60 underline-offset-4 hover:decoration-white">
                Start teaching
              </Link>
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
