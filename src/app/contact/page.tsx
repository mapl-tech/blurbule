import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth";
import { FAQ_GROUPS, faqAnchor, type FaqItem } from "@/lib/faq";
import { ContactForm, ContactFormGhost } from "@/components/ContactForm";
import { ArrowRight, Envelope, Heart, Lock, Phone } from "@/components/icons";

export const metadata: Metadata = {
  title: "Contact us",
  description: "A question, a bug or an idea for the Blurbule team? Send us a message and we’ll reply by email.",
  alternates: { canonical: "/contact" },
};

/**
 * Answers people may be after before they write, straight from the FAQ (its own words and addresses, so they can't drift
 * apart): deleting face data, a refund, moving a session, when a session is charged, being paid.
 */
const QUICK: FaqItem[] = ["delete", "tutorial-refund", "cancel", "charged", "payouts"].map((id) => {
  const item = FAQ_GROUPS.flatMap((g) => g.items).find((i) => i.id === id);
  if (!item) throw new Error(`The FAQ has no question "${id}" for the contact page.`);
  return item;
});

/**
 * Each line is already said on the site, in the form's own hints: we read every message (an idea or feedback), what
 * makes a bug report useful (a bug; the user, 2026-12-31, asked for something other than "We add your browser and
 * device for you", which the Privacy Policy's Messages line still says), never send a password (logging in). That we
 * reply by email is said by the button.
 */
const GOOD_TO_KNOW = [
  { icon: <Heart className="size-[18px]" />, text: "We read every message." },
  { icon: <Phone className="size-[18px]" />, text: "Spotted a bug? Tell us what you did and what happened." },
  { icon: <Lock className="size-[18px]" />, text: "Never send us your password." },
];

/** The form, with what we know of someone logged in: their name, their email and the side they're on. */
async function ContactFormLoader() {
  const user = await getCurrentUser();
  return <ContactForm name={user?.display_name ?? ""} email={user?.email ?? ""} topic={user?.teaches && !user.learns ? "artist" : "learner"} />;
}

/**
 * Contact us: the Sorbet head the FAQ has, then the message form in a white card beside a gradient card of quick answers
 * from the FAQ and what to expect (the user, 2026-12-20: "make the contact page look more award winning"). On a phone the
 * form comes first and the quick answers after it; the head's lede already points to the FAQ.
 */
export default function ContactPage() {
  return (
    <div className="sorbet-page">
      <section className="s-section !pb-0" aria-labelledby="contact-title">
        <div className="container-page">
          <div className="s-head">
            <p className="s-label s-label-peach">
              <Envelope className="size-[15px]" />
              Contact us
            </p>
            <h1 id="contact-title" className="display s-h2 mt-5 text-cocoa md:text-[3.5rem]">
              Ask us <span className="grad-words">anything</span>
            </h1>
            <p className="s-lede mt-5 max-w-[36rem] text-balance">
              A question, a bug or an idea for us: pick what it&rsquo;s about and we&rsquo;ll reply by email. Looking for a quick answer?{" "}
              <Link href="/faq" className="py-1 font-semibold text-tangerine-ink underline decoration-tangerine-ink/40 underline-offset-4 hover:decoration-tangerine-ink">
                Try our questions and answers
              </Link>
              .
            </p>
          </div>
        </div>
      </section>

      <section className="s-section">
        <div className="container-page">
          <div className="mx-auto grid max-w-[68rem] gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22.5rem)] lg:gap-8">
            <div data-contact-card className="s-card md:!p-10">
              <Suspense fallback={<ContactFormGhost />}>
                <ContactFormLoader />
              </Suspense>
            </div>

            {/* The card sizes its own layout (a container query): one column beside the form or on a phone, and on a
                tablet, where it spans the page, the quick answers and what's good to know side by side. */}
            <aside data-contact-aside aria-labelledby="quick-h" className="s-grad-card @container relative flex flex-col overflow-hidden md:!p-10">
              {/* A large envelope in the corner, the page's one flourish: drawn, never read out. */}
              <Envelope className="pointer-events-none absolute -top-10 -right-12 size-40 rotate-[14deg] text-white/[0.13]" />
              <div className="relative flex flex-1 flex-col @xl:grid @xl:grid-cols-2 @xl:items-start @xl:gap-10">
                <div className="flex flex-col">
                  <h2 id="quick-h" className="display s-h3 text-white">
                    Quick answers
                  </h2>
                  <ul role="list" className="mt-5 flex flex-col gap-3">
                    {QUICK.map((q) => (
                      <li key={q.id}>
                        <Link
                          href={`/faq#${faqAnchor(q)}`}
                          className="group flex min-h-12 items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3 text-base leading-snug font-semibold text-cocoa transition-colors hover:bg-tint-soft"
                        >
                          <span>{q.q}</span>
                          <ArrowRight className="size-5 text-tangerine-ink transition-transform group-hover:translate-x-1 group-focus-visible:translate-x-1" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <Link
                    href="/faq"
                    className="mt-3 inline-flex min-h-11 items-center self-start text-base font-semibold text-white underline decoration-white/60 underline-offset-4 hover:decoration-white"
                  >
                    See every answer
                  </Link>
                </div>
                {/* Beside the form the two cards end together: what's good to know sits at the card's foot. */}
                <div className="mt-auto pt-7 @xl:mt-0 @xl:pt-[3.75rem]">
                  <h2 className="display s-h4 text-white">Good to know</h2>
                  <ul role="list" className="mt-4 flex flex-col gap-3">
                    {GOOD_TO_KNOW.map((g) => (
                      <li key={g.text} className="flex items-start gap-3 text-base leading-relaxed text-white">
                        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white/[0.16]" aria-hidden>
                          {g.icon}
                        </span>
                        <span className="pt-[3px]">{g.text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </aside>
          </div>
        </div>
      </section>
    </div>
  );
}
