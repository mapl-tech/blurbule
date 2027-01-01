import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { Heart, PhotoCamera, Shield, Sparkle } from "@/components/icons";

export const metadata: Metadata = {
  title: "Community rules",
  description: "How we keep Tries kind: what to post, how to comment, and what happens when something’s reported.",
  alternates: { canonical: "/community-rules" },
};

// The rules for Tries (lib/tries.ts; the user, 2026-12-30: "adults only", and kind comments). Our team decides on
// reports by these; the site never hides anything by itself. Each line must stay true of the site.
const RULES: { title: string; body: ReactNode; icon: ReactNode }[] = [
  {
    title: "Talk about the makeup",
    body: "Cheer, ask, share a tip. Never comment on someone’s face, skin, body, weight or age, even as a joke.",
    icon: <Heart className="size-5" />,
  },
  {
    title: "Post only you",
    body: "Your Try is a photo of you, wearing the look you unlocked. No one else in it, nothing you wouldn’t show at the makeup counter, and no ads or links.",
    icon: <PhotoCamera className="size-5" />,
  },
  {
    title: "Adults only",
    body: "Blurbule is for people 18 and over, so every Try and comment is from an adult.",
    icon: <Shield className="size-5" />,
  },
  {
    title: "Tips welcome, pile-ons not",
    body: "Artists can reply with a tip. Everyone else: if you wouldn’t say it to a friend, don’t post it.",
    icon: <Sparkle className="size-5" />,
  },
];

export default function CommunityRulesPage() {
  return (
    <div className="container-page max-w-[760px] pt-10 pb-20 md:pt-14">
      <h1 className="display display-2 text-ink">Community rules</h1>
      <p className="lede mt-4 max-w-[36rem]">Tries are where members show how a look turned out. Keep it kind, and it stays fun for everyone.</p>

      <ul role="list" className="mt-10 grid gap-4">
        {RULES.map((r) => (
          <li key={r.title} className="card flex gap-4 p-5 md:p-6">
            <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-blush-200 text-rose-800">
              {r.icon}
            </span>
            <div>
              <h2 className="text-title font-semibold text-ink">{r.title}</h2>
              <p className="mt-1 text-body text-ink-2">{r.body}</p>
            </div>
          </li>
        ))}
      </ul>

      <section aria-labelledby="when-h" className="mt-12">
        <h2 id="when-h" className="display display-4 text-ink">
          When something’s not right
        </h2>
        <ul role="list" className="mt-4 flex list-disc flex-col gap-2 pl-5 text-body text-ink-2 marker:text-rose-700">
          <li>Tap the three dots on a Try or comment to report it. We never say who reported it.</li>
          <li>Our team reads every report and decides: hide it, or leave it up. Nothing is hidden automatically.</li>
          <li>Block someone and you won’t see each other on Tries. They aren’t told. Unblock them anytime on your Account page.</li>
          <li>Breaking these rules again and again can get an account suspended.</li>
        </ul>
        <p className="mt-6 text-body text-ink-2">
          Something else?{" "}
          <Link href="/contact" className="link font-semibold">
            Write to us
          </Link>
          .
        </p>
      </section>
    </div>
  );
}
