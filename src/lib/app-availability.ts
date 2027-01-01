import "server-only";
import { APP_AVAILABILITY } from "@/lib/app-artist-words";
import type { User } from "@/lib/auth";
import { availabilityOf } from "@/lib/availability";
import { AVAILABILITY_WORDS as AW, CALENDAR_WORDS as CW, CARD_PAGE, LIVE_RULES, LIVE_SETTINGS_WORDS as LSW, ruleText, ZONE_WORDS as ZW } from "@/lib/availability-words";
import { stopWords } from "@/lib/look-editor-words";
import { GAP_MINUTES, lengthWords } from "@/lib/booking-rules";
import { HOUR_STEP, addDays, calendarMonths, clockLabel, longDate, monthName, monthStart, shortDate, weekdayIndex } from "@/lib/hours";
import { canonicalZone, zoneChoices, zoneLabel } from "@/lib/zones";
import { showsCard, type FeesShown } from "@/lib/studio-overview";
import { appCardWords } from "@/lib/card-words";

// The Availability page for the iPhone app (api/app/studio/live): what the site's /studio/live shows (lib/availability.ts),
// in its own words (lib/availability-words.ts), ready for the app's own screen. Dates, months and clock times come
// worked out, as the site writes them, so the app never formats one differently; sentences with a part that changes
// come as templates, each part in braces ("Room for {n} sessions"), with the one-of form where the count changes words.
// Its intro, the line under When you’re free and the calendar's first hint are the app's own, shorter
// (lib/app-artist-words.ts APP_AVAILABILITY, the user, 2026-12-26).

/**
 * Where the app can't mention our fees or the card on file (outside the US and Canadian App Stores, or with no country
 * said: studio-overview.FeesShown), what it says instead of asking for a card, which pays for them too; in Canada, what
 * it says instead of a line about paying for look spots or team checks.
 */
export const NO_FEES_LIVE = {
  card: "Live sessions can’t be turned on from the app right now.",
  paused: "New bookings are paused. Sessions already booked still go ahead.",
} as const;

/** Whether one of the site's lines asks for a card on file (which pays for our fees too). */
const asksForCard = (text: string) => /card on file|Save a (new )?card|Payouts page first\. It’s charged|look spots|team checks/.test(text);

/**
 * A saving's answer, as the app says it: in the US and Canada, the card for what's owed only, as look spots and team
 * checks are bought through Apple there (lib/card-words.ts), and in Canada nothing about paying for those; anywhere
 * else, without a card on file.
 */
export function appLiveLine(text: string, fees: FeesShown) {
  if (fees === "app-none") return asksForCard(text) ? NO_FEES_LIVE.card : text;
  const said = appCardWords(text);
  return fees === "app-card" && /look spots|team checks/.test(said) ? NO_FEES_LIVE.card : said;
}

/** A template from one of the site's word functions: each part given as "{name}", so the app fills it in. */
const t = <A extends string[]>(fn: (...args: A) => string, ...names: A) => fn(...(names.map((n) => `{${n}}`) as A));
/** A count's sentence, one and many, the many with "{n}" for the count (99999 never appears in a real one). */
const counted = (fn: (n: number) => string) => ({ one: fn(1), many: fn(99999).replace("99999", "{n}") });

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export async function appAvailability(user: Pick<User, "id" | "timezone">, fees: FeesShown, device?: string | null) {
  const v = await availabilityOf(user);
  // The card and the way to save it on the site, in the US and Canada (the user, 2026-12-28).
  const linked = showsCard(fees);

  // Every date of the months the calendar pages through, named as the site names it.
  const months = Array.from({ length: calendarMonths(v.first, v.last) }, (_, i) => {
    const first = monthStart(v.first, i);
    const next = monthStart(v.first, i + 1);
    const days: { date: string; day: number; short: string; long: string; label: string }[] = [];
    for (let d = first; d < next; d = addDays(d, 1)) {
      const free = v.hours.filter((h) => h.date === d);
      const taken = v.booked.filter((b) => b.date === d).length;
      days.push({
        date: d,
        day: Number(d.slice(8)),
        short: shortDate(d),
        long: longDate(d),
        // The date's name for VoiceOver, from its saved hours, as the site's calendar names it.
        label: CW.dateLabel(longDate(d), d === v.today, free.map((b) => `${clockLabel(b.start_min)} to ${clockLabel(b.end_min)}`), taken),
      });
    }
    return { name: monthName(first), lead: weekdayIndex(first), days };
  });

  // The device's own zone, offered when it isn't the one picked: only a real one.
  let deviceZone: { value: string; label: string } | null = null;
  if (device && device.length <= 64) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: device });
      deviceZone = { value: canonicalZone(device), label: zoneLabel(device) };
    } catch {
      deviceZone = null;
    }
  }
  const current = canonicalZone(user.timezone);
  const { named, other } = zoneChoices();
  // UTC is what an account gets when nothing else was known, so it's never assumed: the device's zone is offered then.
  const suggested = v.zoneSet || user.timezone !== "UTC" ? current : (deviceZone?.value ?? "");

  return {
    title: AW.title,
    intro: APP_AVAILABILITY.intro,
    hidden: v.hidden ? AW.hidden[v.hidden] : null,
    paused: v.paused
      ? linked
        ? { text: AW.paused.before(v.paused.card), link: { label: AW.paused.link, href: CARD_PAGE }, after: AW.paused.after }
        : { text: NO_FEES_LIVE.paused, link: null, after: "" }
      : null,
    settings: {
      title: AW.settings,
      enabled: v.enabled,
      consented: v.consented,
      offer: LSW.offer,
      offHint: LSW.offHint,
      /** Shown while it's on and they've switched it off, before they save. */
      stopping: v.waiting > 0 ? stopWords(v.waiting) : LSW.stillGo,
      consent: LSW.consent,
      card: v.card
        ? { text: LSW.card(v.card), link: linked ? { label: LSW.changeCard, href: CARD_PAGE } : null, warn: false }
        : linked
          ? { text: LSW.noCard, link: { label: LSW.addCard, href: CARD_PAGE }, warn: true }
          : { text: NO_FEES_LIVE.card, link: null, warn: true },
      save: LSW.save,
      saving: LSW.saving,
    },
    hours: {
      title: AW.hours,
      intro: APP_AVAILABILITY.hours,
      zone: {
        /** The zone as it's saved (America/Toronto), which saving the hours sends back: the site checks it's still theirs. */
        timezone: user.timezone,
        current,
        currentLabel: zoneLabel(current),
        set: v.zoneSet,
        suggested,
        named,
        other,
        device: deviceZone,
        words: {
          timesIn: ZW.timesIn,
          change: ZW.change,
          title: ZW.title,
          intro: ZW.intro(AW.zoneBefore),
          label: ZW.label,
          choose: ZW.choose,
          named: ZW.named,
          other: ZW.other,
          places: t(ZW.places, "places"),
          use: ZW.use,
          saving: ZW.saving,
          device: t(ZW.device, "zone"),
          useThat: ZW.useThat,
        },
      },
      today: v.today,
      first: v.first,
      firstFrom: v.firstFrom,
      last: v.last,
      months,
      weekdays: WEEKDAYS.map((w) => ({ name: w, short: w.slice(0, 3) })),
      hours: v.hours.map((h) => ({ date: h.date, start: h.start_min, end: h.end_min })),
      booked: v.booked.map((b) => ({ date: b.date, start: b.start_min, end: b.end_min, name: b.name })),
      sessionMinutes: v.sessionMinutes,
      gapMinutes: GAP_MINUTES,
      step: HOUR_STEP,
      /** The clock times, every HOUR_STEP minutes from midnight to the next midnight, as the site writes them. */
      times: Array.from({ length: 1440 / HOUR_STEP + 1 }, (_, i) => clockLabel(i * HOUR_STEP)),
      words: {
        previous: CW.previous,
        next: CW.next,
        everyWeekday: t(CW.everyWeekday, "weekday", "month"),
        key: CW.key,
        notBooked: CW.notBooked,
        booked: CW.booked,
        range: { before: CW.range.before, middle: CW.range.middle, after: CW.range.after, first: shortDate(v.first), last: shortDate(v.last) },
        chooseTitle: CW.chooseTitle,
        chooseText: APP_AVAILABILITY.choose,
        hoursTitle: CW.hoursTitle,
        unselect: { one: CW.unselect(1), many: CW.unselect(2) },
        dates: CW.dates(99999).replace("99999", "{n}"),
        copied: { one: CW.copied("{day}", 1), many: CW.copied("{day}", 99999).replace("99999", "{n}") },
        notSaved: CW.notSaved,
        saved: CW.saved,
        save: CW.save,
        saving: CW.saving,
        zoneFirst: CW.zoneFirst,
        confirmIt: CW.confirmIt,
        close: CW.close,
        copyAll: CW.copyAll,
        copyAllNamed: t(CW.copyAllNamed, "day"),
        tooSoon: t(CW.tooSoon, "time"),
        whichOne: CW.which("{day}", 0, 1),
        whichMany: CW.which("{day}", 98, 2).replace("99", "{n}"),
        from: t(CW.from, "which"),
        to: t(CW.to, "which"),
        toWord: CW.toWord,
        remove: t(CW.remove, "from", "to", "day"),
        tooShort: CW.tooShort(lengthWords(v.sessionMinutes)),
        noHours: CW.noHours,
        addTime: CW.addTime,
        room: counted(CW.room),
        bookedAt: t(CW.bookedAt, "from", "to", "name"),
        bookedStay: CW.bookedStay,
        notSavedShort: CW.notSavedShort,
        noHoursShort: CW.noHoursShort,
        tooShortShort: CW.tooShortShort,
        bookedCount: CW.bookedCount(99999).replace("99999", "{n}"),
      },
    },
    // `then` is the whole answer as one text; `parts`, when a rule is split in two, lets the app show each label in bold.
    rules: {
      title: AW.rules,
      items: LIVE_RULES.map(([when, then]) => ({ when, then: ruleText(then), ...(typeof then === "string" ? {} : { parts: then }) })),
    },
  };
}
