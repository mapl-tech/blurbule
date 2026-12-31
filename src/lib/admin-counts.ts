import "server-only";
import { one } from "./db";
import { PROBLEM_MOVED_SQL } from "./report-moved";
import { HELD_WORDS, STOPPED_WORDS } from "./payouts";
import { LINK_TO_CHECK_SQL } from "./affiliate";
import type { AdminTabCounts } from "@/components/admin/AdminTabs";

/**
 * What's waiting for our team, by kind: for the counts on the admin tabs and the Overview's "Needs you" list. Only
 * what someone at Blurbule has to move on counts, so nothing that's waiting on an artist (a fix they're still making, a
 * video sent back to them) or on a bank.
 */
export type AdminCounts = {
  /** Problem reports nobody has decided or asked the artist to fix yet. */
  reports: number;
  /** Artists' fixes ready for us to check: for problem reports (reportFixes of them) and for bank disputes. */
  fixes: number;
  reportFixes: number;
  /** Bank disputes to answer in Stripe before their deadline, or to rule on now the bank has decided. */
  disputes: number;
  /** Payouts that failed or that a bank sent back, with nothing sent to that artist since. */
  payouts: number;
  /** Reports sent with “Report it” still open. */
  reported: number;
  /** Reports of Tries and their comments waiting for our team (lib/tries.ts). */
  triesReported: number;
  /** Artists hidden from learners. */
  hidden: number;
  /** Blog posts waiting for approval. */
  drafts: number;
  /** Newsletter issues waiting for approval: nothing is sent until one is approved. */
  issue: number;
  /** Store links to open by hand (the store turned the checker away), once for each page and product. */
  links: number;
  /** Tutorial checks artists paid for (lib/look-checks.ts), or asked for again, that our team hasn't done yet. */
  checks: number;
};

const count = async (sql: string, ...params: string[]) => (await one<{ n: number }>(sql, ...params))?.n ?? 0;

export async function adminCounts(): Promise<AdminCounts> {
  const now = new Date().toISOString();
  // A report's stage as reportStage (problem-reports.ts) works it out: no fix asked for, or one whose time ran out (ours
  // to decide), or the artist's fix is ready.
  const reports = (await one<{ looking: number; checking: number }>(
    `SELECT COUNT(CASE WHEN f.id IS NULL OR f.closed_at IS NOT NULL THEN 1 END) AS looking,
            COUNT(CASE WHEN f.ready_at IS NOT NULL AND f.closed_at IS NULL THEN 1 END) AS checking
       FROM problem_reports r LEFT JOIN fix_requests f ON f.report_id = r.id
      WHERE r.status = 'open' AND NOT ${PROBLEM_MOVED_SQL("r")}`,
  ))!;
  const disputeFixes = await count(
    "SELECT COUNT(*) AS n FROM fix_requests WHERE dispute_id IS NOT NULL AND closed_at IS NULL AND ready_at IS NOT NULL",
  );
  // Not ruled on, with no fix under way: still to answer (no evidence sent and time left), or decided by the bank. An
  // inquiry the bank closed by itself (warning_closed) has nothing to answer or rule on.
  const disputes = await count(
    `SELECT COUNT(*) AS n FROM disputes d LEFT JOIN fix_requests f ON f.dispute_id = d.id AND f.closed_at IS NULL
      WHERE d.ruling IS NULL AND f.id IS NULL AND d.status != 'warning_closed'
        AND (d.outcome IS NOT NULL OR (d.answered = 0 AND (d.evidence_due_at IS NULL OR d.evidence_due_at > ?)))`,
    now,
  );
  // One that failed on our side is tried again every hour (payouts.ts) until it goes: it counts until then. One Wise
  // refused, or a bank sent back, is undone and stays in the records as it was, so it counts until that artist has been
  // sent something since.
  // One waiting on a bank dispute, or stopped because the dispute was the artist's, needs nothing from us.
  const payouts = await count(
    `SELECT COUNT(*) AS n FROM payouts po
      WHERE COALESCE(po.error, '') NOT IN (?, ?)
        AND ((po.status = 'failed' AND po.settled_at IS NULL)
          OR (po.status IN ('failed','returned') AND po.settled_at IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM payouts later WHERE later.expert_id = po.expert_id AND later.created_at > po.created_at
                                AND later.status IN ('sending','sent','paid'))))`,
    HELD_WORDS,
    STOPPED_WORDS,
  );
  const issue = await count("SELECT COUNT(*) AS n FROM newsletter_issues WHERE status IN ('ready','paused') AND approved_at IS NULL");
  return {
    reports: reports.looking,
    fixes: reports.checking + disputeFixes,
    reportFixes: reports.checking,
    disputes,
    payouts,
    // One for each report sent with "Report it", as the Reports tab lists them.
    reported: await count("SELECT COUNT(*) AS n FROM reports WHERE status = 'open'"),
    triesReported: await count("SELECT COUNT(*) AS n FROM try_reports WHERE status = 'open'"),
    hidden: await count("SELECT COUNT(*) AS n FROM expert_profiles WHERE hidden_at IS NOT NULL AND left_at IS NULL"),
    drafts: await count("SELECT COUNT(*) AS n FROM blog_posts WHERE status = 'draft'"),
    issue,
    links: await count(
      `SELECT COUNT(*) AS n FROM (SELECT DISTINCT p.clean_url, lower(p.brand), lower(p.name), lower(COALESCE(p.shade, ''))
         FROM look_products p JOIN looks l ON l.id = p.look_id WHERE ${LINK_TO_CHECK_SQL}) x`,
    ),
    checks: await count(
      "SELECT COUNT(*) AS n FROM look_checks k JOIN looks l ON l.id = k.look_id WHERE k.status = 'waiting' AND l.deleted_at IS NULL AND l.left_at IS NULL",
    ),
  };
}

/** The same, added up for each tab. */
export function tabCounts(c: AdminCounts): AdminTabCounts {
  return {
    cases: c.disputes + c.fixes - c.reportFixes,
    payments: c.payouts,
    // Hidden artists are on People › Artists (the user, 2026-12-13), each with their file to show them again.
    people: c.hidden,
    reports: c.reports + c.reportFixes + c.reported + c.triesReported,
    blog: c.drafts,
    newsletter: c.issue,
    affiliates: c.links,
    tutorials: c.checks,
  };
}
