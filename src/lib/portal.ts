import { cache } from "react";
import { one } from "@/lib/db";
import { SIDE_HOME, type Side } from "@/lib/sides";

/**
 * The two portals: everything a learner or an artist has on the site, in one menu. The side menu shows all of it on a
 * computer (PortalFrame); on a phone the first few are tabs along the bottom and the rest sit under More (AppTabs).
 * The header links to the portal from every other page.
 */

export type PortalIcon =
  | "home"
  | "matches"
  | "browse"
  | "saved"
  | "library"
  | "sessions"
  | "payments"
  | "bell"
  | "face"
  | "account"
  | "looks"
  | "calendar"
  | "coins"
  | "bank"
  | "person"
  | "shield"
  | "swap"
  | "plus";

export type PortalLink = { href: string; label: string; icon: PortalIcon; count?: number; countLabel?: string };

export type Portal = {
  kind: "learner" | "artist";
  /** "Learner portal" or "Artist portal": the menu's heading and the header's link. */
  title: string;
  home: string;
  /** The day-to-day places, then the person's own settings. */
  main: PortalLink[];
  you: PortalLink[];
  /** Which of them are tabs on a phone (the rest go under More), in order. */
  tabs: string[];
  /**
   * The other side: for someone on both, the switch to their other portal; for someone on one, the way to add the
   * other side to the same account. Staff accounts have neither.
   */
  other?: PortalLink & { join: boolean; /** For joining: what the other side is for, in one short line. */ note?: string };
};

export const LEARNER_PORTAL = "Learner portal";
export const ARTIST_PORTAL = "Artist portal";

/**
 * Which of someone's notifications belong to a portal (n is the notifications row): a learner's new matches and the
 * sessions they booked, or an artist's videos and the sessions booked with them. Someone on both sides sees each in its
 * own portal.
 */
/** SQL: a notice with its own words (notifyPayout) that's about the learner side: their payments, receipts and tutorials. */
const LEARNER_NOTICE_SQL = "(n.kind = 'payout' AND (COALESCE(n.path, '') LIKE '/payments%' OR COALESCE(n.path, '') LIKE '/looks/%' OR COALESCE(n.path, '') LIKE '/library%'))";
/**
 * SQL: our team acting on someone's whole account (lib/admin-moderate.ts: suspended, back to normal, a face photo to take
 * again), which a learner sees too. The rest of our team's notices are about an artist's looks or page.
 */
const ACCOUNT_NOTICE_SQL = "(n.kind = 'moderation' AND n.look_id IS NULL AND (COALESCE(n.path, '') = '/account' OR COALESCE(n.path, '') = '/start'))";
export const noticeSideSql = (side: Side) =>
  side === "artist"
    ? `((n.kind IN ('look_verified','look_changes','payout','look_video','moderation') AND NOT ${LEARNER_NOTICE_SQL}) OR EXISTS (SELECT 1 FROM bookings nb WHERE nb.id = n.booking_id AND nb.expert_id = n.user_id))`
    : `(n.kind = 'new_match' OR ${LEARNER_NOTICE_SQL} OR ${ACCOUNT_NOTICE_SQL} OR EXISTS (SELECT 1 FROM bookings nb WHERE nb.id = n.booking_id AND nb.user_id = n.user_id))`;

/**
 * The link to the other side: the switch for someone on both, else joining it (none for staff). A learner's menu has no
 * "Teach on Blurbule" card (the user had it removed, 2026-12-11); the Overview's "Good with a brush?" card leads to /teach.
 */
function otherSide(side: Side, both: boolean, staff: boolean): Portal["other"] {
  const to: Side = side === "artist" ? "learner" : "artist";
  if (both) return { href: SIDE_HOME[to], label: to === "artist" ? `Switch to ${ARTIST_PORTAL}` : `Switch to ${LEARNER_PORTAL}`, icon: "swap", join: false };
  if (staff || to === "artist") return undefined;
  return { href: "/learn", label: "Learn on Blurbule", note: "Meet the artists who share your features", icon: "plus", join: true };
}

/**
 * One side's portal. Per request: the header and the side menu both ask, and the counts are read once. `both`: they're
 * on both sides, so the menu offers the switch; `staff`: an admin, who has no artist side to add.
 */
export const getPortal = cache(async (userId: string, side: Side, both = false, staff = false): Promise<Portal> => {
  const now = new Date().toISOString();
  const other = otherSide(side, both, staff);
  if (side === "artist") {
    const c = (await one<{ sessions: number; unread: number }>(
      `SELECT (SELECT COUNT(*) FROM bookings WHERE expert_id = ? AND status IN ('confirmed','requested') AND ends_at > ?) AS sessions,
              (SELECT COUNT(*) FROM notifications n WHERE n.user_id = ? AND n.read_at IS NULL AND ${noticeSideSql("artist")}) AS unread`,
      userId,
      now,
      userId,
    ))!;
    return {
      kind: "artist",
      title: ARTIST_PORTAL,
      home: "/studio",
      main: [
        { href: "/studio", label: "Overview", icon: "home" },
        { href: "/studio/looks", label: "Looks", icon: "looks" },
        { href: "/sessions", label: "Live sessions", icon: "sessions", count: c.sessions, countLabel: "upcoming" },
        { href: "/studio/live", label: "Availability", icon: "calendar" },
        { href: "/studio/earnings", label: "Earnings", icon: "coins" },
        { href: "/studio/payouts", label: "Payouts", icon: "bank" },
        { href: "/notifications", label: "Notifications", icon: "bell", count: c.unread, countLabel: "new" },
      ],
      you: [
        { href: "/studio/profile", label: "Artist profile", icon: "person" },
        { href: "/account", label: "Account", icon: "account" },
      ],
      tabs: ["/studio", "/studio/looks", "/sessions", "/studio/earnings"],
      other,
    };
  }
  const c = (await one<{ sessions: number; unread: number }>(
    `SELECT (SELECT COUNT(*) FROM bookings WHERE user_id = ? AND status IN ('confirmed','requested') AND ends_at > ?) AS sessions,
            (SELECT COUNT(*) FROM notifications n WHERE n.user_id = ? AND n.read_at IS NULL AND ${noticeSideSql("learner")}) AS unread`,
    userId,
    now,
    userId,
  ))!;
  const you: PortalLink[] = [
    { href: "/profile", label: "Face profile", icon: "face" },
    { href: "/account", label: "Account", icon: "account" },
  ];
  if (staff) you.push({ href: "/admin", label: "Admin", icon: "shield" });
  return {
    kind: "learner",
    title: LEARNER_PORTAL,
    home: "/portal",
    main: [
      { href: "/portal", label: "Overview", icon: "home" },
      { href: "/matches", label: "Matches", icon: "matches" },
      { href: "/browse", label: "Browse", icon: "browse" },
      { href: "/saved", label: "Saved", icon: "saved" },
      { href: "/library", label: "Library", icon: "library" },
      { href: "/sessions", label: "Live sessions", icon: "sessions", count: c.sessions, countLabel: "upcoming" },
      { href: "/payments", label: "Payments", icon: "payments" },
      { href: "/notifications", label: "Notifications", icon: "bell", count: c.unread, countLabel: "new" },
    ],
    you,
    // Saved is a tab because the deck's Save sends cards flying into it; Live sessions waits under More, its count on the badge.
    // Browse is a tab too (the user, 2026-12-12); a sixth tab squeezes the labels, so Library moves under More.
    tabs: ["/portal", "/matches", "/browse", "/saved"],
    other,
  };
});
