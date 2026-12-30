import { appJson, appUser } from "@/lib/app-auth";
import { appStudioOverview } from "@/lib/app-artist-words";
import { appFees, artistTabGate, paymentsNote } from "@/lib/app-studio";
import { paymentIssues } from "@/lib/payment-issues";
import { showsCard, studioOverview } from "@/lib/studio-overview";

// The iPhone app's Studio tab: the artist portal's overview, as the site's /studio (lib/studio-overview.ts), in the same
// words but a few shorter ones (lib/app-artist-words.ts), with each link as a path on the site, which the app opens as
// its own screen where it has one. Like the site,
// it asks an artist with no face profile to make one first (lib/artist-gate.ts sends them to /studio/onboarding).
// ?store= is the App Store country the app is in (StoreKit's three letters): the card on file is saved on the site, which
// an app in the US or Canada may link to and one anywhere else may not mention (studio-overview.FeesShown). Our team's
// check of a tutorial is bought in the app through Apple, so the app isn't sent the site's offer.

export async function GET(req: Request) {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to see your studio." }, 401);
  const gate = await artistTabGate(user, "studio");
  if (gate) return gate;
  const fees = appFees(req);
  const overview = appStudioOverview(await studioOverview(user, fees));
  const issues = (await paymentIssues(user.id)).filter((i) => !overview.skipIssues.includes(i.key) && (showsCard(fees) || i.about !== "card"));
  const { check: _offer, ...looks } = overview.looks;
  void _offer;
  return appJson({
    kind: "overview",
    greeting: overview.greeting,
    intro: overview.intro,
    // Payment details that need them, each with the way to fix it, as the site's note under the title.
    payments: paymentsNote(issues),
    hidden: overview.hidden,
    checklist: overview.checklist,
    stats: overview.stats,
    next: overview.next,
    looks,
    money: overview.money,
    hours: overview.hours,
    news: overview.news,
    profile: overview.profile,
  });
}
