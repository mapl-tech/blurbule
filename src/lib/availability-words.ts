import { BOOKING_WINDOW_DAYS, CANCEL_PERCENT, CONFIRM_HOURS, CUTOFF_HOURS, MIN_NOTICE_HOURS, REPORT_HOURS } from "./booking-rules";

// The Availability page's words (/studio/live), shared by the site's page and forms (app/studio/live/page.tsx,
// components/StudioForms.tsx, components/AvailabilityCalendar.tsx, components/ZoneFirstForm.tsx) and the iPhone app's
// own screen (lib/app-availability.ts), so both say the very same thing.

export const AVAILABILITY_WORDS = {
  title: "Your availability",
  // Shorter, the same points (the user, 2027-01-01: "shorten this text keeping same point").
  intro:
    "Live sessions are one-to-one video calls: you teach a look on your face while the learner watches and asks questions. You or a helper can apply the makeup. Length and price are set on each look. Mark the dates you’re free below.",
  /** Hidden from learners after missing a session (bookings.hideArtist), or by our team after a report or a suspension. */
  hidden: {
    missed: "Learners can’t book you right now, because you didn’t join a session. Your other booked sessions still go ahead, and our team will be in touch.",
    team: "Learners can’t book you right now, because our team has hidden your profile. Your booked sessions still go ahead, and our team will be in touch.",
  },
  /** An expired or removed card pauses new bookings until a new one is saved (the user, 2026-12-15). */
  paused: {
    before: (card: string | null) => `New bookings are paused, because ${card ? `your ${card} has expired` : "you haven’t saved a card"}. Sessions already booked still go ahead.`,
    link: "Save a new card",
    after: " and learners can book you again.",
  },
  settings: "Live sessions",
  hours: "When you’re free",
  // The user’s wording (2027-01-01); the 48 hours' notice is still said on the calendar's first dates (tooSoon below).
  hoursIntro: `Learners can book up to ${BOOKING_WINDOW_DAYS} days ahead on your calendar, so those are the dates you can set your availability for. A new date opens every day. Learners see your times in their own time zone.`,
  /** ZoneFirst's "Check it’s where you’ll be …". */
  zoneBefore: "before you set your hours",
  rules: "If plans change",
} as const;

/** The card fees are charged to, saved on the Payouts page: the site's link, and the app's (lib/app-availability.ts). */
export const CARD_PAGE = "/studio/payouts?tab=card";

/** The Live sessions box (components/StudioForms.tsx LiveSettingsForm). */
export const LIVE_SETTINGS_WORDS = {
  offer: "Offer live sessions",
  offHint: "Tick it to agree to recordings and let learners book the looks you teach live.",
  /** Turning them off with no requests waiting (with some: stopWords, lib/look-editor-words.ts). */
  stillGo: "Sessions you’ve confirmed still go ahead: join them as booked.",
  // The user’s own words (2027-01-01). Using recordings only to look back stays in the Terms (artists’ part).
  consent:
    "I agree that my live sessions are recorded so each learner can rewatch. Only that learner and I can watch a recording, and Blurbule staff only if they need to look into a problem.",
  card: (card: string) => `A fee for cancelling a session, or not joining one, is charged to your ${card}.`,
  changeCard: "Change card",
  noCard: "Add a card on file first: a fee for cancelling a session, or not joining one, is charged to it.",
  addCard: "Add a card",
  save: "Save live settings",
  saving: "Saving…",
} as const;

/**
 * The rules for live sessions (the user, 2026-12-12), in the artist's words. Never what the learner gets back or what
 * Blurbule keeps (the user, 2026-12-11: "the artist can not know this info"). Fees by percentage only, with no amounts
 * (the user, 2026-12-15: "keep this simple, it shouldnt have exact numbers, percentages and stuff are fine"): what's
 * really charged is shown when it happens. Short, and in order (the owner's notes, 2026-12-16): no rows for a learner
 * cancelling early or not joining, or for neither joining, and pay without naming Wise or its fee.
 * No "Before you join" or "Fees you owe" rows (the user, 2026-12-19: "remove the 'before you join' and 'fees you owe'
 * rows"): the session's page and room say what to do before joining, and the Payouts page how fees are charged.
 */
/** A rule's answer: one sentence, or parts that each start with a bold label. */
export type RuleAnswer = string | readonly { label: string; text: string }[];

/** A rule's answer as one text (the app's `then`): each part on its own line, its label first. */
export const ruleText = (answer: RuleAnswer) =>
  typeof answer === "string" ? answer : answer.map((part) => `${part.label}: ${part.text}`).join("\n");

export const LIVE_RULES: [string, RuleAnswer][] = [
  ["A learner books", `You’re told right away, and you have ${CONFIRM_HOURS} hours to confirm or decline. The learner’s card is only charged once you confirm. If you don’t answer, it’s declined for you.`],
  ["A learner moves the session", `Once per booking, more than ${CUTOFF_HOURS} hours before, to one of your free times. You’re told, and it can’t be moved again.`],
  [
    `Within ${CUTOFF_HOURS} hours of the start`,
    "It can’t be moved. If the learner can’t make it, they can have it recorded: you’re told, you record the look at the booked time, and you’re paid in full. If they cancel instead, you aren’t paid for it.",
  ],
  // Not joining is in it too, treated like cancelling within CUTOFF_HOURS (the user, 2026-12-18: "artist no show is
  // treated like they canceled within 24h"; 2026-12-19: "remove and incorporate this info into the you cant make it row"),
  // without what the learner gets back or the hiding (the user, 2026-12-19: "remove this 'The learner gets everything
  // back, and if you don't join, learners can't see you…'").
  // Split in two, before and within CUTOFF_HOURS (the user, 2027-01-01: "split into 2: more than 24 h before and less
  // than 24h before so its easier to grasp"). The same rules and fees: moving once is free, cancelling costs the card
  // processing fee (terms.md, artists' part). "when the learner does" taken out (the user, 2027-01-01: "it implies if they
  // dont join at the same time. just say cnceliing or not joining the session").
  [
    "You can’t make it",
    [
      {
        label: `More than ${CUTOFF_HOURS} hours before`,
        text: "ask to move it once, or cancel and pay the card processing fee, plus any applicable taxes and the cost of charging your card.",
      },
      {
        label: `Less than ${CUTOFF_HOURS} hours before`,
        text: `cancelling or not joining the session costs a late cancellation or no-show fee of ${CANCEL_PERCENT}% of the price you set for the session, plus the card processing fee, any applicable taxes and the cost of charging your card.`,
      },
    ],
  ],
  ["When you’re paid", `Send the after-session checklist. Your pay is sent once the learner sends theirs, or ${REPORT_HOURS} hours after the session ends if they don’t, unless they report a problem.`],
];

/** The time zone, confirmed first (components/ZoneFirstForm.tsx). */
export const ZONE_WORDS = {
  timesIn: { before: "Times are in ", after: "." },
  change: "Change",
  title: "First, your time zone",
  intro: (before: string) => `Check it’s where you’ll be ${before}. Every time here is shown in it.`,
  label: "Your time zone",
  choose: "Choose your time zone…",
  named: "Time zones",
  other: "Other places, by UTC offset",
  places: (places: string) => `Includes ${places}`,
  use: "Use this time zone",
  saving: "Saving…",
  device: (zone: string) => `Your device is set to ${zone}.`,
  useThat: "Use that",
} as const;

const s = (n: number) => (n === 1 ? "" : "s");

/** The calendar and the hours beside it (components/AvailabilityCalendar.tsx). */
export const CALENDAR_WORDS = {
  previous: "Previous month",
  next: "Next month",
  everyWeekday: (weekday: string, month: string) => `Choose every ${weekday} in ${month}`,
  /** A date's name for VoiceOver: "Wednesday, December 9, today, free 9:00 AM to 5:00 PM, 1 booked session". */
  dateLabel: (long: string, today: boolean, free: string[], booked: number) =>
    [long, today ? "today" : null, free.length ? `free ${free.join(" and ")}` : null, booked ? `${booked} booked session${s(booked)}` : null].filter(Boolean).join(", "),
  key: "Key",
  notBooked: "Not booked",
  booked: "Booked",
  range: { before: "You can set hours from ", middle: " to ", after: ", the dates learners can book. A new date opens every day." },
  chooseTitle: "Choose dates",
  chooseText: "Tap the dates you’re free, then set the hours for each one. Tap a weekday to choose all its open dates this month.",
  hoursTitle: "Your hours",
  unselect: (n: number) => (n > 1 ? "Unselect all" : "Unselect"),
  dates: (n: number) => `${n} dates. Tap one to change its hours.`,
  copied: (day: string, others: number) => `Copied ${day}’s hours to the other ${others} date${s(others)}.`,
  notSaved: "Not saved yet",
  saved: "Saved",
  save: "Save hours",
  saving: "Saving…",
  zoneFirst: "Confirm your time zone before you save, so learners see your hours at the right times.",
  confirmIt: "Confirm it",
  close: ", close",
  copyAll: "Copy to all",
  copyAllNamed: (day: string) => ` dates: ${day}’s hours`,
  tooSoon: (time: string) => `Learners book at least ${MIN_NOTICE_HOURS} hours ahead, so they can’t book times before ${time} on this date.`,
  which: (day: string, i: number, n: number) => (n > 1 ? `${day}, time ${i + 1}` : day),
  from: (which: string) => `From, ${which}`,
  to: (which: string) => `To, ${which}`,
  toWord: "to",
  remove: (from: string, to: string, day: string) => `Remove ${from} to ${to}, ${day}`,
  tooShort: (length: string) => `Too short for a session (${length}).`,
  noHours: "No hours on this date.",
  addTime: "Add a time",
  room: (n: number) => `Room for ${n} session${s(n)}`,
  bookedAt: (from: string, to: string, name: string) => `Booked ${from} to ${to}, ${name}`,
  bookedStay: "Booked sessions stay booked, whatever you change here.",
  notSavedShort: ", not saved yet,",
  noHoursShort: "No hours",
  tooShortShort: "Too short for a session",
  bookedCount: (n: number) => `${n} booked`,
  /** A booked session waiting for the artist's answer, after the learner's name. */
  waiting: " (waiting for your answer)",
} as const;
