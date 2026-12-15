import Link from "next/link";
import type { ComponentType, ReactNode } from "react";
import { DateTime } from "luxon";
import { formatInZone } from "@/lib/zones";
import { TABLE_ROW, TableCard, dayKey } from "./Dash";
import { Bell, Bookmark, CardStack, Coins, Envelope, PlaySquare, Receipt, Shield, UserCircle } from "@/components/icons";

/*
 * The activity log as a table, in the Reports tab's design (the user, 2026-12-13: "design the left to look like the table
 * on the right"): when, what happened and what kind of change it was, who made it, and a link to what it was about. On
 * the Activity page, and its newest few on the Overview.
 */

export type ActivityEntry = {
  id: string;
  admin_id: string | null;
  who: string | null;
  action: string;
  summary: string;
  created_at: string;
  target_type: string | null;
  target_id: string | null;
  /** For an entry about a payment: what it paid for, a tutorial (a look's id) or a live session (a booking's id). */
  pay_kind: string | null;
  pay_ref: string | null;
};

/** An entry's columns, from admin_log (a), with who made it (u) and what a payment was for (p): add WHERE, ORDER BY, LIMIT. */
export const ACTIVITY_SELECT = `SELECT a.id, a.admin_id, u.name AS who, a.action, a.summary, a.created_at, a.target_type, a.target_id, p.kind AS pay_kind, p.ref_id AS pay_ref
  FROM admin_log a LEFT JOIN users u ON u.id = a.admin_id LEFT JOIN payments p ON a.target_type = 'payment' AND p.id = a.target_id`;

type IconType = ComponentType<{ className?: string }>;

/**
 * The kinds of change, by the name each is logged under (lib/admin-log.ts), in the order the Activity page's pills show
 * them; each name under one kind only, as kindOf() has it. Anything logged under a name not listed here shows under
 * "Everything" only.
 */
export const KINDS = {
  money: { label: "Refunds and money", sql: "(a.action IN ('refund','artist_card_charged','backup_withholding_cleared') OR starts_with(a.action, 'debt_'))", icon: Coins },
  cases: { label: "Bank disputes and notes", sql: "(starts_with(a.action, 'dispute_') OR a.action = 'case_note')", icon: Shield },
  reports: { label: "Reports", sql: "starts_with(a.action, 'report_')", icon: Bell },
  looks: { label: "Looks", sql: "starts_with(a.action, 'look_')", icon: PlaySquare },
  people: {
    label: "People",
    sql: "(starts_with(a.action, 'account_') OR (starts_with(a.action, 'artist_') AND a.action <> 'artist_card_charged') OR a.action = 'face_photo_deleted')",
    icon: UserCircle,
  },
  writing: { label: "Blog and newsletter", sql: "(starts_with(a.action, 'blog_') OR starts_with(a.action, 'newsletter_'))", icon: CardStack },
  messages: { label: "Messages", sql: "starts_with(a.action, 'message_')", icon: Envelope },
  affiliates: { label: "Affiliates and store links", sql: "starts_with(a.action, 'affiliate_')", icon: Bookmark },
  settings: { label: "Settings", sql: "starts_with(a.action, 'setting_')", icon: Receipt },
} as const satisfies Record<string, { label: string; sql: string; icon: IconType }>;
export type ActivityKind = keyof typeof KINDS;

/** Which kind an entry is, for its label and icon. */
export function kindOf(action: string): ActivityKind | null {
  if (action === "refund" || action === "artist_card_charged" || action === "backup_withholding_cleared" || action.startsWith("debt_")) return "money";
  if (action.startsWith("dispute_") || action === "case_note") return "cases";
  if (action.startsWith("report_")) return "reports";
  if (action.startsWith("look_")) return "looks";
  if (action.startsWith("account_") || action.startsWith("artist_") || action === "face_photo_deleted") return "people";
  if (action.startsWith("blog_") || action.startsWith("newsletter_")) return "writing";
  if (action.startsWith("message_")) return "messages";
  if (action.startsWith("affiliate_")) return "affiliates";
  if (action.startsWith("setting_")) return "settings";
  return null;
}

/** Where an entry's subject can be seen, when there's an obvious page for it. */
function seeIt(e: ActivityEntry): { href: string; label: string } | null {
  if (!e.target_id) return null;
  switch (e.target_type) {
    case "payment":
      if (e.pay_kind === "live" && e.pay_ref) return { href: `/admin/cases/${e.pay_ref}`, label: "Case file" };
      if (e.pay_kind === "video") return { href: `/admin/cases/${e.target_id}`, label: "Case file" };
      return null;
    case "booking":
      return { href: `/admin/cases/${e.target_id}`, label: "Case file" };
    case "user":
      return { href: `/admin/people/${e.target_id}`, label: "Their file" };
    case "look":
      return { href: `/looks/${e.target_id}`, label: "See the look" };
    case "post":
      return { href: `/admin/blog/${e.target_id}`, label: "See the post" };
    case "issue":
      return { href: `/admin/newsletter/${e.target_id}`, label: "See the issue" };
    case "message":
      return { href: "/admin/messages", label: "See the messages" };
    case "report":
      return { href: "/admin/reports", label: "See the reports" };
    case "setting":
      return e.target_id === "storage" ? { href: "/admin/storage#storage-h", label: "See storage" } : null;
    case "store":
      // A note on a store (the Affiliates page): that store's row, found by its name or site.
      return { href: `/admin/affiliates?q=${encodeURIComponent(e.target_id)}#stores`, label: "See the store" };
    default:
      return null;
  }
}

/** The columns, once the table has room: when, what happened, who made it, the link to it. */
const GRID = "@3xl:grid @3xl:grid-cols-[8rem_minmax(0,1fr)_11rem_10.5rem] @3xl:items-start @3xl:gap-x-5";

/** `now`: an ISO time, for "Today" and "Yesterday" in our team's time zone. */
export function ActivityTable({ entries, tz, now, label = "Changes", footer }: { entries: ActivityEntry[]; tz: string; now: string; label?: string; footer?: ReactNode }) {
  const at = DateTime.fromISO(now).setZone(tz);
  const today = dayKey(at.toJSDate(), tz);
  const yesterday = dayKey(at.minus({ days: 1 }).toJSDate(), tz);
  return (
    <TableCard grid={GRID} label={label} footer={footer} columns={[{ name: "When" }, { name: "What happened" }, { name: "Who" }, { name: "" }]}>
      {entries.map((e) => {
        const link = seeIt(e);
        const k = kindOf(e.action);
        const Icon: IconType | null = k ? KINDS[k].icon : null;
        // An entry from before the site stopped deciding by itself says "Automatically: …"; the chip says who.
        const summary = e.admin_id ? e.summary : e.summary.replace(/^Automatically:\s*/, "");
        const d = dayKey(e.created_at, tz);
        const day =
          d === today
            ? "Today"
            : d === yesterday
              ? "Yesterday"
              : formatInZone(e.created_at, tz, { month: "short", day: "numeric", ...(d.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
        return (
          <li key={e.id} className={`${TABLE_ROW} ${GRID}`}>
            <div>
              <span className="sr-only">When: </span>
              {/* One line on a phone ("Today, 9:15 AM"), the day over the time in the table. */}
              <time dateTime={e.created_at} className="flex flex-wrap gap-x-1.5 text-tag text-ink-2 tabular-nums @3xl:flex-col @3xl:gap-0.5">
                <span className="@3xl:text-small @3xl:text-ink">
                  {day}
                  <span className="@3xl:hidden">,</span>
                </span>
                <span>{formatInZone(e.created_at, tz, { hour: "numeric", minute: "2-digit" })}</span>
              </time>
            </div>

            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="sr-only">What happened: </span>
              {k && Icon && (
                <span className="flex items-center gap-1.5 text-tag text-ink-2">
                  <Icon className="size-3.5" />
                  {KINDS[k].label}
                </span>
              )}
              <p id={`entry-${e.id}`} className="text-ink [overflow-wrap:anywhere]">
                {summary}
              </p>
            </div>

            <div className="flex min-w-0 flex-col items-start">
              <span className="sr-only">Who: </span>
              <span className={`max-w-full rounded-full px-2.5 py-0.5 text-tag font-semibold [overflow-wrap:anywhere] ${e.admin_id ? "bg-blush-100 text-rose-800" : "bg-paper-2 text-ink-2"}`}>
                {e.admin_id ? (e.who ?? "Someone on our team") : /^Automatically:/.test(e.summary) ? "Automatically" : "The site"}
              </span>
            </div>

            {link && (
              <div className="flex @3xl:justify-end">
                <Link href={link.href} aria-describedby={`entry-${e.id}`} className="btn btn-secondary btn-sm whitespace-nowrap">
                  {link.label}
                </Link>
              </div>
            )}
          </li>
        );
      })}
    </TableCard>
  );
}
