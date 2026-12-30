import "server-only";
import { all, one, parseJson } from "./db";
import { formatUsd } from "./money";
import { provincialLabel, taxLabel } from "./sales-tax";
import { formatMoney, rateWords } from "./payout-routes";
import { getPayment, artistDebt, type Payment } from "./payments";
import { getBooking, bookingLabel, pastGrace, sessionEnd, type Booking } from "./bookings";
import { attendanceOf, fromStartWords, lockedOutWords, meantToHappen, minutesFromStart, type LockedOutWhy, type SideAttendance } from "./room-attendance";
import { problemReasonLabel } from "./problem-reasons";
import { formatInZone, zoneLabel } from "./zones";
import { boughtVideo, saleTutorialTick, type BoughtVideo } from "./admin-checklists";
import { reminderWords } from "./reminders";
import { LIVE_BOOKED_STATUSES, LIVE_HELD_STATUSES } from "./admin-people";
import { LIVE_LOOK } from "./queries";
import { lengthWords } from "./booking-rules";
import { bankReasonWords } from "./disputes";
import { orderNumber } from "./order-number";

/** A payment's status, as the rest of the admin pages say it. */
const PAYMENT_WORDS: Record<string, string> = {
  pending: "Not paid",
  authorized: "Card reserved, not charged yet",
  paid: "Paid",
  released: "Card reservation released, not charged",
  refunded: "Refunded in full",
  failed: "Payment failed",
  expired: "Not paid: checkout expired",
};

/** A payout's status, as the Payouts tab says it. */
const PAYOUT_WORDS: Record<string, string> = { sending: "being sent", sent: "on the way", paid: "arrived", failed: "not sent yet", returned: "sent back by their bank" };

/** Whose fault a refund was, as the refund form names it. */
const FAULT_WORDS: Record<string, string> = { artist: "the artist’s fault", blurbule: "our mistake", nobody: "nobody’s fault" };

/**
 * Everything about one sale or session, for our team to decide a refund, a complaint or a bank dispute from one page
 * (the user, 2026-12-12: "in case of refunds, disputes, complaints, we have all the info we need to make decisions").
 * Read-only: it gathers what every other table already keeps, and the events log (lib/events.ts), into one timeline.
 */

export type Who = "learner" | "artist" | "team" | "site";
export type TimelineEntry = { at: string; who: Who; title: string; detail?: string; tone?: "good" | "bad" };

export type Party = {
  id: string;
  name: string;
  email: string;
  joined: string;
  verified: boolean;
  timezone: string;
  history: string[];
};

export type CaseFile = {
  booking: Booking | null;
  payment: Payment | null;
  kind: "live" | "video";
  title: string;
  status: string;
  learner: Party;
  artist: Party;
  money: [string, string][];
  /**
   * For a live session: when it was meant to start and end, and when each of them came into the room, came back and
   * was last in it, and any time one tried to come in once it was closed to them (the user, 2026-12-19: "the admin
   * dashboard should collect info on what time learner and artist join the live session and when the session was
   * meant to start"). Empty for a tutorial.
   */
  joining: [string, string][];
  agreement: [string, string][];
  evidence: { title: string; body: string; at?: string }[];
  /**
   * Every reminder sent about it (lib/reminders.ts), oldest first, with what its email said and whether the email service
   * took it: evidence for a refund claim or a bank dispute (the user, 2026-12-13).
   */
  reminders: {
    at: string;
    /** "team": a reminder to our team about it (lib/team-reminders.ts). */
    to: "learner" | "artist" | "team";
    kind: string;
    what: string;
    deadline: string | null;
    subject: string | null;
    status: string | null;
    provider: string | null;
    providerId: string | null;
    body: string | null;
  }[];
  recordings: { file_id: string; created_at: string }[];
  /** A tutorial sale's video in question: the one the learner bought, while it's kept (lib/admin-checklists.ts). */
  video: (BoughtVideo & { byFix: boolean }) | null;
  timeline: TimelineEntry[];
  open: { reports: number; disputes: number };
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Who someone is and their history on Blurbule, for a case file or a report (`exceptPayment` left out of the counts). */
export async function party(id: string, side: "learner" | "artist", exceptPayment: string | null): Promise<Party> {
  const u = await one<{ id: string; name: string; email: string; created_at: string; email_verified_at: string | null; timezone: string }>(
    "SELECT id, name, email, created_at, email_verified_at, timezone FROM users WHERE id = ?",
    id,
  ) ?? { id, name: "Deleted account", email: "", created_at: "", email_verified_at: null, timezone: "UTC" };
  const history: string[] = [];
  if (side === "learner") {
    const h = (await one<{ paid: number; refunded: number; reports: number; disputes: number; noshow: number; cancels: number }>(
      `SELECT (SELECT COUNT(*) FROM payments WHERE user_id = ?1 AND kind IN ('video','live') AND paid_at IS NOT NULL AND id IS NOT ?2) AS paid,
              (SELECT COUNT(*) FROM payments WHERE user_id = ?1 AND refunded_cents > 0 AND id IS NOT ?2) AS refunded,
              (SELECT COUNT(*) FROM problem_reports WHERE user_id = ?1 AND payment_id IS NOT ?2) AS reports,
              (SELECT COUNT(*) FROM disputes d JOIN payments p ON p.id = d.payment_id WHERE p.user_id = ?1 AND p.id IS NOT ?2) AS disputes,
              (SELECT COUNT(*) FROM bookings WHERE user_id = ?1 AND status = 'no_show_user') AS noshow,
              (SELECT COUNT(*) FROM bookings WHERE user_id = ?1 AND status IN ('cancelled_by_user','cancelled_by_user_late')) AS cancels`,
      id, exceptPayment,
    ))!;
    history.push(
      `${plural(h.paid, "other purchase", "other purchases")}`,
      `${plural(h.refunded, "other refund", "other refunds")}`,
      `${plural(h.reports, "other problem report", "other problem reports")}`,
      `${plural(h.disputes, "other bank dispute", "other bank disputes")}`,
      `${plural(h.cancels, "session cancelled", "sessions cancelled")}, ${plural(h.noshow, "missed", "missed")}`,
    );
    const owes = (await one<{ c: number }>("SELECT COALESCE(SUM(amount_cents), 0) AS c FROM learner_charges WHERE user_id = ? AND paid_at IS NULL", id))!.c;
    if (owes > 0) history.push(`Owes Blurbule ${formatUsd(owes)}`);
  } else {
    // What they offer now, and what was bought (the user, 2026-12-13): a tutorial on sale, and a look on sale live while
    // their live sessions are on (as the People > Artists list counts them); every tutorial bought and not refunded in
    // full, as the Tutorials tab counts its sales, with those refunded in full said apart; every live session booked and
    // charged, cancelled or missed later included, and those held (recorded for a learner who wasn't there counts), as
    // the Learners list counts them.
    const inList = (s: readonly string[]) => s.map((x) => `'${x}'`).join(",");
    const h = (await one<{ tutorials: number; lives: number; bought: number; refunded: number; booked: number; held: number; noshow: number; cancels: number; reports: number; against: number; hidden: string | null }>(
      `SELECT (SELECT COUNT(*) FROM looks l WHERE l.expert_id = ?1 AND l.status = 'published' AND l.sell_tutorial = 1) AS tutorials,
              COALESCE((SELECT CASE WHEN e.live_enabled = 1 THEN (SELECT COUNT(*) FROM looks l WHERE l.expert_id = ?1 AND ${LIVE_LOOK}) ELSE 0 END
                          FROM expert_profiles e WHERE e.user_id = ?1), 0) AS lives,
              (SELECT COUNT(*) FROM payments WHERE expert_id = ?1 AND kind = 'video' AND status = 'paid') AS bought,
              (SELECT COUNT(*) FROM payments WHERE expert_id = ?1 AND kind = 'video' AND status = 'refunded') AS refunded,
              (SELECT COUNT(*) FROM bookings WHERE expert_id = ?1 AND status IN (${inList(LIVE_BOOKED_STATUSES)})) AS booked,
              (SELECT COUNT(*) FROM bookings WHERE expert_id = ?1 AND status IN (${inList(LIVE_HELD_STATUSES)})) AS held,
              (SELECT COUNT(*) FROM bookings WHERE expert_id = ?1 AND status = 'no_show_expert') AS noshow,
              (SELECT COUNT(*) FROM bookings WHERE expert_id = ?1 AND status IN ('cancelled_by_expert','cancelled_by_expert_late')) AS cancels,
              (SELECT COUNT(*) FROM problem_reports r JOIN payments p ON p.id = r.payment_id WHERE p.expert_id = ?1) AS reports,
              (SELECT COUNT(*) FROM reports WHERE artist_id = ?1) AS against,
              (SELECT hidden_at FROM expert_profiles WHERE user_id = ?1) AS hidden`,
      id,
    ))!;
    history.push(
      `Tutorials: ${h.tutorials} offered, ${h.bought} bought${h.refunded ? ` (not counting ${h.refunded} refunded in full)` : ""}`,
      `Live sessions: ${h.lives} offered, ${h.booked} bought, ${h.held} held`,
      `${plural(h.cancels, "session cancelled", "sessions cancelled")}, ${plural(h.noshow, "missed", "missed")}`,
      `${plural(h.reports, "problem report", "problem reports")} on their sales, ${plural(h.against, "report", "reports")} about them`,
    );
    if (h.hidden) history.push("Hidden from learners");
    const owes = await artistDebt(id);
    if (owes > 0) history.push(`Owes Blurbule ${formatUsd(owes)}`);
  }
  return { id: u.id, name: u.name, email: u.email, joined: u.created_at, verified: !!u.email_verified_at, timezone: u.timezone, history };
}

/** The events log's words for each step (lib/events.ts). `t`: a time in the admin's zone. */
function eventWords(kind: string, d: Record<string, unknown>, t: (iso: string) => string): { title: string; detail?: string; tone?: "good" | "bad" } {
  const at = (k: string) => (typeof d[k] === "string" ? t(d[k] as string) : "");
  switch (kind) {
    case "booked":
      return {
        title: `Booked ${at("starts_at")}`,
        detail: `Agreed to the cancellation rules (version ${d.policy_version ?? "?"})${d.recording_consent ? " and to the recording" : ""}. Times shown in ${typeof d.learner_timezone === "string" ? zoneLabel(d.learner_timezone) : "?"}.`,
      };
    case "withdrawn":
      return { title: "Withdrew the request, before the artist confirmed (free)" };
    case "confirmed":
      return { title: "Confirmed the session", tone: "good" };
    case "card_failed":
      return { title: "Confirmed, but the learner’s card couldn’t be charged: not booked", tone: "bad" };
    case "declined":
      return { title: "Declined the request" };
    case "not_answered":
      return { title: "Didn’t answer within 24 hours: declined automatically", tone: "bad" };
    case "cancelled":
      return {
        title: `Cancelled${d.late ? " within 24 hours" : ""} (by the ${d.by ?? "?"})`,
        detail: [
          d.starts_at ? `It was booked for ${at("starts_at")}.` : "",
          typeof d.refund_cents === "number" ? `${formatUsd(d.refund_cents)} back to the learner.` : "",
          // An artist cancelling more than 24 hours ahead owes what refunding the learner cost (the card payment's cost);
          // within 24 hours, the late fee (the owner, 2026-12-16). Events from before then have no "late".
          typeof d.fee_cents === "number"
            ? d.by === "artist" && d.late === false
              ? `Charged to the artist: ${formatUsd(d.fee_cents)}, the card processing fee (before any GST/HST, and the cost of charging their card).`
              : d.by === "artist" && d.late
                ? `Late cancellation fee ${formatUsd(d.fee_cents)}.`
                : `Cancellation fee ${formatUsd(d.fee_cents)}.`
            : "",
        ]
          .filter(Boolean)
          .join(" "),
        tone: "bad",
      };
    case "moved_by_learner":
      return { title: "Moved it (the learner couldn’t make it)", detail: `From ${at("from")} to ${at("to")}.` };
    case "move_asked":
      return { title: "Said they can’t make it, and asked for the learner’s free times", detail: `It was booked for ${at("starts_at")}.` };
    case "free_times_sent": {
      const times = Array.isArray(d.times) ? (d.times as string[]) : [];
      return { title: `Sent ${plural(times.length, "free time", "free times")}`, detail: `${times.map(t).join("; ")}. Shown to them in ${typeof d.timezone === "string" ? zoneLabel(d.timezone) : "?"}.` };
    }
    case "learner_not_free":
      return { title: "Said they aren’t free at another time: it stays as booked" };
    case "free_times_deadline_passed":
      return { title: "No free times sent in time: it stays as booked" };
    case "moved_by_artist":
      return { title: "Picked one of the learner’s times", detail: `From ${at("from")} to ${at("to")}.` };
    case "pick_deadline_passed":
      return { title: "Didn’t pick one of the learner’s times in time: counts as the artist cancelling", tone: "bad" };
    case "learner_cant_make_it":
      return { title: "The learner can’t make it and asked for a recording instead" };
    case "trouble_joining":
      return { title: `Told our team they had trouble joining (${d.role === "artist" ? "the artist" : "the learner"})`, detail: "See Messages for what they wrote." };
    case "learner_joined":
    case "artist_joined": {
      // Stamped by the site for someone already in the room when it started (notePresence): they joined then.
      if (d.in_room_at_start) return { title: "In the room at the start, so counted as joined then" };
      const from = typeof d.minutes === "number" ? fromStartWords(d.minutes) : undefined;
      return { title: d.again ? "Came back to the room" : "Joined the room", detail: from ? `${from[0].toUpperCase()}${from.slice(1)}.` : undefined };
    }
    case "learner_join_refused":
    case "artist_join_refused": {
      const why = (typeof d.why === "string" && Object.hasOwn(lockedOutWords, d.why) ? d.why : "grace") as LockedOutWhy;
      return {
        title: `Tried to join${typeof d.minutes === "number" ? ` ${fromStartWords(d.minutes)}` : ""}, but the room was closed to them`,
        detail: lockedOutWords[why],
        tone: "bad",
      };
    }
    case "completed":
      return { title: "Session over: both joined", tone: "good" };
    case "artist_no_show":
      return { title: "The artist didn’t join within 15 minutes", tone: "bad" };
    case "learner_no_show":
      return { title: "The learner didn’t join within 15 minutes", tone: "bad" };
    case "recorded_for_learner":
      return { title: "Session over: the learner wasn’t there, so the artist recorded it for them" };
    case "neither_joined":
      return { title: "Neither joined within 15 minutes: the learner refunded, less the card fee and 7.5% of the session’s price", tone: "bad" };
    case "not_recorded":
      return { title: "Session over: the learner wasn’t there and nothing was recorded, so it counts as neither joining: the learner refunded, less the card fee and 7.5% of the session’s price", tone: "bad" };
    case "timezone_confirmed":
      return { title: `Confirmed their time zone: ${typeof d.timezone === "string" ? zoneLabel(d.timezone) : "?"}`, detail: typeof d.before === "string" && d.before !== d.timezone ? `It was ${zoneLabel(d.before)}.` : undefined };
    case "tutorial_watched":
      return { title: d.percent === 0 ? "Started watching the tutorial" : d.percent === 100 ? "Watched the tutorial to the end" : `Watched ${d.percent}% of the tutorial` };
    case "admin_note":
      return { title: "Note from our team", detail: String(d.note ?? "") };
    // Cloudflare records the call when the artist's room asks (lib/call-recordings.ts), and the site copies it into our
    // storage once it's saved.
    case "recording_started":
      return { title: "Recording started" };
    case "recording_saved": {
      const s = typeof d.seconds === "number" ? d.seconds : 0;
      return { title: "Recording saved", detail: s ? `${s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`} long.` : undefined, tone: "good" };
    }
    case "recording_lost":
      return { title: "A recording couldn’t be saved", detail: typeof d.why === "string" ? d.why : undefined, tone: "bad" };
    // Kept for the receipt and any credit note (lib/tax.ts keepArtistTaxNumber).
    case "artist_tax_number":
      return { title: `The artist’s GST/HST number at the sale: ${typeof d.number === "string" ? d.number : "?"}` };
    default:
      return { title: kind.replaceAll("_", " ") };
  }
}

const itemsText = (items: string, extra?: string | null) => {
  const list = parseJson<{ text?: string; ticked?: boolean }[]>(items, []);
  const rows = (Array.isArray(list) ? list : []).map((i) => `${i.ticked ? "✓" : "✗ Not ticked:"} ${i.text ?? ""}`);
  return [...rows, extra ? `Note: ${extra}` : ""].filter(Boolean).join("\n");
};

/** The case for a booking id or a payment id; null when it's neither. `tz`: the admin's time zone, for the words. */
export async function caseFile(id: string, tz: string): Promise<CaseFile | null> {
  let booking = await getBooking(id) ?? null;
  let payment: Payment | null = booking?.payment_id ? (await getPayment(booking.payment_id) ?? null) : null;
  if (!booking) {
    payment = await getPayment(id) ?? null;
    if (!payment || payment.kind === "settle") return null;
    if (payment.kind === "live") booking = await getBooking(payment.ref_id) ?? null;
  }
  const learnerId = booking?.user_id ?? payment!.user_id;
  const artistId = booking?.expert_id ?? payment!.expert_id;
  const kind = booking ? "live" : "video";
  const t = (iso: string) =>
    formatInZone(iso, tz, { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  const look = !booking && payment ? await one<{ id: string; title: string }>("SELECT id, title FROM looks WHERE id = ?", payment.ref_id) : undefined;
  const learner = await party(learnerId, "learner", payment?.id ?? null);
  const artist = await party(artistId, "artist", payment?.id ?? null);
  const title = booking ? `Live session: ${artist.name} with ${learner.name}` : `Tutorial: “${look?.title ?? "deleted"}” bought by ${learner.name}`;
  const status = booking
    ? bookingLabel(booking)
    : payment!.status === "refunded"
      ? "Refunded in full"
      : payment!.refunded_cents > 0
        ? `${formatUsd(payment!.refunded_cents)} refunded`
        : payment!.status === "paid"
          ? "Paid"
          : payment!.status;

  // --- Money ---
  const money: [string, string][] = [];
  if (payment) {
    // What Stripe's fee is paid from: all the learner paid, less the fees, the GST/HST and the artist's share.
    const card = payment.total_cents - payment.tax_cents - payment.tax_artist_cents - payment.user_fee_cents - payment.expert_fee_cents - payment.expert_net_cents;
    const kept = (await one<{ c: number | null }>("SELECT SUM(amount_cents) AS c FROM ledger WHERE payment_id = ? AND type IN ('earning','reversal')", payment.id))?.c;
    money.push(
      ["Order number", `${orderNumber(payment.id)} (payment ${payment.id})`],
      ["Artist’s price", formatUsd(payment.price_cents)],
      ["Learner paid", formatUsd(payment.total_cents)],
      ["Card processing (Stripe)", formatUsd(Math.max(0, card))],
      ...(payment.tax_cents - payment.ptax_cents > 0 ? [[`GST/HST for Blurbule${payment.tax_province ? `, ${taxLabel(payment.tax_province)}` : ""}`, formatUsd(payment.tax_cents - payment.ptax_cents)] as [string, string]] : []),
      // The province's own: QST, PST or RST (sales-tax.PROVINCIAL_TAX).
      ...(payment.ptax_cents > 0 && payment.tax_province ? [[`${provincialLabel(payment.tax_province, payment.ptax_name)} for the province`, formatUsd(payment.ptax_cents)] as [string, string]] : []),
      ["Artist’s share", formatUsd(payment.expert_net_cents)],
      // A registered artist's own, added on top of their price and passed to them (option B).
      ...(payment.tax_artist_cents > 0 ? [["Artist’s own GST/HST, passed to them", formatUsd(payment.tax_artist_cents)] as [string, string]] : []),
      ["Artist keeps now", kept === null || kept === undefined ? "Nothing yet" : formatUsd(kept)],
      ["Refunded", payment.refunded_cents ? formatUsd(payment.refunded_cents) : "Nothing"],
      ["Payment status", `${PAYMENT_WORDS[payment.status] ?? payment.status}${payment.provider === "test" ? " (test mode)" : ""}`],
    );
    if (payment.provider_ref) money.push(["Stripe reference", payment.provider_ref]);
    const charges = await all<{ amount_cents: number; memo: string }>("SELECT amount_cents, memo FROM ledger WHERE payment_id = ? AND type = 'charge'", payment.id);
    for (const c of charges) money.push(["Artist charged", `${formatUsd(-c.amount_cents)}: ${c.memo}`]);
    if (payment.payout_id) {
      const po = await one<{ amount_cents: number; fee_cents: number | null; status: string; sent_at: string | null; currency: string; received_amount: number | null; rate: number | null }>(
        "SELECT amount_cents, fee_cents, status, sent_at, currency, received_amount, rate FROM payouts WHERE id = ?",
        payment.payout_id,
      );
      // Changed into the account's own currency (2026-12-15): what arrived, at Wise's rate.
      const local = po && po.currency !== "USD" && po.received_amount !== null
        ? ` (${formatMoney(po.currency, po.received_amount)} after Wise’s fee${po.rate ? `, at ${rateWords(po.currency, po.rate)}` : ""})`
        : "";
      if (po) money.push(["Paid out to the artist", `${formatUsd(po.amount_cents)} by Wise${local}, ${PAYOUT_WORDS[po.status] ?? po.status}${po.sent_at ? `, ${t(po.sent_at)}` : ""}`]);
    }
  }

  // --- Joining the room: when it was meant to start, and when each of them came in (lib/room-attendance.ts) ---
  const joining: [string, string][] = [];
  if (booking) {
    const clock = (iso: string) => formatInZone(iso, tz, { hour: "numeric", minute: "2-digit", timeZoneName: "short" });
    const end = sessionEnd(booking);
    joining.push(
      ["Meant to start", t(booking.starts_at)],
      ["Meant to end", `${clock(booking.ends_at)}${Date.parse(end) > Date.parse(booking.ends_at) + 60_000 ? `, ran over to ${clock(end)}` : ""}`],
    );
    if (meantToHappen(booking)) {
      const a = (await attendanceOf([booking])).get(booking.id)!;
      const rows = (who: string, s: SideAttendance) => {
        joining.push([
          `${who} joined`,
          s.first ? `${clock(s.first)}, ${fromStartWords(minutesFromStart(booking!, s.first))}` : pastGrace(booking!) ? "Didn’t join" : "Not yet",
        ]);
        if (s.again.length) joining.push([`${who} came back`, s.again.map((at) => `${clock(at)} (${fromStartWords(minutesFromStart(booking!, at))})`).join(", ")]);
        if (s.first && s.last) joining.push([`${who} last in the room`, clock(s.last)]);
        if (s.refused.length) {
          joining.push([`${who} tried to join after it closed to them`, s.refused.map((r) => `${clock(r.at)} (${fromStartWords(minutesFromStart(booking!, r.at))})`).join(", ")]);
        }
      };
      rows("Artist", a.artist);
      rows("Learner", a.learner);
    }
  }

  // --- What was agreed ---
  const agreement: [string, string][] = [];
  if (booking) {
    const booked = await one<{ ip: string | null; user_agent: string | null }>(
      "SELECT ip, user_agent FROM events WHERE subject = 'booking' AND subject_id = ? AND kind = 'booked' ORDER BY created_at LIMIT 1",
      booking.id,
    );
    agreement.push(
      ["Cancellation rules", booking.policy_accepted_at ? `Version ${booking.policy_version ?? "?"}, agreed ${t(booking.policy_accepted_at)}` : "Not recorded (booked before 2026-12-12)"],
      ["Recording", booking.recording_consent ? "The learner agreed to it" : "Not agreed"],
      ["Learner’s time zone", booking.learner_timezone ? zoneLabel(booking.learner_timezone) : "Not recorded"],
      ["Artist’s time zone", booking.artist_timezone ? zoneLabel(booking.artist_timezone) : "Not recorded"],
      ["Booked from", booked?.ip ? `${booked.ip}${booked.user_agent ? `, ${booked.user_agent}` : ""}` : "Not recorded"],
      ["Length", lengthWords(booking.minutes)],
    );
  } else if (payment) {
    agreement.push(
      ["Watch straight away", payment.instant_access_at ? `Asked for it ${t(payment.instant_access_at)}, so no change-of-mind refund` : "Not asked"],
    );
  }

  // --- Evidence: checklists, reports, fixes ---
  const evidence: CaseFile["evidence"] = [];
  if (booking) {
    for (const c of await all<{ kind: string; items: string; note: string | null; created_at: string }>(
      "SELECT kind, items, note, created_at FROM checklists WHERE booking_id = ? ORDER BY created_at",
      booking.id,
    )) {
      evidence.push({ title: c.kind === "session_before" ? "Artist’s before-session checklist" : "Artist’s after-session checklist", body: itemsText(c.items, c.note), at: c.created_at });
    }
  }
  if (payment && look) {
    // The artist's checklist for the video this learner bought, ticked before it went up (lib/admin-checklists.ts).
    const lv = await one<{ video_file: string | null; published_at: string | null; video_at: string | null }>(
      "SELECT l.video_file, l.published_at, (SELECT f.created_at FROM files f WHERE f.id = l.video_file) AS video_at FROM looks l WHERE l.id = ?",
      look.id,
    );
    const { tick, bought } = lv ? await saleTutorialTick({ id: look.id, ...lv }, payment) : { tick: null, bought: null };
    evidence.push(
      tick
        ? { title: "Artist’s checklist for this video", body: itemsText(tick.items, tick.note), at: tick.created_at }
        : {
            title: "Artist’s checklist for this video",
            body: !bought && !lv?.video_file ? "Not completed: there’s no video yet." : "Not completed: the video was uploaded before checklists began, and its checklist hasn’t been completed since.",
          },
    );
    // Each change the artist made to the tutorial after this learner paid, ticked off before it was saved (the user,
    // 2026-12-15; lib/checklists.ts).
    if (payment.paid_at) {
      for (const c of await all<{ items: string; note: string | null; created_at: string }>(
        "SELECT items, note, created_at FROM checklists WHERE kind = 'tutorial_edit' AND look_id = ? AND created_at > ? ORDER BY created_at LIMIT 20",
        look.id, payment.paid_at,
      )) {
        evidence.push({ title: `Artist’s checklist for a change: ${c.note ?? "the tutorial"}`, body: itemsText(c.items, null), at: c.created_at });
      }
    }
  }
  if (payment) {
    const lc = await one<{ items: string; note: string | null; created_at: string }>("SELECT items, note, created_at FROM learner_checks WHERE payment_id = ?", payment.id);
    if (lc) evidence.push({ title: "Learner’s checklist", body: itemsText(lc.items, lc.note), at: lc.created_at });
    const pr = await one<{ reason: string; details: string; status: string; outcome: string | null; fault: string | null; note: string | null; created_at: string }>(
      "SELECT reason, details, status, outcome, fault, note, created_at FROM problem_reports WHERE payment_id = ?",
      payment.id,
    );
    if (pr) {
      evidence.push({
        title: `Problem report: ${problemReasonLabel(payment.kind === "live" ? "live" : "video", pr.reason)}`,
        body: [pr.details, pr.status === "resolved" ? `Decided: ${pr.outcome === "refunded" ? "refunded" : "artist paid"}${pr.fault ? `, ${FAULT_WORDS[pr.fault] ?? `${pr.fault}’s fault`}` : ""}${pr.note ? `. ${pr.note}` : ""}` : "Open"].filter(Boolean).join("\n"),
        at: pr.created_at,
      });
    }
    for (const f of await all<{ note: string; ready_note: string | null; outcome: string | null; asked_at: string }>(
      "SELECT note, ready_note, outcome, asked_at FROM fix_requests WHERE payment_id = ? ORDER BY asked_at",
      payment.id,
    )) {
      evidence.push({ title: "Fix asked of the artist", body: [f.note, f.ready_note ? `Artist: ${f.ready_note}` : "", f.outcome ? `Outcome: ${f.outcome.replace("_", " ")}` : "Waiting"].filter(Boolean).join("\n"), at: f.asked_at });
    }
  }
  const reminders: CaseFile["reminders"] = (await all<{
    kind: string; step: string; user_id: string; deadline: string | null; created_at: string;
    subject: string | null; status: string | null; provider: string | null; provider_id: string | null; body: string | null;
  }>(
    `SELECT r.kind, r.step, r.user_id, r.deadline, r.created_at, e.subject, e.status, e.provider, e.provider_id, e.body
       FROM reminders r LEFT JOIN email_log e ON e.reminder_id = r.id
      WHERE r.ref_id IN (?, ?) AND r.user_id IN (?, ?, 'team') ORDER BY r.created_at LIMIT 60`,
    booking?.id ?? "", payment?.id ?? "", learnerId, artistId,
  )).map((r) => ({
    at: r.created_at,
    to: r.user_id === "team" ? "team" : r.user_id === learnerId ? "learner" : "artist",
    kind: r.kind,
    what: reminderWords(r.kind, r.step),
    deadline: r.deadline,
    subject: r.subject,
    status: r.status,
    provider: r.provider,
    providerId: r.provider_id,
    body: r.body,
  }));
  const recordings = booking ? await all<{ file_id: string; created_at: string }>("SELECT file_id, created_at FROM recordings WHERE booking_id = ? ORDER BY created_at", booking.id) : [];
  const video =
    payment && look
      ? { ...(await boughtVideo(look.id, payment)), byFix: !!await one("SELECT 1 FROM fix_requests WHERE payment_id = ? AND new_video = 1 AND ready_at IS NOT NULL", payment.id) }
      : null;

  // --- Timeline ---
  const tl: TimelineEntry[] = [];
  const whoOf = (actor: string | null): Who => (!actor ? "site" : actor === learnerId ? "learner" : actor === artistId ? "artist" : "team");
  const subjects: [string, string][] = [];
  if (booking) subjects.push(["booking", booking.id]);
  if (payment) subjects.push(["payment", payment.id]);
  // Recordings the events already say were saved, with how long they are: not listed again from the recordings.
  const savedFiles = new Set<string>();
  // Who has come into the room so far, as the events go by: a later entry is a rejoin.
  const cameIn = new Set<string>();
  for (const [s, sid] of subjects) {
    for (const e of await all<{ kind: string; actor_id: string | null; detail: string | null; ip: string | null; created_at: string }>(
      "SELECT kind, actor_id, detail, ip, created_at FROM events WHERE subject = ? AND subject_id = ? ORDER BY created_at",
      s, sid,
    )) {
      const d = parseJson<Record<string, unknown>>(e.detail, {});
      if (e.kind === "recording_saved" && typeof d.file_id === "string") savedFiles.add(d.file_id);
      // Coming into the room, or trying to: how far from the start, and whether they'd been in before (a rejoin).
      if (booking && s === "booking" && /^(artist|learner)_join(ed|_refused)$/.test(e.kind)) {
        if (typeof d.minutes !== "number") d.minutes = minutesFromStart(booking, e.created_at);
        if (e.actor_id && e.kind.endsWith("_joined")) {
          d.again = cameIn.has(e.kind);
          cameIn.add(e.kind);
        }
      }
      const w = eventWords(e.kind, d, t);
      tl.push({ at: e.created_at, who: whoOf(e.actor_id), ...w, detail: [w.detail, e.ip && e.ip !== "local" ? `From ${e.ip}.` : ""].filter(Boolean).join(" ") || undefined });
    }
  }
  const start = booking?.created_at ?? payment!.created_at;
  if (booking) {
    tl.push({ at: booking.created_at, who: "learner", title: "Chose the time and opened checkout" });
    if (booking.requested_at) tl.push({ at: booking.requested_at, who: "learner", title: "Paid: card reserved, waiting for the artist to confirm" });
    const logged = reminders.some((r) => r.what.startsWith("Session"));
    if (booking.reminded_3d_at && !logged) tl.push({ at: booking.reminded_3d_at, who: "site", title: "Reminder sent to both (3 days before)" });
    if (booking.reminded_1d_at && !logged) tl.push({ at: booking.reminded_1d_at, who: "site", title: "Reminder sent to both (1 day before)" });
    for (const r of recordings) if (!savedFiles.has(r.file_id)) tl.push({ at: r.created_at, who: "site", title: "Recording saved" });
  } else if (payment) {
    tl.push({ at: payment.created_at, who: "learner", title: "Opened checkout" });
  }
  if (payment?.paid_at) tl.push({ at: payment.paid_at, who: booking ? "artist" : "learner", title: booking ? "Card charged (the artist confirmed)" : "Paid", tone: "good" });
  if (payment?.released_at) tl.push({ at: payment.released_at, who: "site", title: "Card reservation released, nothing charged" });
  for (const e of evidence) if (e.at) tl.push({ at: e.at, who: e.title.startsWith("Learner") || e.title.startsWith("Problem") ? "learner" : e.title.startsWith("Fix") ? "team" : "artist", title: e.title });
  if (payment) {
    for (const r of await all<{ amount_cents: number; reason: string; admin_id: string | null; created_at: string; provider_ref: string | null }>(
      "SELECT amount_cents, reason, admin_id, created_at, provider_ref FROM refunds WHERE payment_id = ? ORDER BY created_at",
      payment.id,
    )) {
      // Stripe's own reference for it, from 2026-12-15 (payments.refundAtStripe), to find it on Stripe's dashboard.
      const detail = r.provider_ref ? `${r.reason}. Stripe refund ${r.provider_ref}` : r.reason;
      tl.push({ at: r.created_at, who: r.admin_id ? "team" : "site", title: `Refunded ${formatUsd(r.amount_cents)}`, detail, tone: "bad" });
    }
    for (const c of await all<{ amount_cents: number; memo: string; created_at: string }>("SELECT amount_cents, memo, created_at FROM ledger WHERE payment_id = ? AND type = 'charge'", payment.id)) {
      tl.push({ at: c.created_at, who: "site", title: `Artist charged ${formatUsd(-c.amount_cents)}`, detail: c.memo });
    }
    for (const d of await all<{ reason: string | null; status: string; ruling: string | null; ruled_at: string | null; created_at: string; amount_cents: number }>(
      "SELECT reason, status, ruling, ruled_at, created_at, amount_cents FROM disputes WHERE payment_id = ? ORDER BY created_at",
      payment.id,
    )) {
      tl.push({ at: d.created_at, who: "learner", title: `Bank dispute opened (${formatUsd(d.amount_cents)})`, detail: `${bankReasonWords(d.reason)}; now ${d.status.replaceAll("_", " ")}`, tone: "bad" });
      if (d.ruled_at) tl.push({ at: d.ruled_at, who: "team", title: `Ruled on the dispute: ${d.ruling === "learner" ? "the learner’s fault" : d.ruling === "artist" ? "the artist’s fault" : "our mistake (Blurbule pays)"}` });
    }
  }
  // What each was told: notifications, and the emails sent to either of them since it started.
  const ids = [booking?.id ?? "", payment?.id ?? ""];
  for (const n of await all<{ user_id: string; kind: string; title: string | null; created_at: string }>(
    booking
      ? "SELECT user_id, kind, title, created_at FROM notifications WHERE booking_id = ?"
      : "SELECT user_id, kind, title, created_at FROM notifications WHERE look_id = ? AND user_id IN (?, ?) AND created_at >= ?",
    ...(booking ? [booking.id] : [look?.id ?? "", learnerId, artistId, start]),
  )) {
    tl.push({ at: n.created_at, who: "site", title: `Told the ${n.user_id === learnerId ? "learner" : "artist"}: ${n.title ?? n.kind.replaceAll("_", " ")}` });
  }
  // With the reminders emailed to our team about it (lib/team-reminders.ts): kept with no account, as "team".
  for (const m of await all<{ user_id: string | null; subject: string; status: string; reminder_id: string | null; created_at: string; to_team: number | null }>(
    `SELECT e.user_id, e.subject, e.status, e.reminder_id, e.created_at, r.user_id = 'team' AS to_team
       FROM email_log e LEFT JOIN reminders r ON r.id = e.reminder_id
      WHERE (e.user_id IN (?, ?) OR r.user_id = 'team') AND e.ref_id IN (?, ?)
      ORDER BY e.created_at LIMIT 80`,
    learnerId, artistId, booking?.id ?? "", payment?.id ?? "",
  )) {
    const to = m.to_team ? "our team" : m.user_id === learnerId ? "the learner" : "the artist";
    tl.push({
      at: m.created_at,
      who: "site",
      title: `${m.reminder_id ? "Reminder emailed" : "Email"} to ${to}: “${m.subject}”${m.status === "sent" ? "" : ` (${m.status.replace("_", " ")})`}`,
    });
  }
  // By our team, or by the site carrying out their decision (admin_id empty: getting back what a dispute cost, say).
  for (const a of await all<{ summary: string; created_at: string; admin_id: string | null }>(
    "SELECT summary, created_at, admin_id FROM admin_log WHERE target_id IN (?, ?) AND action != 'case_note' ORDER BY created_at",
    ids[0], ids[1],
  )) {
    tl.push({ at: a.created_at, who: a.admin_id ? "team" : "site", title: a.summary });
  }
  for (const z of await all<{ actor_id: string; detail: string | null; created_at: string }>(
    "SELECT actor_id, detail, created_at FROM events WHERE subject = 'user' AND kind = 'timezone_confirmed' AND subject_id IN (?, ?) AND created_at >= ?",
    learnerId, artistId, start,
  )) {
    const w = eventWords("timezone_confirmed", parseJson<Record<string, unknown>>(z.detail, {}), t);
    tl.push({ at: z.created_at, who: whoOf(z.actor_id), ...w });
  }
  tl.sort((a, b) => a.at.localeCompare(b.at));

  const open = {
    reports: payment ? Number(!!await one("SELECT 1 FROM problem_reports WHERE payment_id = ? AND status = 'open'", payment.id)) : 0,
    disputes: payment ? Number((await one<{ n: number }>("SELECT COUNT(*) AS n FROM disputes WHERE payment_id = ? AND outcome IS NULL", payment.id))?.n ?? 0) : 0,
  };
  return { booking, payment, kind, title, status, learner, artist, money, joining, agreement, evidence, reminders, recordings, video, timeline: tl, open };
}
