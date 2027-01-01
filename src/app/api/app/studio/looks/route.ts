import { appJson, appUser } from "@/lib/app-auth";
import { APP_LOOKS_INTRO, APP_NO_LOOKS_BODY, APP_ONE_DRAFT, appAllLooksIntro } from "@/lib/app-artist-words";
import { appFees, artistTabGate, paymentsNote } from "@/lib/app-studio";
import { ACCOUNT_ISSUES, paymentIssues } from "@/lib/payment-issues";
import { cardLookOf, lookLines, starrable, studioLooksOf, type LookLineKind } from "@/lib/studio-looks";
import { lookTags } from "@/lib/look-status";
import { showsCard, showsPaying } from "@/lib/studio-overview";
import { draftOf } from "@/lib/look-spots";
import { mediaUrl } from "@/lib/media";
import { firstName } from "@/lib/names";
import { newId, one, run, tx } from "@/lib/db";

// The iPhone app's Looks tab: the artist's looks, as the site's /studio/looks lists them (lib/studio-looks.ts), in the
// same words but shorter lines under its headings (lib/app-artist-words.ts). Each look opens on the site, where it's
// made and changed; New look makes the draft here (the site's
// createLook) and the app opens it there. Look spots are an App Store subscription in the app, in every country: the
// app's card asks api/app/studio/room for them (lib/app-spots.ts), so nothing of them is sent here.

/** How each line under a look's title reads: plain, earned (green), needing them (red), or under way. */
const TONE: Record<LookLineKind, "plain" | "good" | "ask" | "note"> = {
  kind: "plain", tutorial: "plain", live: "plain", unset: "plain", verified: "good", checklist: "ask", checking: "note", changes: "ask",
};

/** "You already have a draft, “Glow”. One draft at a time: …", the site's notice by its New look button, shorter. */
const draftNotice = (d: { id: string; title: string }) => ({
  draft: { id: d.id, title: d.title },
  notice: { before: "You already have a draft, ", link: `“${d.title}”`, after: APP_ONE_DRAFT },
});

export async function GET(req: Request) {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to see your looks." }, 401);
  const gate = await artistTabGate(user, "looks");
  if (gate) return gate;
  const fees = appFees(req);
  // "Hidden until paid" only where paying our fees on the site may be shown (the US app); the card's reminders wherever
  // the card on file may be (the US and Canada).
  const paying = showsPaying(fees);
  const tz = user.timezone || "UTC";
  const looks = await studioLooksOf(user.id);
  const cardLook = await cardLookOf(user.id);
  const first = firstName(user.name);
  // Only what stops publishing, as the site's page (a card or tax information); the card's only where it may be shown.
  const issues = (await paymentIssues(user.id)).filter((i) => !ACCOUNT_ISSUES.includes(i.key) && (showsCard(fees) || i.about !== "card"));
  return appJson({
    kind: "looks",
    title: "Your looks",
    intro: APP_LOOKS_INTRO,
    payments: paymentsNote(issues),
    newLook: "New look",
    empty: looks.length
      ? null
      : {
          title: "No looks yet",
          body: APP_NO_LOOKS_BODY,
        },
    all: {
      title: "All your looks",
      intro: appAllLooksIntro(cardLook, looks.filter(starrable).length),
      filter: {
        label: "Show looks",
        options: [
          { key: "all", label: "All" },
          { key: "tutorial", label: "Tutorials" },
          { key: "live", label: "Live sessions" },
        ],
        none: { tutorial: "None of your looks are sold as a tutorial yet.", live: "None of your looks are taught live yet." },
      },
      noPhoto: "No photo of the finished look yet",
      looks: looks.map((l) => ({
        id: l.id,
        title: l.title,
        photo: mediaUrl(l.photo_front),
        photoLabel: `${first} wearing the finished look`,
        tags: lookTags(l, tz, paying, showsCard(fees)),
        lines: lookLines(l).map((line) => ({ text: line.text, tone: TONE[line.kind] })),
        tutorial: !!l.sell_tutorial,
        live: !!l.sell_live,
        // The gold star on the look learners see on the card; a star to press on their other published full looks.
        star: l.id === cardLook ? "card" : starrable(l) ? "choose" : null,
      })),
    },
  });
}

/** New look (the site's createLook): a draft, one at a time, so two quick taps can't make two. */
export async function POST() {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to start a look." }, 401);
  const gate = await artistTabGate(user, "looks");
  if (gate) return gate;
  const id = newId();
  const added = await tx(async () => {
    await one("SELECT 1 FROM expert_profiles WHERE user_id = ? FOR UPDATE", user.id);
    if (await draftOf(user.id)) return false;
    await run("INSERT INTO looks (id, expert_id, title) VALUES (?, ?, 'Untitled look')", id, user.id);
    return true;
  });
  if (added) return appJson({ created: id, href: `/studio/looks/${id}` });
  const draft = await draftOf(user.id);
  return appJson(draft ? draftNotice(draft) : { error: "Try again in a moment." }, draft ? 409 : 500);
}
