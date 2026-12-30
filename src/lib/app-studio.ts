import "server-only";
import type { User } from "@/lib/auth";
import { APP_ARTIST_FACE_TEXT } from "@/lib/app-artist-words";
import { appJson } from "@/lib/app-auth";
import type { PaymentIssue } from "@/lib/payment-issues";
import { getFaceProfile } from "@/lib/queries";
import type { FeesShown } from "@/lib/studio-overview";
import { appCardWords } from "@/lib/card-words";

// What the iPhone app's artist tabs (Studio, Looks, Earnings: api/app/studio/*) share: who may see them, and what
// each may say about paying our artist fees.

/**
 * ?store= is the App Store country the app is in (StoreKit's three letters). Look spots and our team's check are bought in
 * the app through Apple in every country (the user, 2026-12-25). What stays on the site, the card on file (the user,
 * 2026-12-25: saving an artist's card stays on the website), an app in the US or Canada may link to, logged in (in Canada
 * only to save it: the user, 2026-12-28), and one anywhere else, or whose country isn't known, may not mention
 * (studio-overview.FeesShown).
 */
export function appFees(req: Request): FeesShown {
  const store = new URL(req.url).searchParams.get("store");
  return store === "USA" ? "app-link" : store === "CAN" ? "app-card" : "app-none";
}

/**
 * Not on the artist side: the answer refusing them. On it with no face profile yet: like the site (lib/artist-gate.ts
 * sends them to /studio/onboarding), the answer asking them to make one first. Else null: go on.
 */
export async function artistTabGate(user: User, what: string): Promise<Response | null> {
  if (!user.teaches) return appJson({ error: `Your ${what} ${what.endsWith("s") ? "are" : "is"} on the artist side. Start teaching from your account first.` }, 403);
  if (!(await getFaceProfile(user.id, "artist"))) {
    return appJson({
      kind: "setUp",
      title: "Set up your face profile",
      text: APP_ARTIST_FACE_TEXT,
      button: "Set up my face profile",
    });
  }
  return null;
}

/** "Two things to sort out on your Payouts page", as the site's payment note heads several (components/PaymentNote.tsx). */
const COUNT = ["", "One", "Two", "Three", "Four", "Five"];

/** Payment details that need them, each with the way to fix it, as the site's note under a page's title. */
export function paymentsNote(issues: PaymentIssue[]) {
  return issues.length
    ? {
        heading: issues.length > 1 ? `${COUNT[issues.length] ?? issues.length} things to sort out on your Payouts page` : null,
        // The card's note only reaches the app in the US and Canada, where look spots and team checks are bought through
        // Apple, so it says only what's owed.
        issues: issues.map((i) => ({ key: i.key, about: i.about, title: i.title, body: appCardWords(i.body), href: i.href, button: i.cta, urgent: i.urgent })),
      }
    : null;
}
