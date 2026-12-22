import "server-only";
import { all, one } from "./db";
import { DISPUTE_FEE_CENTS } from "./money";
import { artistCard, artistDebt, describePayment, getPayment, type RefundFault } from "./payments";
import { bankReasonWords } from "./disputes";
import { problemReasonLabel } from "./problem-reasons";
import { boughtVideo, type BoughtVideo } from "./admin-checklists";

// ---------------------------------------------------------------------------------------------
// The Cases tab's table of refunds and bank disputes (the user, 2026-12-13: "who bought the video or session in
// question, the video or session, the amount paid, the issue cited, whether person was contacted, if they responded by
// deadline, who is at fault, if card was charged or account balance reflected, if account suspended or action taken on
// account, how much we recovered, how much is owed to us, how much was refunded"; then "also include if there was a bank
// dispute, who is held responsible, who won/lost, and who was charged for this"). One row per sale or session that was
// refunded, by us or by the rules, or that a learner's bank disputed. Everything is read from the records the money code
// keeps; nothing here changes anything.
//
// What an artist owes is one running balance (payments.artistDebt), so when they've paid some of it back, the oldest
// debts count as paid first: that's how one case shows what was recovered and what's still owed.
// ---------------------------------------------------------------------------------------------

/** Whose fault a case was. "undecided": a bank dispute nobody has ruled on yet. */
export type CaseFault = RefundFault | "undecided";

/** One line of a cell: what happened, when, and how it reads (good news, something to watch, a problem). */
export type CaseLine = { text: string; at?: string | null; tone?: "plain" | "good" | "warn" | "bad" | "muted" };

export type CaseDispute = {
  id: string;
  provider: "stripe" | "paypal";
  /** "closed": an inquiry the bank closed by itself, before it became a dispute. */
  state: "open" | "won" | "lost" | "closed";
  reason: string;
  amountCents: number;
  /** When the bank opened it. */
  openedAt: string;
  due: string | null;
  answered: boolean;
  /** Who our team held responsible: "waiting" while the bank decides, "undecided" once it has and we haven't ruled. */
  held: "learner" | "artist" | "blurbule" | "waiting" | "undecided" | "none";
  charged: { who: "learner" | "artist" | "blurbule"; cents: number; note: string } | null;
  /** What it waits on our team for: evidence for the bank, the artist's fix to check, a ruling. Empty when nothing. */
  needsYou: ("evidence" | "fix" | "rule")[];
};

/** The video in question (the user, 2026-12-13): the tutorial video the learner bought, or the session's recordings. */
export type CaseMedia =
  | ({ kind: "video"; byFix: boolean } & BoughtVideo)
  | { kind: "live"; recordings: { fileId: string; at: string }[] };

/**
 * One decision on whose fault it was (the user, 2026-12-13: "decision on whose fault"): who made it, our team or the
 * rules on their own, when, what it was, and the note written with it. "bank": the bank decides first; "ruling": the
 * bank has, and it waits for our ruling.
 */
export type CaseDecision = {
  fault: CaseFault | null;
  by: "team" | "rules" | "bank" | "ruling";
  at: string | null;
  what: string;
  note: string | null;
  /** A dispute that was the artist's: what was got back from them, and how (disputes.recoverFromArtist). */
  recovery?: string | null;
};

export type RefundCase = {
  paymentId: string;
  /** Its case file: a session's is under its booking. */
  href: string;
  kind: "video" | "live";
  title: string;
  buyer: { id: string; name: string; email: string };
  artist: { id: string; name: string };
  paidCents: number;
  paidAt: string;
  issue: { label: string; detail: string | null }[];
  contacted: CaseLine[];
  /** Whether whoever was asked answered by their deadline; `due` when they still can. */
  deadline: (CaseLine & { due?: string }) | null;
  faults: CaseFault[];
  /** Each decision on whose fault it was, oldest first. */
  decisions: CaseDecision[];
  media: CaseMedia;
  dispute: CaseDispute | null;
  collected: CaseLine[];
  actions: CaseLine[];
  recovered: { cents: number; from: string | null };
  owed: { cents: number; by: string | null };
  /** Everything that went back to the learner; `byUs` the part we refunded (the rest, their bank). */
  refunded: { cents: number; byUs: number; lines: string[] };
  /** The latest refund or dispute on it, for the order. */
  at: string;
};

const usd = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const first = (name: string) => name.split(" ")[0] || name;

type Debt = { id: string; payment_id: string | null; cents: number; at: string };

/**
 * An artist's debts, oldest first, and how much of each is paid back: charges, and shares taken back after they'd been
 * sent. What they've paid back is everything they've owed less what they owe now; it goes to the oldest debts first.
 */
async function artistDebts(expertId: string) {
  const items = await all<Debt>(
    `SELECT l.id, l.payment_id, -l.amount_cents AS cents, l.created_at AS at FROM ledger l
      WHERE l.expert_id = ? AND l.amount_cents < 0
        AND (l.type = 'charge' OR (l.type = 'reversal' AND EXISTS (
              SELECT 1 FROM payments p JOIN payouts o ON o.id = p.payout_id WHERE p.id = l.payment_id AND o.created_at <= l.created_at)))
      ORDER BY l.created_at, l.id`,
    expertId,
  );
  let back = Math.max(0, items.reduce((s, i) => s + i.cents, 0) - await artistDebt(expertId));
  const paid = new Map<string, number>();
  for (const i of items) {
    const c = Math.min(i.cents, back);
    paid.set(i.id, c);
    back -= c;
  }
  return { items, paid };
}

/** Whose fault a refund was when it wasn't recorded with it (refunds from before 2026-12-13): from the rest. */
function guessFault(r: { reason: string; artist_cents: number }, reportFault: RefundFault | null): RefundFault | null {
  if (reportFault) return reportFault;
  if (/^Learner cancelled/i.test(r.reason)) return "learner";
  if (/^(Artist cancelled|Artist didn’t join|No new time)/i.test(r.reason)) return "artist";
  return r.artist_cents > 0 ? "artist" : null;
}

type Row = {
  id: string;
  kind: "video" | "live";
  ref_id: string;
  user_id: string;
  expert_id: string;
  total_cents: number;
  paid_at: string;
  payout_id: string | null;
  learner: string;
  learner_email: string;
  learner_suspended: string | null;
  artist: string;
  artist_suspended: string | null;
  artist_hidden: string | null;
  look_id: string | null;
  title: string | null;
  removed_at: string | null;
  held_at: string | null;
  look_hidden_at: string | null;
  at: string;
};

/**
 * The table's rows, the latest first, and how many of each kind there are. `show`: "refunds", "disputes", "owed" (money
 * still owed to us), or everything.
 */
export async function refundCases(show: "all" | "refunds" | "disputes" | "owed" = "all", limit = 200) {
  const rows = await all<Row>(
    `SELECT p.id, p.kind, p.ref_id, p.user_id, p.expert_id, p.total_cents, p.paid_at, p.payout_id,
            lu.name AS learner, lu.email AS learner_email, lu.suspended_at AS learner_suspended,
            au.name AS artist, au.suspended_at AS artist_suspended, e.hidden_at AS artist_hidden,
            l.id AS look_id, l.title, l.removed_at, l.held_at, l.hidden_at AS look_hidden_at,
            GREATEST(COALESCE((SELECT MAX(created_at) FROM refunds r WHERE r.payment_id = p.id), ''),
                COALESCE((SELECT MAX(created_at) FROM disputes d WHERE d.payment_id = p.id), '')) AS at
       FROM payments p JOIN users lu ON lu.id = p.user_id JOIN users au ON au.id = p.expert_id
       LEFT JOIN expert_profiles e ON e.user_id = p.expert_id
       LEFT JOIN bookings b ON p.kind = 'live' AND b.id = p.ref_id
       LEFT JOIN looks l ON l.id = CASE WHEN p.kind = 'video' THEN p.ref_id ELSE b.look_id END
      WHERE p.kind IN ('video','live')
        AND (EXISTS (SELECT 1 FROM refunds r WHERE r.payment_id = p.id) OR EXISTS (SELECT 1 FROM disputes d WHERE d.payment_id = p.id))
      ORDER BY at DESC, p.paid_at DESC LIMIT ?`,
    limit,
  );
  // Each artist's debts are looked up once, however many of their sales are listed.
  const debts = new Map<string, ReturnType<typeof artistDebts>>();
  const cases = await Promise.all(
    rows.map(async (r) => {
      if (!debts.has(r.expert_id)) debts.set(r.expert_id, artistDebts(r.expert_id));
      return await buildCase(r, await debts.get(r.expert_id)!);
    }),
  );
  const counts = {
    all: cases.length,
    refunds: cases.filter((c) => c.refunded.byUs > 0).length,
    disputes: cases.filter((c) => c.dispute).length,
    owed: cases.filter((c) => c.owed.cents > 0).length,
  };
  const shown =
    show === "refunds"
      ? cases.filter((c) => c.refunded.byUs > 0)
      : show === "disputes"
        ? cases.filter((c) => c.dispute)
        : show === "owed"
          ? cases.filter((c) => c.owed.cents > 0)
          : cases;
  return { cases: shown, counts };
}

/**
 * A bank dispute of a payment made to Blurbule itself, with no sale or session in it: an artist's own card payment (look
 * spots, our team's check of a tutorial, what they owed) or a learner paying what they owed. The Cases tab lists them with
 * the bank disputes, apart from the sales and sessions of refundCases, so each can be answered and ruled on (logic check
 * 2026-12-19: they were counted as waiting for our team but listed nowhere).
 */
export type ToUsDispute = {
  disputeId: string;
  paymentId: string;
  side: "artist" | "learner";
  payer: { id: string; name: string };
  what: string;
  paidCents: number;
  paidAt: string | null;
  state: CaseDispute["state"];
  reason: string;
  amountCents: number;
  openedAt: string;
  needsYou: boolean;
  /** Still owed to us for it: what the ruling put on what they owe, less what's been paid. */
  owedCents: number;
};

export async function disputesOfPaymentsToUs(limit = 200): Promise<ToUsDispute[]> {
  const rows = await all<{
    id: string; provider: string; amount_cents: number; reason: string | null; status: string; outcome: "won" | "lost" | null;
    evidence_due_at: string | null; answered: number; ruling: string | null; created_at: string; payment_id: string; name: string;
  }>(
    `SELECT d.id, d.provider, d.amount_cents, d.reason, d.status, d.outcome, d.evidence_due_at, d.answered, d.ruling, d.created_at,
            p.id AS payment_id, u.name
       FROM disputes d JOIN payments p ON p.id = d.payment_id JOIN users u ON u.id = p.user_id
      WHERE p.kind IN ('spots','check','settle')
      ORDER BY d.created_at DESC LIMIT ?`,
    limit,
  );
  const now = new Date().toISOString();
  // Each artist's debts are looked up once, however many of their payments were disputed.
  const debts = new Map<string, ReturnType<typeof artistDebts>>();
  const list = await Promise.all(
    rows.map(async (r): Promise<ToUsDispute> => {
      const p = (await getPayment(r.payment_id))!;
      const side = p.kind === "settle" && p.settle_side === "learner" ? "learner" : "artist";
      const state: CaseDispute["state"] = r.outcome === "won" ? "won" : r.outcome === "lost" ? "lost" : r.status === "warning_closed" ? "closed" : "open";
      let owedCents: number;
      if (side === "artist") {
        if (!debts.has(p.user_id)) debts.set(p.user_id, artistDebts(p.user_id));
        const mine = await debts.get(p.user_id)!;
        owedCents = mine.items.filter((i) => i.payment_id === p.id).reduce((s, i) => s + i.cents - (mine.paid.get(i.id) ?? 0), 0);
      } else {
        owedCents = (await one<{ c: number }>("SELECT COALESCE(SUM(amount_cents), 0) AS c FROM learner_charges WHERE payment_id = ? AND paid_at IS NULL", p.id))!.c;
      }
      return {
        disputeId: r.id,
        paymentId: p.id,
        side,
        payer: { id: p.user_id, name: r.name },
        what: p.kind === "settle" ? `What the ${side} owed Blurbule` : await describePayment(p),
        paidCents: p.total_cents,
        paidAt: p.paid_at,
        state,
        reason: bankReasonWords(r.reason),
        amountCents: r.amount_cents,
        openedAt: r.created_at,
        // As for a sale's (CaseDispute.needsYou): evidence to send while there's time, or a ruling once the bank decided.
        needsYou: (state === "open" && !r.answered && r.provider === "stripe" && (!r.evidence_due_at || r.evidence_due_at > now)) || (!!r.outcome && !r.ruling),
        owedCents,
      };
    }),
  );
  // Those waiting for our team first, then the latest.
  return list.sort((a, b) => Number(b.needsYou) - Number(a.needsYou));
}

async function buildCase(r: Row, debts: Awaited<ReturnType<typeof artistDebts>>): Promise<RefundCase> {
  const refunds = await all<{ amount_cents: number; artist_cents: number; reason: string; admin_id: string | null; removed_access: number; fault: RefundFault | null; created_at: string }>(
    "SELECT amount_cents, artist_cents, reason, admin_id, removed_access, fault, created_at FROM refunds WHERE payment_id = ? ORDER BY created_at",
    r.id,
  );
  const report = await one<{ reason: string; details: string; fault: RefundFault | null; status: string; outcome: "paid" | "refunded" | null; note: string | null; resolved_at: string | null; resolved_by: string | null; created_at: string }>(
    "SELECT reason, details, fault, status, outcome, note, resolved_at, resolved_by, created_at FROM problem_reports WHERE payment_id = ?",
    r.id,
  );
  const d = await one<{ id: string; provider: "stripe" | "paypal"; amount_cents: number; reason: string | null; status: string; outcome: "won" | "lost" | null; evidence_due_at: string | null; answered: number; ruling: "learner" | "artist" | "nobody" | null; ruled_at: string | null; ruled_by: string | null; created_at: string; updated_at: string; recovery: string | null }>(
    "SELECT id, provider, amount_cents, reason, status, outcome, evidence_due_at, answered, ruling, ruled_at, ruled_by, created_at, updated_at, recovery FROM disputes WHERE payment_id = ? ORDER BY created_at DESC LIMIT 1",
    r.id,
  );
  const fixes = await all<{ asked_at: string; due_at: string; ready_at: string | null; new_video: number; outcome: "fixed" | "not_fixed" | "missed" | null; closed_at: string | null; dispute_id: string | null }>(
    "SELECT asked_at, due_at, ready_at, new_video, outcome, closed_at, dispute_id FROM fix_requests WHERE payment_id = ? ORDER BY asked_at",
    r.id,
  );
  const owes = await all<{ amount_cents: number; paid_at: string | null; dispute_id: string | null; written_off_at: string | null }>(
    "SELECT amount_cents, paid_at, dispute_id, written_off_at FROM learner_charges WHERE payment_id = ? ORDER BY created_at",
    r.id,
  );
  const ledger = await all<{ id: string; type: string; amount_cents: number; charge_key: string | null; created_at: string }>(
    "SELECT id, type, amount_cents, charge_key, created_at FROM ledger WHERE payment_id = ? AND expert_id = ? ORDER BY created_at",
    r.id, r.expert_id,
  );
  const payoutAt = r.payout_id ? (await one<{ at: string }>("SELECT created_at AS at FROM payouts WHERE id = ?", r.payout_id))?.at ?? null : null;

  // --- The issue: the learner's report, the bank's reason, or why it was refunded ---
  const issue: RefundCase["issue"] = [];
  if (report) issue.push({ label: `Learner’s report: ${problemReasonLabel(r.kind, report.reason)}`, detail: report.details ? clip(report.details, 160) : null });
  if (d) issue.push({ label: `Bank: ${bankReasonWords(d.reason)}`, detail: null });
  if (!report) {
    for (const reason of new Set(refunds.map((x) => x.reason))) issue.push({ label: clip(reason, 160), detail: null });
  }

  // --- Who was contacted: asked to fix it, and the emails each was sent about it once it started ---
  const started = [report?.created_at, d?.created_at, refunds[0]?.created_at, fixes[0]?.asked_at].filter((x): x is string => !!x).sort()[0] ?? r.paid_at;
  const contacted: CaseLine[] = fixes.map((f) => ({ text: "Artist asked to fix it", at: f.asked_at }));
  const mails = await all<{ user_id: string; subject: string; status: string; created_at: string }>(
    `SELECT user_id, subject, status, created_at FROM email_log
      WHERE ref_id IN (?, ?) AND user_id IN (?, ?) AND created_at >= ? ORDER BY created_at`,
    r.id, r.ref_id, r.user_id, r.expert_id, new Date(Date.parse(started) - 60_000).toISOString(),
  );
  for (const m of mails) {
    // The email asking them to fix it is the line above.
    if (fixes.length && m.user_id === r.expert_id && /^Please fix/i.test(m.subject)) continue;
    const who = m.user_id === r.user_id ? "Learner" : "Artist";
    contacted.push({ text: `${who}: ${clip(m.subject, 70)}${m.status === "sent" ? "" : " (email not sent)"}`, at: m.created_at, tone: m.status === "sent" ? "plain" : "muted" });
  }

  // --- Whether they answered in time: the latest request to fix it ---
  const fix = fixes.at(-1);
  // A report our team decided for the artist with no fix sent with a new video: nothing was fixed, they were just paid
  // (problem-reports.decideReport). Older records called that "fixed", so the fix itself is looked at too.
  const paidUnfixed =
    !!fix && !fix.dispute_id && report?.outcome === "paid" && (fix.outcome === "not_fixed" || (fix.outcome === "fixed" && !(fix.ready_at && fix.new_video)));
  const deadline: RefundCase["deadline"] = !fix
    ? null
    : paidUnfixed
      ? { text: fix.ready_at ? "Answered without a new video: our team paid the artist" : "No fix sent: our team paid the artist anyway", at: fix.ready_at ?? fix.closed_at, tone: "plain" }
      : fix.outcome === "fixed"
        ? { text: "Yes: fixed in time", at: fix.ready_at, tone: "good" }
        : fix.outcome === "not_fixed"
          ? { text: fix.ready_at && fix.ready_at <= fix.due_at ? "Answered in time, but the fix wasn’t right" : "The fix wasn’t right", at: fix.ready_at, tone: "bad" }
          : fix.outcome === "missed"
            ? { text: "No: missed the deadline", at: fix.due_at, tone: "bad" }
            : fix.ready_at
              ? { text: "Says it’s fixed: for us to check", at: fix.ready_at, tone: "warn" }
              : { text: "Not yet", due: fix.due_at, tone: "warn" };

  // --- Whose fault: each refund's, else the report's, else the bank dispute's ruling ---
  const faults = new Set<CaseFault>();
  for (const x of refunds) {
    const f = x.fault ?? guessFault(x, report?.fault ?? null);
    if (f) faults.add(f);
  }
  if (!faults.size && report?.fault) faults.add(report.fault);
  if (!faults.size && d) faults.add(d.ruling === "learner" ? "learner" : d.ruling === "artist" ? "artist" : d.ruling === "nobody" ? "blurbule" : d.status === "warning_closed" && !d.outcome ? "nobody" : "undecided");

  // --- The artist's side of the money: their share kept back, and what they owe for it, oldest debts paid first ---
  // Their share kept back counts only when it was their fault: a session the learner cancelled just isn't paid.
  const artistAtFault = faults.has("artist") || d?.ruling === "artist";
  const kept = artistAtFault
    ? ledger
        // Not the GST/HST on our fees (payments.applyArtistFeeTax), which isn't a refund; less that tax given back with a
        // refund that took all of their share (payments.giveBackFeeTax), which the reversal took again.
        .filter((l) => l.type === "reversal" && !l.charge_key?.startsWith("gst-fee:") && !(payoutAt && payoutAt <= l.created_at))
        .filter((l) => l.amount_cents < 0 || !!l.charge_key?.startsWith("gst-fee-back:"))
        .reduce((s, l) => s - l.amount_cents, 0)
    : 0;
  const mine = debts.items.filter((i) => i.payment_id === r.id);
  const artistDue = mine.reduce((s, i) => s + i.cents, 0);
  const artistBack = mine.reduce((s, i) => s + (debts.paid.get(i.id) ?? 0), 0);
  const artistOwed = artistDue - artistBack;
  // Paid, not written off by our team (admin-money.writeOffLearnerCharge).
  const learnerPaid = owes.filter((o) => o.paid_at && !o.written_off_at).reduce((s, o) => s + o.amount_cents, 0);
  const learnerOwed = owes.filter((o) => !o.paid_at).reduce((s, o) => s + o.amount_cents, 0);

  // --- How it was collected: the card charged, the balance, or kept back ---
  const collected: CaseLine[] = [];
  if (kept > 0) collected.push({ text: `${usd(kept)} kept from the artist’s pay`, tone: "good" });
  if (artistDue > 0) {
    const since = mine[0].at;
    if (artistBack > 0) {
      const card = await one<{ paid_at: string; memo: string }>(
        `SELECT s.paid_at, COALESCE(l.memo, '') AS memo FROM payments s LEFT JOIN ledger l ON l.payment_id = s.id AND l.type = 'payout'
          WHERE s.kind = 'settle' AND s.settle_side = 'artist' AND s.user_id = ? AND s.status = 'paid' AND s.paid_at >= ? ORDER BY s.paid_at LIMIT 1`,
        r.expert_id, since,
      );
      collected.push(
        card
          ? { text: /^Charged to your card/.test(card.memo) ? `${usd(artistBack)} charged to the artist’s card` : `The artist paid ${usd(artistBack)} by card`, at: card.paid_at, tone: "good" }
          : { text: `${usd(artistBack)} taken off the artist’s later payouts`, tone: "good" },
      );
    }
    if (artistOwed > 0) {
      const declined = await one<{ at: string }>(
        "SELECT created_at AS at FROM payments WHERE kind = 'settle' AND settle_side = 'artist' AND user_id = ? AND status = 'failed' AND created_at >= ? ORDER BY created_at DESC LIMIT 1",
        r.expert_id, since,
      );
      collected.push(
        declined
          ? { text: `Card declined: ${usd(artistOwed)} on their balance, off their next payouts`, at: declined.at, tone: "bad" }
          : !await artistCard(r.expert_id)
            ? { text: `No card saved: ${usd(artistOwed)} on their balance, off their next payouts`, tone: "warn" }
            : { text: `${usd(artistOwed)} on their balance, waiting to be charged to their card`, tone: "warn" },
      );
    }
  }
  for (const o of owes) {
    collected.push(
      o.written_off_at
        ? { text: `${usd(o.amount_cents)} the learner owed was written off`, at: o.written_off_at, tone: "muted" }
        : o.paid_at
          ? { text: `The learner paid ${usd(o.amount_cents)} by card`, at: o.paid_at, tone: "good" }
          : { text: `${usd(o.amount_cents)} owed on the learner’s account`, tone: "warn" },
    );
  }
  const byUs = refunds.reduce((s, x) => s + x.amount_cents, 0);
  const cancelled = refunds.some((x) => (x.fault ?? guessFault(x, null)) === "learner" && x.admin_id === null);
  if (cancelled && byUs < r.total_cents) collected.push({ text: `${usd(r.total_cents - byUs)} kept under the cancellation rules`, tone: "plain" });
  const bankTook = d?.outcome === "lost" ? d.amount_cents : 0;
  const lostMoney = byUs > 0 || bankTook > 0 || d?.ruling === "nobody";
  if (!collected.length && lostMoney && [...faults].some((f) => f === "blurbule" || f === "nobody")) collected.push({ text: "Blurbule covered it", tone: "muted" });

  // --- What was done to either account ---
  const actions: CaseLine[] = [];
  if (refunds.some((x) => x.removed_access)) actions.push({ text: "Tutorial taken out of the learner’s library" });
  if (learnerOwed > 0) actions.push({ text: "Learner can’t buy or book until they pay", tone: "warn" });
  if (r.learner_suspended) actions.push({ text: "Learner suspended", at: r.learner_suspended, tone: "bad" });
  if (r.artist_suspended) actions.push({ text: "Artist suspended", at: r.artist_suspended, tone: "bad" });
  if (r.artist_hidden) actions.push({ text: "Artist hidden from learners", at: r.artist_hidden, tone: "warn" });
  if (r.removed_at) actions.push({ text: "Look taken down", at: r.removed_at, tone: "bad" });
  else if (r.held_at) actions.push({ text: "Look off sale until it’s fixed", at: r.held_at, tone: "warn" });
  else if (r.look_hidden_at) actions.push({ text: "Look hidden", at: r.look_hidden_at, tone: "warn" });

  // --- The bank dispute, if there was one ---
  let dispute: CaseDispute | null = null;
  if (d) {
    const state = d.outcome === "won" ? "won" : d.outcome === "lost" ? "lost" : d.status === "warning_closed" ? "closed" : "open";
    const fees = DISPUTE_FEE_CENTS + (d.outcome === "lost" && d.answered ? DISPUTE_FEE_CENTS : 0);
    let charged: CaseDispute["charged"] = null;
    if (d.ruling === "learner") {
      const c = owes.find((o) => o.dispute_id === d.id);
      charged = { who: "learner", cents: c?.amount_cents ?? 0, note: d.outcome === "won" ? "the bank’s $15 fee" : "what their bank took back, and the bank’s fees" };
    } else if (d.ruling === "artist") {
      // The fees, and the GST/HST on them for an artist who lives in Canada (payments.chargeArtistFee).
      const feeLines = ledger.filter((l) => l.charge_key === `dispute:${d.id}` || l.charge_key === `gst-charge:dispute:${d.id}`);
      const fee = feeLines.reduce((s, l) => s - l.amount_cents, 0);
      const gst = feeLines.some((l) => l.charge_key === `gst-charge:dispute:${d.id}`) ? ", with GST/HST on the fees" : "";
      // Their pay for it, taken back (disputes.recoverFromArtist keys it; rulings before 2026-12-13 didn't).
      const keyed = ledger.filter((l) => l.charge_key === `dispute-share:${d.id}`);
      // Less the GST/HST on our fees given back with it (payments.giveBackFeeTax): what they lose is what they had of the sale.
      const givenBack = ledger.filter((l) => l.charge_key?.startsWith("gst-fee-back:")).reduce((s, l) => s + l.amount_cents, 0);
      const share = (keyed.length ? keyed : d.ruled_at ? ledger.filter((l) => l.type === "reversal" && !l.charge_key && l.created_at >= d.ruled_at!) : []).reduce((s, l) => s - l.amount_cents, 0) - (keyed.length ? givenBack : 0);
      charged = { who: "artist", cents: fee + share, note: (share ? "their pay for it, the card processing fee and the bank’s fees" : "the card processing fee and the bank’s fees") + gst };
    } else if (d.ruling === "nobody") {
      charged = { who: "blurbule", cents: d.outcome === "lost" ? d.amount_cents + fees : DISPUTE_FEE_CENTS, note: d.outcome === "lost" ? "what the bank took back, and its fees" : "the bank’s $15 fee" };
    }
    // As the admin tabs count them (admin-counts.ts): while the artist is fixing it, we wait for them (the fix is the
    // evidence), and once the time to answer is up there's nothing left to send.
    const fix = fixes.find((f) => f.dispute_id === d.id);
    const fixing = !!fix && !fix.closed_at;
    const timeLeft = !d.evidence_due_at || d.evidence_due_at > new Date().toISOString();
    const needsYou: CaseDispute["needsYou"] = [];
    if (state === "open" && !d.answered && d.provider === "stripe" && !fixing && timeLeft) needsYou.push("evidence");
    if (fix?.ready_at && !fix.closed_at) needsYou.push("fix");
    if (d.outcome && !d.ruling && !fixing) needsYou.push("rule");
    dispute = {
      id: d.id,
      provider: d.provider,
      needsYou,
      state,
      reason: bankReasonWords(d.reason),
      amountCents: d.amount_cents,
      openedAt: d.created_at,
      due: d.evidence_due_at,
      answered: !!d.answered,
      held: d.ruling === "learner" ? "learner" : d.ruling === "artist" ? "artist" : d.ruling === "nobody" ? "blurbule" : state === "closed" ? "none" : state === "open" ? "waiting" : "undecided",
      charged,
    };
  }

  // --- The video in question: the one the learner bought, or the session's recordings ---
  const media: CaseMedia =
    r.kind === "video"
      ? { kind: "video", byFix: fixes.some((f) => !!f.new_video && !!f.ready_at), ...(await boughtVideo(r.look_id, { id: r.id, paid_at: r.paid_at })) }
      : { kind: "live", recordings: await all<{ fileId: string; at: string }>(`SELECT file_id AS "fileId", created_at AS at FROM recordings WHERE booking_id = ? ORDER BY created_at`, r.ref_id) };

  // --- Each decision on whose fault it was: who made it, when, what, and the note with it ---
  const decisions: CaseDecision[] = [];
  const reportRefund = report?.status === "resolved" && report.outcome === "refunded";
  if (report && reportRefund) {
    decisions.push({
      fault: report.fault,
      by: report.resolved_by ? "team" : "rules",
      at: report.resolved_at,
      what: "Refunded after the learner’s report",
      note: report.note,
    });
  }
  for (const x of refunds) {
    // The refund a report's decision made is that decision, above.
    if (reportRefund && x.reason.startsWith("Problem report:")) continue;
    const f = x.fault ?? guessFault(x, report?.fault ?? null);
    decisions.push(
      x.admin_id
        ? // Without a report, its reason is already the issue cited.
          { fault: f, by: "team", at: x.created_at, what: `Refunded ${usd(x.amount_cents)}`, note: report ? x.reason : null }
        : { fault: f, by: "rules", at: x.created_at, what: x.reason, note: null },
    );
  }
  if (d && dispute) {
    // Only our team rules on a bank dispute.
    decisions.push(
      d.ruling
        ? {
            fault: d.ruling === "nobody" ? "blurbule" : d.ruling,
            // Ruled by itself when the artist didn't fix a disputed tutorial in time.
            by: d.ruled_by ? "team" : "rules",
            at: d.ruled_at,
            what: d.ruling === "learner" ? "Bank dispute: the learner is responsible" : d.ruling === "artist" ? "Bank dispute: the artist is responsible" : "Bank dispute: our mistake, so Blurbule pays",
            note: null,
            recovery: d.ruling === "artist" ? d.recovery : null,
          }
        : dispute.state === "open"
          ? { fault: "undecided", by: "bank", at: null, what: "Bank dispute: the bank decides first", note: null }
          : dispute.state === "closed"
            ? { fault: "nobody", by: "rules", at: d.updated_at, what: "Bank dispute: the bank closed its inquiry", note: null }
            : { fault: "undecided", by: "ruling", at: null, what: `Bank dispute ${dispute.state}: waiting for your ruling`, note: null },
    );
  }
  decisions.sort((a, b) => (a.at ?? "9999").localeCompare(b.at ?? "9999"));

  // --- The money ---
  const refundedLines: string[] = [];
  // Where it came from: just "by us" when it's all one, the amounts when both refunded some.
  if (byUs && bankTook) refundedLines.push(`${usd(byUs)} by us`, `${usd(bankTook)} by their bank`);
  else if (byUs) refundedLines.push("by us");
  else if (bankTook) refundedLines.push("by their bank");
  if (d && dispute?.state === "open") refundedLines.push(`${usd(d.amount_cents)} with the bank until it decides`);
  const fromArtist = kept + artistBack;
  const recovered = fromArtist + learnerPaid;
  const owed = artistOwed + learnerOwed;

  return {
    paymentId: r.id,
    href: `/admin/cases/${r.kind === "live" ? r.ref_id : r.id}`,
    kind: r.kind,
    title: r.kind === "video" ? (r.title ?? "A tutorial") : r.title ? `Live session: ${r.title}` : "A live session",
    buyer: { id: r.user_id, name: r.learner, email: r.learner_email },
    artist: { id: r.expert_id, name: r.artist },
    paidCents: r.total_cents,
    paidAt: r.paid_at,
    issue,
    contacted,
    deadline,
    faults: [...faults],
    decisions,
    media,
    dispute,
    collected,
    actions,
    recovered: { cents: recovered, from: fromArtist && learnerPaid ? "the artist and the learner" : fromArtist ? `the artist, ${first(r.artist)}` : learnerPaid ? `the learner, ${first(r.learner)}` : null },
    owed: { cents: owed, by: artistOwed && learnerOwed ? "the artist and the learner" : artistOwed ? `the artist, ${first(r.artist)}` : learnerOwed ? `the learner, ${first(r.learner)}` : null },
    refunded: { cents: byUs + bankTook, byUs, lines: refundedLines },
    at: r.at,
  };
}
