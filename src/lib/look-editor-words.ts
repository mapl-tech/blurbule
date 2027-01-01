import { EXPERT_FEE_RATE, MAX_PRICE_CENTS, MIN_PRICE_CENTS, formatUsd, parseUsd, splitFees, tutorialShownCents } from "@/lib/money";
import { GAP_MINUTES } from "@/lib/booking-rules";
import { FREE_LOOKS } from "@/lib/look-spot-rules";

// The words of a look's editor, said the same on the site (components/StudioForms.tsx) and in the iPhone app (sent by
// api/app/studio/looks/[id]): one place, so the two never drift apart.

/** A price an artist sets: what comes off it, behind an ⓘ by its label (the user, 2026-12-15). */
export const PRICE_WORDS = {
  why: "What we deduct",
  deducted: `We deduct a ${Math.round(EXPERT_FEE_RATE * 100)}% platform fee and any applicable taxes on it.`,
  /** After it, the price learners see for the one typed (the user, 2026-12-24: just say "Learners see (insert price)"). */
  learnersSee: "Learners see {price}.",
} as const;

/**
 * "Learners see $40.00." for a price typed ("30", "$30.00"), or null until it's a price an artist can set: a tutorial's
 * rounded up to the next whole dollar ("20" → "Learners see $27.00."; money.tutorialShownCents), a live session's with a
 * third added to the cent ("20" → "Learners see $26.67.").
 */
export function learnersSeeWords(typed: string, kind: "tutorial" | "live"): string | null {
  const cents = parseUsd(typed.trim());
  if (cents === null || cents < MIN_PRICE_CENTS || cents > MAX_PRICE_CENTS) return null;
  return PRICE_WORDS.learnersSee.replace("{price}", formatUsd(kind === "tutorial" ? tutorialShownCents(cents) : splitFees(cents).shownCents));
}

/** The line under chips to tick up to a limit, as it changes. */
export function pickUpToWords(picked: number, max: number) {
  return picked > max
    ? `Pick up to ${max}: untick ${picked - max} to save.`
    : picked >= max
      ? `That’s your ${max}. Untick one to choose another.`
      : picked
        ? `Pick up to ${max}. ${picked} chosen so far.`
        : `Pick up to ${max}.`;
}

/** What stopping live sessions does to the requests waiting for an answer, said before it's saved (lib/off-sale.ts). */
export const stopWords = (n: number) =>
  `Saving this declines the ${n === 1 ? "request" : `${n} requests`} waiting for your answer, and ${n === 1 ? "the learner is" : "the learners are"} told. Nothing is charged. Sessions you’ve confirmed still go ahead: join them as booked.`;

/** The Details step's form. */
export const DETAILS_WORDS = {
  title: { label: "Name of the look", placeholder: "e.g. Soft glam for a night out" },
  kind: {
    label: "What it covers",
    full: "The whole face. Full looks are how learners who share your features find you.",
    other: (hint: string) => `${hint} Sold the same way and shown on your page, but only full looks are used for matching.`,
  },
  difficulty: {
    label: "Difficulty",
    options: [
      { value: "beginner", label: "Beginner" },
      { value: "intermediate", label: "Intermediate" },
      { value: "advanced", label: "Advanced" },
    ],
  },
  tags: { legend: "Style tags" },
  teach: { legend: "How you’ll teach it" },
  tutorial: {
    title: "Video tutorial",
    hint: "Learners unlock your recorded video and keep it.",
    price: { label: "Price for the tutorial (USD)", placeholder: "20.00" },
  },
  live: {
    title: "Live session",
    hint: "This look is done on your face, by you or someone else, while one learner watches and asks questions.",
    length: {
      label: "Session length",
      // The friendlier tone of the after-session line (the user, 2026-12-15); the terms and FAQ keep "you finish the look".
      hint: `Allow enough time to finish the look and answer questions. You’re paid for the booked time only, so any extra time isn’t paid. We keep ${GAP_MINUTES} minutes free after every session.`,
      gone: (words: string) => `${words} (no longer offered)`,
    },
    price: { label: "Price per session (USD)", placeholder: "45.00" },
    off: { before: "Learners can book it once live sessions are on.", link: "Turn them on", href: "/studio/live" },
  },
  /** Taught both ways, a look counts as 2 of the artist's looks once it's published (the user, 2026-12-18; 2026-12-19). */
  both: (published: boolean) => ({
    text: `Taught both ways, this look ${published ? "counts" : "will count"} as 2 of your looks${published ? "" : " once it’s published"}: your first ${FREE_LOOKS} published looks are free, and each one after that takes a look spot.`,
    link: "See your look spots",
    href: "/studio/looks#spots",
  }),
  save: { draft: "Save draft", published: "Save changes", saving: "Saving…", anyTime: "Save any time: only you can see it until you publish." },
} as const;

/** The Products step's form to add one. */
export const PRODUCT_WORDS = {
  heading: "Add a product",
  category: { label: "Category", choose: "Choose…" },
  brand: { label: "Brand", placeholder: "e.g. Fenty Beauty" },
  // A shade, or the variation when there's no shade, such as a size or finish (the user, 2027-01-01: "should be like
  // shade or variation"); the name without the brand, which has its own box (the user, 2027-01-01: "just the product
  // name not the brand"), so a list doesn't say it twice, as in "Elf e.l.f. Smoky Kohl Eyeliner".
  shade: { label: "Shade or variation", optional: "(if any)", placeholder: "e.g. 356W" },
  name: { label: "Product name", optional: "(not the brand)", placeholder: "e.g. Pro Filt’r Soft Matte Longwear Foundation" },
  step: { label: "Used in step", none: "Not tied to a step" },
  url: {
    label: "Product page link",
    placeholder: "https://…",
    hint: "The full address of the product’s page at the online store where you got it, not a shortened link. Your own store is fine. We check the link against the product, and take out any affiliate, referral or discount code for you.",
  },
  notAdded: "The product you started isn’t added until you choose Add product.",
  add: "Add product",
  adding: "Checking the link…",
  checkNow: "Check now",
  checkAgain: "Check again",
  remove: "Remove",
  removeLabel: (brand: string, name: string) => `Remove ${brand} ${name}`,
  // Changing one already added (the user, 2026-12-31: "the option to edit what i put not just delete it").
  edit: "Edit",
  editLabel: (brand: string, name: string) => `Edit ${brand} ${name}`,
  editHeading: (brand: string, name: string) => `Edit ${brand} ${name}`,
  editAct: "Change product",
  save: "Save changes",
  cancel: "Cancel",
  notSaved: "Your changes to this product aren’t saved until you choose Save changes.",
} as const;

/** A product link's state, by the tick learners see too (the user, 2026-12-15; 2026-12-17). */
export const PRODUCT_STATUS: Record<"verified" | "pending" | "unreachable" | "mismatch" | "not_found" | "rejected", { label: string; tone: "good" | "plain" | "wait" | "bad" }> = {
  verified: { label: "Verified", tone: "good" },
  pending: { label: "Not checked yet", tone: "plain" },
  unreachable: { label: "Our team will check it", tone: "wait" },
  mismatch: { label: "Doesn’t match", tone: "bad" },
  not_found: { label: "Page not found", tone: "bad" },
  rejected: { label: "Link not allowed", tone: "bad" },
};

/** "A", "A and B", "A, B and C". */
const listWords = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}` : items[0] ?? "");

/** A link the checker couldn't match (affiliate.ts toDoubleCheck): a warning, not a fault, so learners still see it. */
export const PRODUCT_DOUBLE_CHECK = { label: "Double-check", tone: "wait" } as const;

/** The Publish step. */
export const PUBLISH_WORDS = {
  before: "Before you publish",
  ready: "Ready when you are",
  publish: "Publish look",
  publishing: "Publishing…",
  /** A link the checker couldn't match doesn't stop publishing (the user, 2027-01-01): it warns to double-check it. */
  // The link is the first part only: where they double-check it (the Products step).
  doubleCheck: (names: string[]) =>
    names.length > 1
      ? { link: `Double-check the links for ${listWords(names)}`, rest: ": we couldn’t match their pages to the products. You can still publish." }
      : { link: `Double-check the link for ${names[0]}`, rest: ": we couldn’t match its page to the product. You can still publish." },
  published: "Published",
  view: "View as learners see it",
  // Back from that view to the look's editor, in the Artist studio (the user, 2027-01-01).
  viewBack: "Edit look",
  removed: { title: "Taken down", body: "Our team took this look down after a report, so it can’t be published again. The reason is at the top of this page." },
  otherDraft: { before: "To unpublish it, publish or delete your draft ", after: " first: you can have one draft at a time." },
} as const;

/** Where a problem with publishing is fixed (lib/studio.ts publishProblems): a step of the editor, a part of one, or a page. */
export function problemTarget(p: string, checklistProblem: string, chaptersProblem: string): { step: string; part?: string } | { href: string } | null {
  if (p === checklistProblem) return { step: "video", part: "video-checklist" };
  if (p === chaptersProblem) return { step: "video", part: "chapters-check" };
  if (/^(Give the look a name|You already have a look called|Choose how you’ll teach it|Set the tutorial’s price|Set the live session’s length)/.test(p)) return { step: "details" };
  if (/^Add the (before|after) photo/.test(p)) return { step: "photos" };
  if (/^Upload the video tutorial|finish processing/.test(p)) return { step: "video" };
  if (/^List every product|^Fix the links? for /.test(p)) return { step: "products" };
  // Outside the look: the artist profile has its own page.
  if (/^Fill in your artist profile/.test(p)) return { href: "/studio/profile" };
  // The card on file is saved on the Payouts page (from the app in the US and Canadian App Stores: on blurbule.com,
  // logged in), as is a new one in place of an expired card.
  if (/^Save a card on the Payouts page|^Your card on file has expired\. Save a new one on the Payouts page to publish/.test(p)) return { href: "/studio/payouts#card" };
  // Room to publish it, bought or paid for on the Looks page (lib/look-spots.ts noRoomToPublish), the buy form open.
  if (/on your Looks page/.test(p)) return { href: "/studio/looks?spot=1" };
  return null;
}

/** The checklist asked before a change to a tutorial on sale is saved (components/EditChecklist.tsx). */
export const EDIT_CHECKLIST_WORDS = {
  title: "Check your tutorial first",
  body: "Your look is on sale, so each one has to be true of your tutorial with this change. Tick each one to confirm it.",
  legend: "Your tutorial",
  cancel: "Cancel",
  tickEach: "Tick each one to go on.",
} as const;

/**
 * A look's two photos: what each is called, and how the camera asks for it. Both show the whole face, whatever the look
 * covers (the user, 2026-12-20: "full face for everything as it has to be seen in context"). The tips are shorter since
 * the user approved the drafts, 2026-12-28.
 */
export const LOOK_PHOTOS = {
  before: {
    label: "Before",
    what: "your whole face, bare, with no makeup",
    alt: "You bare-faced, before the look",
    title: "Photograph your bare face",
    tip: "No makeup. Face a window, look straight at the camera, whole face in the outline.",
  },
  front: {
    label: "After",
    what: "your whole face, wearing the finished look",
    alt: "You wearing the finished look",
    title: "Photograph the finished look",
    tip: "Same spot, light and pose as your before photo, whole face in the outline.",
  },
} as const;

/** What each photo is doing, under it. */
export const PHOTO_STATE_WORDS = {
  added: "Added",
  none: "Not added yet",
  preparing: "Preparing…",
  waitingChecklist: "Waiting for your checklist…",
  uploading: "Uploading…",
  uploadingPercent: (p: number) => `Uploading… ${Math.round(p * 100)}%`,
  notSaved: "Not saved. Your photo stays as it was.",
  failed: "Upload failed. Try again.",
  cantOpen: "We couldn’t open that image. Try a JPG or PNG.",
  save: "Save photo",
  take: (has: boolean) => (has ? "Retake" : "Take a photo"),
  upload: (has: boolean) => (has ? "Upload a new one" : "Upload a photo"),
} as const;

/** A piece of a sentence: words, or a link in them. A link to "#…" is a part of the editor (LookSteps). */
export type NoticePart = { text: string } | { link: string; href: string };

/** A notice at the top of a look's editor: its title, our team's note if any, and what to do. */
export type LookNotice = { id: string; tone: "error" | "info" | "warn"; title: string; note?: string | null; body: NoticePart[]; small: boolean };

type NoticeLook = {
  id: string;
  removed_at: string | null;
  removed_note: string | null;
  held_at: string | null;
  review_note: string | null;
  review_status: string | null;
  hidden_at: string | null;
  hidden_note: string | null;
  unpaid_at: string | null;
  unpaid_published?: number | boolean | null;
};

/** The notices at the top of a look's editor, in order: where it stands with our team, and what waits on the artist. */
export function lookNotices(
  look: NoticeLook,
  e: { published: boolean; askTick: boolean; checkChapters: boolean; onSale: boolean },
): LookNotice[] {
  const ask = `/contact?topic=artist&from=/studio/looks/${look.id}`;
  const out: LookNotice[] = [];
  if (look.removed_at)
    out.push({
      id: "removed",
      tone: "error",
      title: "Our team took this look down",
      note: look.removed_note,
      body: [
        { text: "It can’t be published again, and learners who bought it can still watch it. If you think we got this wrong, " },
        { link: "tell us", href: ask },
        { text: " and we’ll look again." },
      ],
      small: true,
    });
  if (look.held_at && !look.removed_at)
    out.push({
      id: "held",
      tone: "error",
      title: "Our team took this look off sale until it’s fixed",
      note: look.review_note,
      body: [
        {
          text:
            look.review_status === "waiting"
              ? "Thanks for the new video. Our team is checking it, and the look goes back on sale once they have."
              : "Upload a better video below: spoken in English, with clear sound and a sharp picture. The look goes back on sale once our team has checked it. Learners who bought it can still watch it.",
        },
      ],
      small: true,
    });
  if (look.hidden_at && !look.removed_at)
    out.push({
      id: "hidden",
      tone: "error",
      title: "Our team has hidden this look for now",
      note: look.hidden_note,
      body: [{ text: "It goes back on sale once our team shows it again, and learners who bought it can still watch it. Questions? " }, { link: "Ask us", href: ask }],
      small: true,
    });
  // Hidden while a renewal of their look spots is owed (lib/look-spots.ts): back once it's paid.
  if (look.unpaid_at && !look.removed_at)
    out.push({
      id: "unpaid",
      tone: "error",
      title: "Hidden until your look spots are paid for",
      body: [
        { text: `We couldn’t charge your card when your look spots renewed. ${look.unpaid_published ? "It goes back on sale" : "You can publish it again"} as soon as what you owe is paid. ` },
        { link: "Pay it on your Looks page", href: "/studio/looks#spots" },
      ],
      small: false,
    });
  if (e.published && e.askTick)
    out.push({
      id: "tick",
      tone: "info",
      title: "Tick the checklist for your video",
      body: [{ text: `${e.onSale ? "Your look stays on sale. " : ""}To confirm it meets our standards, ` }, { link: "tick each item under your video", href: "#video-checklist" }, { text: "." }],
      small: false,
    });
  if (e.published && e.checkChapters)
    out.push({
      id: "chapters",
      tone: "info",
      title: "Check your timestamps against your new video",
      body: [{ text: "Learners don’t see them until you’ve " }, { link: "checked and saved them", href: "#chapters-check" }, { text: "." }],
      small: false,
    });
  if (e.published && look.review_status === "changes")
    out.push({
      id: "changes",
      tone: "warn",
      title: "Our team asked for a change",
      note: look.review_note,
      body: [{ text: "Once you change the video or the products, it goes back to our team for another look." }],
      small: true,
    });
  return out;
}

/** A fix our team asked for, after a learner's report or their bank's dispute (lib/fixes.ts). */
export const FIX_WORDS = {
  title: (toFix: boolean) => (toFix ? "Please fix this tutorial" : "Our team is checking your fix"),
  why: (f: { dispute: boolean | number; learner: string; note: string }) =>
    `${f.dispute ? `${f.learner}’s bank disputed their payment for it.` : `We looked into ${f.learner}’s report about it.`} ${f.note}`,
  ready: (when: string) => `You told us it was ready on ${when}. We’ll let you know once we’ve checked it.`,
  due: (when: string) => `Fix it by ${when}`,
  timeLeft: "Time left to fix it",
  ifNot: (f: { dispute: boolean | number; learner: string }) =>
    f.dispute
      ? "If it isn’t fixed in time and the bank takes the money back, you owe what Blurbule loses: what you were paid for the sale, the card processing fee and the bank’s fees."
      : `If it isn’t fixed in time, our team decides what happens. If ${f.learner} is refunded, you aren’t paid for this sale, and you owe the card processing fee.`,
  upload: "Upload a new video",
  how: " below, and everyone who bought the video being fixed gets the new one. Once it’s ready, tell us here. If it didn’t need a new video, tell us why instead.",
} as const;

/** Each step's heading and the guidance under it. */
export const STEP_WORDS = {
  details: { title: "Details and how you teach it", hint: "Write everything for your look in English: its name, steps and products." },
  taken: (bookedLive: boolean) =>
    `Learners have bought or booked this look: they keep it as it was when they paid, so your changes are for learners from now on.${bookedLive ? " Teach a session booked before a change as its page shows." : ""}`,
  photos: {
    title: "Before and after photos",
    hint: "Show your whole face in both, whatever the look covers, so learners see it in context. Take both in the same spot and light, looking straight at the camera: learners see them side by side. The photo from your face profile is never shown.",
  },
  video: {
    title: "Video tutorial",
    hint: (span: { noun: string; bare: string }) =>
      `The full application of the ${span.noun} on your face, from ${span.bare} to finished, spoken in English. You can apply the makeup yourself, or have someone else apply it on you. Film it with a good camera so the picture is sharp, and make sure your voice is clear and easy to hear. This is what learners pay to unlock.`,
  },
  captions: {
    title: "Captions",
    hint: "Optional. Learners can turn these on in the video. Draft them from your video’s sound, then fix anything it heard wrong before you save.",
  },
  products: {
    title: "Every product you used",
    hint: (tutorial: boolean, live: boolean) =>
      `${
        tutorial
          ? live
            ? "Learners see these after unlocking the tutorial, or once their live session is over."
            : "Learners see these after unlocking."
          : "Needed before you publish. Learners who book a session get this list once it’s over."
      } Learners see “Link verified” by each product whose link we’ve checked.`,
  },
  publish: { title: "Publish" },
} as const;

/** Unpublishing a published look: what it does to requests waiting and sessions confirmed for it. */
export const UNPUBLISH_WORDS = {
  unpublish: "Unpublish",
  keep: "Keep it published",
  andDecline: "Unpublish and decline",
  requests: (waiting: number) =>
    waiting
      ? `The ${waiting === 1 ? "request" : `${waiting} requests`} waiting for your answer ${waiting === 1 ? "is" : "are"} declined, and ${waiting === 1 ? "the learner is" : "the learners are"} told. Nothing is charged. `
      : "",
  sessions: (confirmed: number) =>
    confirmed === 1
      ? "The session you’ve confirmed for it still goes ahead: join it as booked."
      : confirmed > 1
        ? `The ${confirmed} sessions you’ve confirmed for it still go ahead: join them as booked.`
        : "Sessions you’ve confirmed still go ahead.",
} as const;

/** Deleting a look: Delete draft or Delete look, and keeping it. */
export const DELETE_WORDS = {
  label: (draft: boolean) => (draft ? "Delete draft" : "Delete look"),
  keep: (draft: boolean) => (draft ? "Keep this draft" : "Keep this look"),
} as const;

/** Bytes as people read them: "312 MB", "1.2 GB". */
export function sizeLabel(bytes: number) {
  return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

/** "about 4 minutes left", "less than a minute left". Empty until there's a fair guess. */
export function timeLeft(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  if (seconds < 60) return "less than a minute left";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `about ${minutes} minute${minutes === 1 ? "" : "s"} left`;
  const hours = Math.floor(minutes / 60);
  return `about ${hours} hour${hours === 1 ? "" : "s"}${minutes % 60 >= 5 ? ` ${minutes % 60} min` : ""} left`;
}

/** The tutorial video's upload (components/StudioForms.tsx VideoUploader), on the site and in the app. */
export const VIDEO_WORDS = {
  pick: { uploading: "Uploading…", same: "Choose the same video", replace: "Replace video", different: "Upload a different video", upload: "Upload video" },
  cancel: "Cancel upload",
  tooLarge: "That video is over 4 GB. Export it at a lower quality, or trim it, and upload it again.",
  tooLong: (minutes: number) => `That video is ${minutes} minutes long. Tutorials can be up to 45 minutes, so trim it and upload it again.`,
  couldntStart: "The upload couldn’t start. Try again.",
  stoppedAgain: "The upload stopped. Choose the video again.",
  stoppedConnection: "The upload stopped. Check your connection, then choose the same video to carry on where it left off.",
  stoppedCarryOn: "The upload stopped. Choose the same video to carry on where it left off.",
  ready: (percent: number | null) => (percent ? `Getting your video ready… ${percent}%` : "Getting your video ready…"),
  readyHint: (hasVideo: boolean) =>
    `We’re compressing it so it plays smoothly for learners. Long videos can take a while, and you can leave this page: we’ll let you know when it’s ready.${hasVideo ? " Your current video stays until then." : ""}`,
  failedTitle: "Your last upload couldn’t be used",
  failedKept: " Your current video is still in place.",
  unfinished: { stoppedAt: (name: string, percent: number) => `“${name}” stopped at ${percent}%. Choose the same video to carry on where it left off.`, startOver: "Start over instead" },
  tickFirst: {
    title: "Before you upload, tick each one",
    held: "Each has to be true of your new video. Our team checks it before your look goes back on sale.",
    published: "Your look is on sale, so each has to be true of your new video before learners get it.",
    legend: "Your new video",
    choose: "Choose your video",
    notNow: "Not now",
    tickEach: "Tick each one to choose your video.",
  },
  progressLabel: "Video upload",
  offline: "Connection lost. The upload carries on by itself when you’re back online.",
  sent: (sent: number, size: number, secondsLeft: number | null) =>
    [`${sizeLabel(sent)} of ${sizeLabel(size)}`, secondsLeft ? timeLeft(secondsLeft) : ""].filter(Boolean).join(", "),
  hint: (hasVideo: boolean, fixing: boolean) =>
    `MP4, MOV or WebM, up to 45 minutes and 4 GB. We compress it so it plays smoothly, and take out hidden details such as where it was filmed. Only learners who unlock this look can watch it.${
      hasVideo
        ? fixing
          ? " While our team waits for your fix, a new video goes to everyone who bought the video being fixed, and to new learners. Then check your timestamps against it and save them, and add captions again if you’d like them."
          : " You can put up a new video at any time. Learners who already bought it keep the video they bought, and new learners get the new one. Then check your timestamps against it and save them, and add captions again if you’d like them."
        : ""
    }`,
} as const;

/** The video's timestamps (components/ChapterEditor.tsx), on the site and in the app. */
export const CHAPTER_WORDS = {
  title: "Timestamps",
  hint: "Optional. Add a timestamp for each step so learners can skip straight to the good part. Play the video, pause where a step begins, and add one there.",
  check: {
    title: "Check your timestamps against your new video",
    body: "They were made for your last video, so learners don’t see them until you’ve checked each one and saved them.",
  },
  startsAt: "Starts at",
  step: (n: number) => `Step ${n}`,
  playing: "Playing",
  count: (n: number, max: number) => `${n} of ${max}`,
  placeholder: (first: boolean) => (first ? "e.g. Prep the skin" : "e.g. Blend the crease"),
  first: "The first step always starts at 0:00.",
  playFrom: "Play from here",
  playLabel: (n: number, time: string) => `Play step ${n} from ${time}`,
  startAt: (time: string) => `Start at ${time}`,
  startAtLabel: (n: number, time: string) => `Start step ${n} at ${time} instead`,
  remove: "Remove",
  removeLabel: (n: number) => `Remove step ${n}`,
  add: (time: string | null) => (time ? `Add a timestamp at ${time}` : "Add the first timestamp"),
  save: "Save timestamps",
  saving: "Saving…",
  undo: "Undo changes",
  errors: {
    name: "Name this step.",
    time: "Write the time as minutes and seconds, like 4:05.",
    pastEnd: (end: string) => `The video ends at ${end}, so this step has to start before then.`,
    tooClose: (gap: number) => `This starts less than ${gap} seconds after the step before. Steps need to be at least ${gap} seconds apart.`,
  },
} as const;

/**
 * The captions step (components/TranscriptEditor.tsx, and the iPhone app's own, which drafts them with the phone's
 * speech-to-text). Times come in as the site writes them: "4:05" (videoTime), or "4 minutes 5 seconds" (spokenTime)
 * where a screen reader says it.
 */
export const CAPTION_WORDS = {
  draft: "Draft captions",
  hint: (mb: number) =>
    `The sound is turned into text on this device: your video isn’t sent anywhere. The first time, this device downloads about ${mb} MB to do it. A 20-minute video takes a few minutes, and a computer is quickest.`,
  reading: (percent: number) => `Reading the sound from your video: ${percent}%`,
  loading: (loaded: number, total: number) => `Getting ready, the first time only: ${loaded} of ${total} MB`,
  writing: (done: string, total: string) => `Writing it down: ${done} of ${total}`,
  progressLabel: "Drafting the captions",
  keepOpen: "Keep this page open while it works. Lines appear below as they’re written.",
  stop: "Stop",
  check: "Check each line against what you said: product names and shades are the words most often heard wrong. Play a line to hear it again.",
  linesLabel: "Caption lines",
  play: (spoken: string) => `Play the line at ${spoken}`,
  stopPlaying: "Stop playing",
  line: (time: string) => `Line at ${time}`,
  remove: "Remove",
  removeLabel: (time: string) => `Remove the line at ${time}`,
  save: "Save captions",
  saving: "Saving…",
  undo: "Undo changes",
  again: "Draft again",
  againAsk: "A new draft replaces these lines.",
  keep: "Keep these lines",
  delete: "Delete captions",
  oldVideo: "These captions were made from the video you had before, so learners don’t see them. Draft them again from the new video, or delete them.",
  restored: "Your unsaved draft from last time is back. Check it and save it when it’s ready.",
  noVideo: "Upload your video first. The captions are drafted from its sound.",
  errors: {
    noSound: "This video has no sound to write down.",
    tooLarge: "This video is too large to read on this device in its format. Upload it as an MP4 or MOV, which can be read at any size.",
    unreadable: "The sound couldn’t be read from this video. Check your connection and try again.",
    failed: "The captions couldn’t be drafted on this device. Try again, or use a computer with Chrome, Edge, Firefox or Safari.",
  },
  // Only the app says these: the phone's own speech-to-text has nothing to download that the app can weigh first, and it
  // came with iOS 26. Proposed to the user with pictures, 2026-12-26; said yes to on 28 December.
  app: {
    hint: "The sound is turned into text on this device: your video isn’t sent anywhere. A 20-minute video takes a few minutes.",
    loading: (percent: number) => `Getting ready, the first time only: ${percent}%`,
    keepOpen: "Keep Blurbule open while it works. Lines appear below as they’re written.",
    needsNewer: (system: string) => `To draft captions in the app, update this device to ${system} 26 or later. You can also draft them at blurbule.com on a computer.`,
    cannot: "Captions can’t be drafted on this device. You can draft them at blurbule.com on a computer.",
  },
} as const;

/** Ticking off the video as it is now (the look editor's "Check your video", components/Checklists.tsx). */
export const VIDEO_CHECK_WORDS = {
  title: "Check your video",
  body: (published: boolean, onSale: boolean) =>
    published ? `${onSale ? "Your look stays on sale. " : ""}Tick each one to confirm it’s true of your video.` : "Tick each one before you publish: each has to be true of your video.",
  legend: "Your video",
  confirm: "Confirm",
  saving: "Saving…",
  // The same checklist, popping up on the way from the Video step to the next ones (components/VideoCheckFirst.tsx).
  notNow: "Not now",
  tickEach: "Tick each one to confirm.",
  offline: "We couldn’t reach Blurbule. Check your connection and try again.",
} as const;

/** "It's fixed": telling our team a tutorial they asked to fix is ready to check (components/FixReadyForm.tsx). */
export const FIX_READY_WORDS = {
  thanks: "Thanks. Our team will check it and let you know.",
  note: "Anything to tell our team? (optional)",
  noteHint: "If it didn’t need a new video, tell us why.",
  noteMax: 600,
  send: "Tell us it’s fixed",
  sending: "Sending…",
} as const;
