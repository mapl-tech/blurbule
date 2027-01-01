import type { Metadata } from "next";
import Link from "next/link";
import { FaqList } from "@/components/FaqList";
import { FaqHashOpen } from "@/components/FaqHashOpen";
import { FAQ_GROUPS } from "@/lib/faq";
import { CtaPanel, FindMatchesAction, MatchesPicture } from "@/components/CtaPanel";

export const metadata: Metadata = {
  title: "Questions and answers",
  description:
    "How Blurbule matches you with makeup artists, what happens to your face photo, and how tutorials, live sessions, prices and payouts work.",
  alternates: { canonical: "/faq" },
};

// The answers as search engines read them: plain text, every question on the page.
const STRUCTURED = JSON.stringify({
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQ_GROUPS.flatMap((g) => g.items).map((i) => ({
    "@type": "Question",
    name: i.q,
    acceptedAnswer: { "@type": "Answer", text: i.a },
  })),
}).replace(/</g, "\\u003c");

/**
 * Every question, grouped by topic. Topic pills at the top slide to each group, and each question has its own
 * address (/faq#q-…) that opens it. The first answer starts open, which shows that the rest open the same way.
 */
export default function FaqPage() {
  return (
    <div className="sorbet-page">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: STRUCTURED }} />
      <FaqHashOpen />

      <section className="s-section !pb-0" aria-labelledby="faq-title">
        <div className="container-page">
          <div className="s-head">
            <p className="s-label s-label-nude">Good questions</p>
            <h1 id="faq-title" className="display s-h2 mt-5 text-cocoa md:text-[3.5rem]">
              Your questions, <span className="grad-words">answered</span>
            </h1>
            <p className="s-lede mt-5 max-w-[36rem]">
              The lowdown on matching, your photo, tutorials, live sessions and payments. Can&rsquo;t find your answer?{" "}
              <Link href="/contact" className="font-semibold text-tangerine-ink underline decoration-tangerine-ink/40 underline-offset-4 hover:decoration-tangerine-ink">
                Ask us
              </Link>
              .
            </p>
          </div>
          <nav aria-label="Topics" className="mx-auto mt-8 max-w-[48rem]">
            <ul role="list" className="flex flex-wrap justify-center gap-2">
              {FAQ_GROUPS.map((g) => (
                <li key={g.id}>
                  <a href={`#${g.id}`} className="s-topic">
                    {g.title}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </section>

      <div className="container-page max-w-[52rem] pt-4 pb-16 md:pb-20">
        {FAQ_GROUPS.map((g, i) => (
          <section key={g.id} aria-labelledby={g.id} className="pt-12 md:pt-16">
            {/* The heading carries the topic's id, so a link to it lands the heading just under the header. */}
            <h2 id={g.id} className="display s-h3 mb-5 text-cocoa">
              {g.title}
            </h2>
            <FaqList items={g.items} anchors openFirst={i === 0} />
          </section>
        ))}
      </div>

      <section className="s-section !pt-0" aria-labelledby="faq-close-h">
        <div className="container-page">
          <CtaPanel picture={<MatchesPicture />}>
            <h2 id="faq-close-h" className="display s-h2 mx-auto text-white lg:mx-0">
              See who shares <span className="s-panel-accent">your features</span>
            </h2>
            <p className="mx-auto mt-6 max-w-[32rem] text-[18px] leading-relaxed text-white lg:mx-0">
              One bare-face selfie is all it takes. The pros closest to your skin tone and features come first.
            </p>
            <FindMatchesAction />
          </CtaPanel>
        </div>
      </section>
    </div>
  );
}
