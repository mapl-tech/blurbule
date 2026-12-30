import type { OverviewEmpty, StudioOverview } from "@/lib/studio-overview";

// The iPhone app's own shorter words for the artist side (the user, 2026-12-26: "i want the mobile app to be as clean as
// possible and not too wordy. keep it simple, engaging and inviting", in a playful voice). The website keeps its own
// words: these are sent to the app only, through /api/app/*. Money, refund, legal and consent wording is never shortened
// here. The e2e checks that compare what the app is sent with the site's pages list each of these next to the site's
// words it stands for (e2e/app-words-allowed.mjs). Only type imports, so the file reads on its own.

/** An artist with no face profile yet, on the artist tabs (lib/app-studio.ts artistTabGate) and on You (ProfileView). */
export const APP_ARTIST_FACE_TEXT = "One selfie is all it takes. Learners with features like yours find you, and they never see your photo.";

/**
 * What an artist's card on file is charged for, in the US app: look spots and team checks are bought through Apple in
 * the app, so not those, as the site's line says (lib/card-words.ts CARD_CHARGED; the user, 2026-12-28: "A"). Money
 * wording, changed for what's true in the app, not shortened.
 */
export const APP_CARD_CHARGED = "It’s charged for anything you owe Blurbule.";

/**
 * The Studio tab (the site's /studio, lib/studio-overview.ts): [the site's words, the app's], each swapped wherever the
 * site's appear in an empty part, the Availability line or the artist profile line. The figures and links stay.
 */
export const APP_STUDIO_SWAPS: readonly (readonly [string, string])[] = [
  [
    "No money in yet. It shows up here the moment a learner unlocks one of your tutorials, or you confirm a session they’ve booked.",
    "No money in yet. Tutorial sales and confirmed sessions show up here.",
  ],
  [
    "Live sessions are on, but no look is taught live yet. Open a look and tick Live session to set its length and price.",
    "Live sessions are on! Next, tick Live session on a look to set its length and price.",
  ],
  [
    "All quiet for now. We’ll ping you when a learner books a session, and when there’s news about one of your looks.",
    "All quiet for now. Session requests and news about your looks show up here.",
  ],
  ["Learners see your story, your styles and your looks", "Learners see your story, styles and looks"],
  [" A tutorial that earns the Verified badge moves to the top of your page.", " Verified tutorials come first."],
];

const swap = (text: string) => APP_STUDIO_SWAPS.reduce((t, [site, app]) => t.split(site).join(app), text);
const swapEmpty = (e: OverviewEmpty | null): OverviewEmpty | null =>
  e ? { text: swap(e.text), link: e.link ? { ...e.link, label: swap(e.link.label) } : null } : null;

/** The Studio's overview in the app's words (APP_STUDIO_SWAPS): everything else as the site has it. */
export function appStudioOverview(o: StudioOverview): StudioOverview {
  return {
    ...o,
    next: { ...o.next, empty: swapEmpty(o.next.empty) },
    looks: { ...o.looks, empty: swapEmpty(o.looks.empty) },
    money: { ...o.money, empty: swapEmpty(o.money.empty) },
    hours: { ...o.hours, text: swap(o.hours.text) },
    news: { ...o.news, empty: swapEmpty(o.news.empty) },
    profile: { ...o.profile, text: swap(o.profile.text) },
  };
}

/** The Looks tab, under its title (the site's /studio/looks words). */
export const APP_LOOKS_INTRO =
  "No more gatekeeping! Teach a look done on your face, by you or someone else, as a video, live or both. List every product and shade. Drafts are free, and only you see them.";
/** No looks yet: the first step only, as the editor walks through the rest. */
export const APP_NO_LOOKS_BODY = "Start with your signature look, the one people always ask you about.";

/** Under "All your looks" (the site's allLooksIntro, lib/studio-looks.ts): the star's words only while a look has it. */
export function appAllLooksIntro(cardLook: string | null, starrableLooks: number) {
  return !cardLook
    ? "Newest first. Tap a look to change or publish it."
    : starrableLooks > 1
      ? "Newest first. Learners see your starred look first on your card. Tap a star to change it."
      : "Newest first. Learners see your starred look on your card.";
}

/** New look with a draft open: after "You already have a draft, “Glow”". */
export const APP_ONE_DRAFT = ". One draft at a time: publish or delete it first.";

/** The Earnings tab's lines under its headings (the site's /studio/earnings words). The figures and fees stay. */
export const APP_EARNINGS = {
  intro: "Sharing your tricks pays! Here’s what you’ve earned, and when it’s sent.",
  salesIntro: "Every sale, and when your share is sent. Tap one to see its fees.",
  noSales: "No sales yet. Publish a look or teach live, and your sales show up here.",
  noSalesLink: "See my looks",
  historyIntro: "Every payout, card payment and fee. Tap a payout to see Wise’s fee.",
} as const;

/** An artist's Sessions tab with none booked (the site's NO_ARTIST_SESSIONS, lib/sessions-list.ts); its title stays. */
export const APP_NO_ARTIST_SESSIONS = {
  body: "Turn on live sessions, pick your looks and dates, and learners can book you!",
  button: "Set up sessions",
} as const;

/** The look editor's guidance under its steps and fields (the site's, lib/look-editor-words.ts), shorter. */
export const APP_EDITOR = {
  details: "Write it all in English: the name, steps and products.",
  /** A save from a screen opened before the look changed on the website or another device (lib/studio.ts STALE_SAVE). */
  stale: "This look just changed somewhere else, so we loaded the latest. Try again.",
  photos:
    "Your whole face in both, whatever the look covers. Same spot, same light, looking straight at the camera. Your face profile photo is never shown.",
  video: (span: { noun: string; bare: string }) =>
    `The full application of the ${span.noun} on your face, from ${span.bare} to finished, spoken in English. You or someone else can apply it. Keep the picture sharp and your voice clear: it’s what learners pay to unlock.`,
  products: (tutorial: boolean, live: boolean) =>
    tutorial
      ? live
        ? "Learners see these after unlocking, or once their live session is over. “Link verified” marks each link we’ve checked."
        : "Learners see these after unlocking. “Link verified” marks each link we’ve checked."
      : "Needed before you publish. Learners who book get this list once their session is over. “Link verified” marks each link we’ve checked.",
  taken: (bookedLive: boolean) =>
    `Learners who bought or booked this look keep the version they paid for. Your changes are for new learners.${bookedLive ? " Teach a session booked before a change as its page shows." : ""}`,
  /** A look that isn't a full one, after the kind's own hint ("Shadow, liner and lashes."). */
  otherKind: (hint: string) => `${hint} Sold and shown on your page, but not used for matching.`,
  productLink:
    "The full link to the product’s page where you got it, not a shortened one. Your own store is fine. We check it matches the product and take out any affiliate, referral or discount code.",
  /** Under the video's button, always. */
  videoHint: "MP4, MOV or WebM, up to 45 minutes and 4 GB. We compress it and take out hidden details like where it was filmed. Only learners who unlock this look can watch it.",
  /**
   * Who gets which video: under the button only once a new video is picked to replace the one there, while it's sent
   * and compressed (the user, 2026-12-28: the note was 61 to 65 words with it always shown).
   */
  videoReplaced: (fixing: boolean) =>
    fixing
      ? "While our team waits for your fix, a new video goes to everyone who bought this one, and to new learners. Then check your timestamps, and add captions again if you’d like."
      : "Replace it any time: learners who bought it keep theirs, and new learners get the new one. Then check your timestamps, and add captions again if you’d like.",
  videoReady: (hasVideo: boolean) =>
    `We’re compressing it so it plays smoothly. Feel free to leave: we’ll let you know when it’s ready.${hasVideo ? " Your current video stays until then." : ""}`,
  chapters: "Optional. Timestamps let learners skip straight to the good part. Pause where a step begins, then add one.",
} as const;

/**
 * The Availability screen (the site's AVAILABILITY_WORDS and CALENDAR_WORDS, lib/availability-words.ts). How far ahead
 * learners can book is in the calendar's own lines: the dates it opens ("You can set hours from … to …") and the
 * too-soon note ("Learners book at least 48 hours ahead, …").
 */
export const APP_AVAILABILITY = {
  intro:
    "Teach one to one on a video call: a look done on your face, by you or someone else, while the learner watches and asks questions. Set each look’s length and price on the look.",
  hours: "Learners see your times in their own time zone.",
  choose: "Tap the dates you’re free, then set their hours. Tap a weekday to pick all its open dates this month.",
} as const;
