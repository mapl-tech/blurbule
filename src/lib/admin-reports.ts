import "server-only";
import { all, one } from "./db";
import { formatUsd, paidPercent, processingFee } from "./money";
import { provincialLabel, taxLabel } from "./sales-tax";
import { artistShareLeft, feeTax, getPayment, type Payment } from "./payments";
import { party, type Party } from "./case-file";
import { verifiedBadgeState, type BadgeState } from "./admin-checklists";
import { problemReasonLabel } from "./problem-reasons";
import { REPORT_REASONS, type ReportReason } from "./report-reasons";
import { CONTENT_DISPUTED_SQL, CONTENT_MOVED_SQL, CONTENT_REFUNDED_SQL, PROBLEM_DISPUTED_SQL, PROBLEM_MOVED_SQL, PROBLEM_REFUNDED_SQL } from "./report-moved";
import type { ListingChoice } from "@/components/admin/PersonActions";
import { REMOVE_FOR_EVERYONE } from "./listing-choices";
import { lookRemovableSql } from "./studio";

// ---------------------------------------------------------------------------------------------
// The Reports tab (the user, 2026-12-12: "rename the 'looks' tab 'reports', put the newest reports first … this should
// have the artist info, learner info, how much was paid and breakdown, details of what was wrong, and action items like
// to hide video, delete video, issue refund, charge to artist calculated based on our refund doc"). Both kinds of report
// in one list, newest first: a learner's problem report on something they paid for (lib/problem-reports.ts), and a
// report sent with "Report it" about a look or an artist (lib/moderation.ts), which anyone signed in can send. Refunds
// are only offered when the person reporting paid (the user's answer: "refund decisions not available for people who
// didnt pay").
// ---------------------------------------------------------------------------------------------

/** What a refund can cost the artist, as payments.staffRefund works it out (the refund doc's rules). */
export type RefundLimits = {
  /** What's left to give back to the learner. */
  left: number;
  /** What the learner paid in all. */
  total: number;
  /** The most the artist can pay: what's left of their share, or what they were sent once they've been paid. */
  most: number;
  /** Stripe's fee on the payment: the artist pays it too when it's their fault and everything goes back. */
  fee: number;
  /** The GST/HST on that fee, for an artist who lives in Canada (payments.chargeArtistFee), else 0. */
  feeGst: number;
  /** The artist has been paid for it already, so what they pay is charged to their card (or off their next payouts). */
  sent: boolean;
};

/** The Wise payout the artist's share went into, if it did (payouts.ts marks the sale 'wise:<payout id>'). */
async function payoutOf(p: Payment) {
  return p.transfer_ref?.startsWith("wise:")
    ? await one<{ sent_at: string | null; status: string }>("SELECT sent_at, status FROM payouts WHERE id = ?", p.transfer_ref.slice(5))
    : undefined;
}

/**
 * Whether the artist's share counts as sent, as staffRefund counts it: it went to what they owed, or out in a payout Wise
 * has accepted. One that hasn't gone through yet (it failed on our side, or waits on a bank dispute) is stopped when the
 * artist pays part of a refund, so that part is kept back from it rather than charged to them.
 */
async function shareSent(p: Payment) {
  if (!p.transfer_ref || p.transfer_ref === "none") return false;
  if (!p.transfer_ref.startsWith("wise:")) return true;
  const po = await payoutOf(p);
  return !po || po.status === "sent" || po.status === "paid";
}

/** The same numbers staffRefund uses, so what the form shows is what happens. */
export async function refundLimits(p: Payment): Promise<RefundLimits> {
  const sent = await shareSent(p);
  const taken = (await one<{ c: number }>("SELECT COALESCE(SUM(artist_cents), 0) AS c FROM refunds WHERE payment_id = ?", p.id))!.c;
  return {
    left: p.status === "paid" ? Math.max(0, p.total_cents - p.refunded_cents) : 0,
    total: p.total_cents,
    // Once sent: what they were sent, less what earlier refunds took back (as staffRefund counts it).
    most: sent ? Math.max(0, p.expert_net_cents + p.tax_artist_cents - (p.expert_tax_cents ?? 0) - taken) : await artistShareLeft(p),
    fee: processingFee(p.total_cents),
    feeGst: await feeTax(p.expert_id, processingFee(p.total_cents)),
    sent,
  };
}

export type PaidFacts = {
  id: string;
  paidAt: string;
  /** The breakdown, top to bottom: what the learner paid, what the artist gets, what Blurbule and Stripe keep. */
  rows: { label: string; value: string; strong?: boolean }[];
  refunded: number;
  /** Where the artist's share stands: on hold, due on a date, sent. */
  artistPay: string;
  limits: RefundLimits;
  kind: "video" | "live";
};

/** The reporter's payment, as our team needs to see it. */
async function paidFacts(p: Payment, openProblem: boolean, tz: string): Promise<PaidFacts> {
  const learnerCard = Math.max(0, p.total_cents - p.tax_cents - p.tax_artist_cents - p.price_cents - p.user_fee_cents);
  const artistCard = Math.max(0, p.price_cents - p.expert_fee_cents - p.expert_net_cents);
  const rows = [
    { label: "Artist’s price", value: formatUsd(p.price_cents) },
    { label: `Added to the artist’s price (${paidPercent(p.user_fee_cents, p.price_cents)}%)`, value: formatUsd(p.user_fee_cents) },
    // All of the card fee the learner's since 2026-12-31; a sale before it was split, half each, and keeps that split.
    { label: artistCard > 0 ? "Card processing, learner’s half" : "Card processing fee", value: formatUsd(learnerCard) },
    // A registered artist's own GST/HST on their price (option B), and Blurbule's, for a learner in Canada.
    ...(p.tax_artist_cents > 0 ? [{ label: "Artist’s own GST/HST added", value: formatUsd(p.tax_artist_cents) }] : []),
    ...(p.tax_cents - p.ptax_cents > 0 ? [{ label: `${p.tax_province ? taxLabel(p.tax_province) : "GST/HST"} added, for Blurbule`, value: formatUsd(p.tax_cents - p.ptax_cents) }] : []),
    // The province's own: QST, PST or RST (sales-tax.PROVINCIAL_TAX), collected by Blurbule for the province.
    ...(p.ptax_cents > 0 && p.tax_province ? [{ label: `${provincialLabel(p.tax_province, p.ptax_name)} added, for the province`, value: formatUsd(p.ptax_cents) }] : []),
    { label: "Learner paid", value: formatUsd(p.total_cents), strong: true },
    { label: `Platform fee taken off (${paidPercent(p.expert_fee_cents, p.price_cents)}%)`, value: `−${formatUsd(p.expert_fee_cents)}` },
    ...(artistCard > 0 ? [{ label: "Card processing, artist’s half", value: `−${formatUsd(artistCard)}` }] : []),
    { label: "Artist’s share", value: formatUsd(p.expert_net_cents), strong: true },
    ...(p.tax_artist_cents > 0 ? [{ label: "Plus their own GST/HST, passed to them", value: formatUsd(p.tax_artist_cents) }] : []),
    { label: "Blurbule keeps (what was added and the platform fee)", value: formatUsd(p.user_fee_cents + p.expert_fee_cents) },
    { label: "Card processing, for Stripe’s fees", value: formatUsd(learnerCard + artistCard) },
  ];
  let artistPay: string;
  if (p.transfer_ref === "given-up") {
    artistPay = "Given up by the artist when they left: less than Wise’s fee to send";
  } else   if (p.transfer_ref === "debt") {
    artistPay = "Went to what the artist owed Blurbule";
  } else if (p.transfer_ref && p.transfer_ref !== "none") {
    const po = await payoutOf(p);
    if (po?.status === "sending") artistPay = "Being sent to the artist by Wise";
    else if (po && po.status !== "sent" && po.status !== "paid") artistPay = "Not sent yet: its payout hasn’t gone through";
    else artistPay = po?.sent_at ? `Sent to the artist ${shortDay(po.sent_at, tz)} by Wise` : "Sent to the artist";
  } else if (p.transfer_ref === "none") {
    artistPay = "Not sent: refunded";
  } else if (openProblem) {
    artistPay = "On hold until you decide";
  } else {
    const due = (await one<{ at: string | null }>("SELECT MAX(available_at) AS at FROM ledger WHERE payment_id = ? AND type = 'earning'", p.id))?.at;
    artistPay = due && due > new Date().toISOString() ? `Due to be sent ${shortDay(due, tz)}` : "Waiting to be sent";
  }
  return { id: p.id, paidAt: p.paid_at!, rows, refunded: p.refunded_cents, artistPay, limits: await refundLimits(p), kind: p.kind === "live" ? "live" : "video" };
}

const shortDay = (iso: string, timeZone: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone });

type LookRow = {
  id: string; title: string; status: string; removed_at: string | null; hidden_at: string | null; held_at: string | null; left_at: string | null; buyers: number;
  video_file: string | null; review_status: string; deleted_at: string | null; unpaid_at: string | null;
  /** It can be removed for everyone (lib/legal-removal.ts). */
  removable: number;
};

/** Where a tutorial stands now, in a few words. */
function lookState(l: LookRow | undefined) {
  if (!l) return "Deleted";
  if (l.left_at) return "The artist left: off sale";
  if (l.deleted_at) return "Deleted by the artist: buyers keep it";
  if (l.removed_at) return "Taken down";
  if (l.held_at) return "Off sale until it’s fixed";
  if (l.hidden_at) return "Hidden";
  if (l.unpaid_at) return "Hidden: look spots unpaid";
  return l.status === "published" ? "On sale" : "Not published";
}

/** What our team can do to the tutorial now (lib/admin-moderate.ts, lib/moderation.ts, lib/look-hold.ts). */
function videoChoices(l: LookRow | undefined): ListingChoice[] {
  return l ? [...ownVideoChoices(l), ...(l.removable ? [REMOVE_FOR_EVERYONE] : [])] : [];
}

function ownVideoChoices(l: LookRow): ListingChoice[] {
  if (l.left_at || l.deleted_at) return [];
  const del: ListingChoice[] = l.buyers
    ? []
    : [{ value: "delete", label: "Delete the video" }];
  const down: ListingChoice = { value: "takedown", label: `Take it down for good (${l.buyers === 1 ? "its buyer keeps it" : `its ${l.buyers} buyers keep it`})` };
  if (l.removed_at) return [{ value: "putback", label: "Put it back on sale" }];
  if (l.held_at) return [{ value: "unhold", label: "Back on sale (fix checked)" }, l.buyers ? down : del[0]].filter(Boolean) as ListingChoice[];
  if (l.hidden_at) return [{ value: "show", label: "Show it again" }, ...(l.buyers ? [down] : del)];
  if (l.status === "published") return [{ value: "hide", label: "Hide the video" }, { value: "hold", label: "Off sale until it’s fixed" }, ...(l.buyers ? [down] : del)];
  return del;
}

const lookRow = async (id: string | null) =>
  id
    ? await one<LookRow>(
        `SELECT l.id, l.title, l.status, l.removed_at, l.hidden_at, l.held_at, l.left_at, l.deleted_at, l.unpaid_at, l.video_file, l.review_status,
                (SELECT COUNT(*) FROM purchases p WHERE p.look_id = l.id) AS buyers, ${lookRemovableSql("l.id")} AS removable
           FROM looks l WHERE l.id = ?`,
        id,
      )
    : undefined;

/** Reports still open about a tutorial (both kinds) or an artist's page, leaving out the one being shown. */
async function openAbout(lookId: string | null, artistId: string, except: { problem?: string; content?: string }) {
  const contents = (await one<{ n: number }>(
    "SELECT COUNT(*) AS n FROM reports WHERE status = 'open' AND id IS NOT ? AND artist_id = ? AND look_id IS ?",
    except.content ?? null, artistId, lookId,
  ))!.n;
  const problems = lookId
    ? (await one<{ n: number }>(
        `SELECT COUNT(*) AS n FROM problem_reports r JOIN payments p ON p.id = r.payment_id
          WHERE r.status = 'open' AND r.id IS NOT ? AND p.kind = 'video' AND p.ref_id = ?`,
        except.problem ?? null, lookId,
      ))!.n
    : 0;
  return contents + problems;
}

export type ReportItem = {
  type: "problem" | "content";
  id: string;
  createdAt: string;
  open: boolean;
  /** What was wrong, in the reporter's choice of words, then what they wrote. */
  reason: string;
  details: string;
  about: {
    kind: "tutorial" | "live" | "artist";
    lookId: string | null;
    href: string | null;
    title: string;
    /** Where the tutorial stands now, or the artist's page. */
    state: string | null;
    videoChoices: ListingChoice[];
    /** Hidden from learners (an artist reported). */
    artistHidden: boolean;
    /** Whether the tutorial was awarded the Verified badge, now (null for a live session or an artist). */
    badge: BadgeState | null;
  };
  artist: Party;
  /** Who reported it: null when their account is gone. */
  reporter: Party | null;
  /** What the reporter paid for it, if they did. */
  paid: PaidFacts | null;
  /**
   * A problem report's progress: being looked into, the artist fixing it, their fix to check, or their fix time over with
   * no fix (ours to decide: the site doesn't, the user, 2026-12-13).
   */
  stage: "looking" | "fixing" | "checking" | "missed" | null;
  fix: { note: string; dueAt: string; readyAt: string | null; readyNote: string | null; newVideo: boolean } | null;
  /** How it ended, once decided. */
  decided: { text: string; by: string | null; at: string; note: string | null } | null;
  /** Other reports still open about the same look or artist. */
  othersOpen: number;
};

const FAULT_WORDS: Record<string, string> = { artist: "the artist pays", blurbule: "Blurbule pays (our mistake)", nobody: "Blurbule pays (nobody’s fault)" };

type ProblemRow = {
  id: string; payment_id: string; user_id: string; reason: string; details: string; status: string; outcome: string | null; fault: string | null;
  note: string | null; created_at: string; resolved_at: string | null; decided_by: string | null;
  fix_note: string | null; fix_due_at: string | null; fix_ready_at: string | null; fix_ready_note: string | null; fix_new_video: number | null;
  fix_closed_at: string | null; fix_outcome: string | null;
};
type ContentRow = {
  id: string; reporter_id: string | null; reporter_gone: number; artist_id: string; look_id: string | null; reason: ReportReason; details: string; status: string;
  created_at: string; handled_at: string | null; handled_by: string | null; artist_hidden: string | null;
};

/** How many reports are on the Cases tab now, under Bank disputes and under Refunds. */
export async function movedReports() {
  return (await one<{ disputes: number; refunds: number }>(
    `SELECT (SELECT COUNT(*) FROM problem_reports r WHERE ${PROBLEM_DISPUTED_SQL("r")})
          + (SELECT COUNT(*) FROM reports r WHERE ${CONTENT_DISPUTED_SQL("r")}) AS disputes,
            (SELECT COUNT(*) FROM problem_reports r WHERE NOT ${PROBLEM_DISPUTED_SQL("r")} AND ${PROBLEM_REFUNDED_SQL("r")})
          + (SELECT COUNT(*) FROM reports r WHERE NOT ${CONTENT_DISPUTED_SQL("r")} AND ${CONTENT_REFUNDED_SQL("r")}) AS refunds`,
  ))!;
}

/** Every report, newest first: `open` the ones waiting, or those decided (the latest `limit`). */
export async function reportItems(show: "open" | "decided" | "all", tz: string, limit = 60): Promise<ReportItem[]> {
  const where = show === "open" ? "= 'open'" : show === "decided" ? "!= 'open'" : "IS NOT NULL";
  const problems = await all<ProblemRow>(
    `SELECT r.id, r.payment_id, r.user_id, r.reason, r.details, r.status, r.outcome, r.fault, r.note, r.created_at, r.resolved_at,
            a.name AS decided_by, f.note AS fix_note, f.due_at AS fix_due_at, f.ready_at AS fix_ready_at, f.ready_note AS fix_ready_note, f.new_video AS fix_new_video,
            f.closed_at AS fix_closed_at, f.outcome AS fix_outcome
       FROM problem_reports r LEFT JOIN users a ON a.id = r.resolved_by
       LEFT JOIN fix_requests f ON f.id = (SELECT id FROM fix_requests WHERE report_id = r.id ORDER BY asked_at DESC LIMIT 1)
      WHERE r.status ${where} AND NOT ${PROBLEM_MOVED_SQL("r")} ORDER BY r.created_at DESC LIMIT ?`,
    limit,
  );
  const contents = await all<ContentRow>(
    `SELECT r.id, r.reporter_id, (rp.id IS NULL OR rp.password_hash = 'deleted') AS reporter_gone, r.artist_id, r.look_id, r.reason, r.details, r.status,
            r.created_at, r.handled_at, h.name AS handled_by, e.hidden_at AS artist_hidden
       FROM reports r LEFT JOIN users rp ON rp.id = r.reporter_id LEFT JOIN users h ON h.id = r.handled_by
       LEFT JOIN expert_profiles e ON e.user_id = r.artist_id
      WHERE r.status ${where} AND NOT ${CONTENT_MOVED_SQL("r")} ORDER BY r.created_at DESC LIMIT ?`,
    limit,
  );

  const items: ReportItem[] = [];
  for (const r of problems) {
    const p = await getPayment(r.payment_id);
    if (!p) continue;
    const open = r.status === "open";
    const video = p.kind === "video";
    const look = video ? await lookRow(p.ref_id) : undefined;
    const startsAt = video ? undefined : (await one<{ starts_at: string }>("SELECT starts_at FROM bookings WHERE id = ?", p.ref_id))?.starts_at;
    const artist = await party(p.expert_id, "artist", null);
    items.push({
      type: "problem",
      id: r.id,
      createdAt: r.created_at,
      open,
      reason: problemReasonLabel(video ? "video" : "live", r.reason),
      details: r.details,
      about: {
        kind: video ? "tutorial" : "live",
        lookId: video ? p.ref_id : null,
        href: video ? (look ? `/looks/${p.ref_id}` : null) : `/sessions/${p.ref_id}`,
        title: video ? `“${look?.title ?? "A deleted tutorial"}”` : `Live session with ${artist.name}${startsAt ? `, ${shortDay(startsAt, tz)}` : ""}`,
        state: video ? lookState(look) : null,
        videoChoices: video ? videoChoices(look) : [],
        artistHidden: false,
        badge: video && look ? await verifiedBadgeState(look) : null,
      },
      artist,
      reporter: await party(r.user_id, "learner", p.id),
      paid: await paidFacts(p, open, tz),
      stage: !open ? null : r.fix_closed_at ? (r.fix_outcome === "missed" ? "missed" : "looking") : r.fix_ready_at ? "checking" : r.fix_due_at ? "fixing" : "looking",
      fix: r.fix_note ? { note: r.fix_note, dueAt: r.fix_due_at!, readyAt: r.fix_ready_at, readyNote: r.fix_ready_note, newVideo: !!r.fix_new_video } : null,
      decided: open
        ? null
        : {
            text: r.outcome === "paid" ? "Nothing refunded: the artist is paid" : `Refunded ${formatUsd(p.refunded_cents)}, ${FAULT_WORDS[r.fault ?? "nobody"] ?? "Blurbule pays"}`,
            by: r.decided_by,
            at: r.resolved_at ?? r.created_at,
            note: r.note,
          },
      othersOpen: open && video ? await openAbout(p.ref_id, p.expert_id, { problem: r.id }) : 0,
    });
  }

  for (const r of contents) {
    const open = r.status === "open";
    const look = await lookRow(r.look_id);
    const artist = await party(r.artist_id, "artist", null);
    // What the reporter paid for this tutorial, if anything: the payment their purchase stands on, else one not refunded,
    // else the latest. Not just the latest: one paid twice by mistake is later, and was refunded at once (payments.markPaid;
    // logic audit, 2026-12-18).
    const paidRow =
      r.look_id && r.reporter_id
        ? await one<{ id: string }>(
            `SELECT id FROM payments WHERE user_id = ? AND kind = 'video' AND ref_id = ? AND paid_at IS NOT NULL
              ORDER BY EXISTS (SELECT 1 FROM purchases pu WHERE pu.payment_id = payments.id) DESC, (status = 'paid') DESC, paid_at DESC LIMIT 1`,
            r.reporter_id, r.look_id,
          )
        : undefined;
    const p = paidRow ? await getPayment(paidRow.id) : undefined;
    const openProblem = p ? !!await one("SELECT 1 FROM problem_reports WHERE payment_id = ? AND status = 'open'", p.id) : false;
    const others = open ? await openAbout(r.look_id, r.artist_id, { content: r.id }) : 0;
    items.push({
      type: "content",
      id: r.id,
      createdAt: r.created_at,
      open,
      reason: REPORT_REASONS[r.reason]?.label ?? r.reason,
      details: r.details,
      about: r.look_id
        ? {
            kind: "tutorial",
            lookId: r.look_id,
            href: look ? `/looks/${r.look_id}` : null,
            title: `“${look?.title ?? "A deleted tutorial"}”`,
            state: lookState(look),
            videoChoices: videoChoices(look),
            artistHidden: false,
            badge: look ? await verifiedBadgeState(look) : null,
          }
        : {
            kind: "artist",
            lookId: null,
            href: `/experts/${r.artist_id}`,
            title: `${artist.name}’s artist page`,
            state: r.artist_hidden ? "Hidden from learners" : "On show",
            videoChoices: [],
            artistHidden: !!r.artist_hidden,
            badge: null,
          },
      artist,
      reporter: r.reporter_gone || !r.reporter_id ? null : await party(r.reporter_id, "learner", p?.id ?? null),
      paid: p ? await paidFacts(p, openProblem, tz) : null,
      stage: null,
      fix: null,
      decided: open
        ? null
        : { text: r.status === "dismissed" ? "Dismissed: nothing wrong" : "Dealt with", by: r.handled_by, at: r.handled_at ?? r.created_at, note: null },
      othersOpen: others,
    });
  }
  return items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0)).slice(0, limit);
}

/** The numbers across the top of the tab. */
export async function reportCounts() {
  // Not counting the ones on the Cases tab now.
  const open = (await one<{ problems: number; contents: number }>(
    `SELECT (SELECT COUNT(*) FROM problem_reports r WHERE r.status = 'open' AND NOT ${PROBLEM_MOVED_SQL("r")}) AS problems,
            (SELECT COUNT(*) FROM reports r WHERE r.status = 'open') AS contents`,
  ))!;
  const decided = (await one<{ problems: number; contents: number }>(
    `SELECT (SELECT COUNT(*) FROM problem_reports r WHERE r.status != 'open' AND NOT ${PROBLEM_MOVED_SQL("r")}) AS problems,
            (SELECT COUNT(*) FROM reports r WHERE r.status != 'open' AND NOT ${CONTENT_MOVED_SQL("r")}) AS contents`,
  ))!;
  // What's left to give back on the paid reports still open.
  const atStake = (await one<{ c: number }>(
    `SELECT COALESCE(SUM(p.total_cents - p.refunded_cents), 0) AS c FROM problem_reports r JOIN payments p ON p.id = r.payment_id
      WHERE r.status = 'open' AND NOT ${PROBLEM_MOVED_SQL("r")}`,
  ))!.c;
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const month = (await one<{ refunded: number; cents: number; paid: number; dismissed: number; dealt: number }>(
    `SELECT (SELECT COUNT(*) FROM problem_reports WHERE outcome = 'refunded' AND resolved_at > ?1) AS refunded,
            (SELECT COALESCE(SUM(p.refunded_cents), 0) FROM problem_reports r JOIN payments p ON p.id = r.payment_id WHERE r.outcome = 'refunded' AND r.resolved_at > ?1) AS cents,
            (SELECT COUNT(*) FROM problem_reports WHERE outcome = 'paid' AND resolved_at > ?1) AS paid,
            (SELECT COUNT(*) FROM reports WHERE status = 'dismissed' AND handled_at > ?1) AS dismissed,
            (SELECT COUNT(*) FROM reports WHERE status = 'actioned' AND handled_at > ?1) AS dealt`,
    since,
  ))!;
  return { open: open.problems + open.contents, openProblems: open.problems, openContents: open.contents, decided: decided.problems + decided.contents, atStake, month };
}
