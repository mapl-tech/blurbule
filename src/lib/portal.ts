import { cache } from "react";
import { one } from "@/lib/db";
import { SIDE_HOME, type Side } from "@/lib/sides";
import { openedByApp } from "@/lib/auth";
import { LISTED } from "@/lib/card-sql";

/**
 * The two portals: everything a learner or an artist has on the site, in one menu. The side menu shows all of it on a
 * computer (PortalFrame); below 1024px it's a menu in the portal's own bar (PortalPhoneBar).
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
  | "plus"
  | "tour";

/** A place in a portal's menu. `tour`: what the learner's first-time tour calls it (SiteTour), marked on its row. */
export type PortalLink = { href: string; label: string; icon: PortalIcon; count?: number; countLabel?: string; tour?: "saved" | "library" | "sessions" };

export type Portal = {
  kind: "learner" | "artist";
  /** "Learner portal" or "Artist portal": the menu's heading and the header's link. */
  title: string;
  home: string;
  /** The day-to-day places, then the person's own settings. */
  main: PortalLink[];
  you: PortalLink[];
  /**
   * For someone on both sides, the switch to their other portal. Someone on one side gets no card to join the other in
   * their menu (see otherSide).
   */
  other?: PortalLink;
};

export const LEARNER_PORTAL = "Learner portal";
export const ARTIST_PORTAL = "Artist portal";

/** Each portal's name and first page: the website's header leads there (SiteHeader). */
export const PORTAL_DOOR: Record<Side, { title: string; home: string }> = {
  learner: { title: LEARNER_PORTAL, home: SIDE_HOME.learner },
  artist: { title: ARTIST_PORTAL, home: SIDE_HOME.artist },
};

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
/**
 * SQL: the notices someone sees on their Notifications page and counts in the bell. Someone who learns and teaches sees
 * both sides' together (the user, 2026-12-17: "combined"), each marked with the side it's about; anyone else, their own.
 */
export const noticesSql = (side: Side, both: boolean) => (both ? `(${noticeSideSql("learner")} OR ${noticeSideSql("artist")})` : noticeSideSql(side));

/**
 * SQL: whether a notice can be shown (notices.ts noticeList): it's about a payout or our team's review, or its look is
 * still there, or the other person is (the new match, or the other side of its session); and a new match only while
 * that artist can be found (not hidden, their tax information given). The counts beside Notifications, on the website
 * and in the app, count only these, so a notice the list leaves out can't keep "1 new" there with nothing new to see,
 * which opening the list never cleared (2026-12-30).
 */
export const noticeVisibleSql = `((n.kind IN ('payout', 'moderation')
    OR EXISTS (SELECT 1 FROM looks vl WHERE vl.id = n.look_id)
    OR (n.kind = 'new_match' AND EXISTS (SELECT 1 FROM users vu WHERE vu.id = n.expert_id))
    OR (n.kind <> 'new_match' AND EXISTS (SELECT 1 FROM bookings vb JOIN users vu ON vu.id = CASE WHEN vb.expert_id = n.user_id THEN vb.user_id ELSE vb.expert_id END WHERE vb.id = n.booking_id)))
  AND NOT (n.kind = 'new_match' AND NOT EXISTS (SELECT 1 FROM expert_profiles he WHERE he.user_id = n.expert_id AND he.hidden_at IS NULL AND ${LISTED("he")})))`;

export const noticeSideSql = (side: Side) =>
  side === "artist"
    ? `((n.kind IN ('look_verified','look_changes','payout','look_video','moderation','try_artist') AND NOT ${LEARNER_NOTICE_SQL}) OR EXISTS (SELECT 1 FROM bookings nb WHERE nb.id = n.booking_id AND nb.expert_id = n.user_id))`
    : `(n.kind IN ('new_match','try_learner') OR ${LEARNER_NOTICE_SQL} OR ${ACCOUNT_NOTICE_SQL} OR EXISTS (SELECT 1 FROM bookings nb WHERE nb.id = n.booking_id AND nb.user_id = n.user_id))`;

/**
 * The link to the other side: the switch, for someone on both. Nobody else's menu has a card to join the other side:
 * not a learner's "Teach on Blurbule" (the user had it removed, 2026-12-11; the Overview's "Good with a brush?" card
 * leads to /teach), nor an artist's "Learn on Blurbule" (the user, 2026-12-19: "remove"). An artist still finds
 * /learn on a look's or an artist's page and in the signed-in panel's "Start learning".
 */
function otherSide(side: Side, both: boolean): Portal["other"] {
  if (!both) return undefined;
  const to: Side = side === "artist" ? "learner" : "artist";
  return { href: SIDE_HOME[to], label: to === "artist" ? `Switch to ${ARTIST_PORTAL}` : `Switch to ${LEARNER_PORTAL}`, icon: "swap" };
}

/**
 * One side's portal. Per request: the header and the side menu both ask, and the counts are read once. `both`: they're
 * on both sides, so the menu offers the switch; `staff`: an admin, whose menu has the Admin link.
 */
export const getPortal = cache(async (userId: string, side: Side, both = false, staff = false): Promise<Portal> => {
  const now = new Date().toISOString();
  const other = otherSide(side, both);
  if (side === "artist") {
    const c = (await one<{ sessions: number; unread: number }>(
      `SELECT (SELECT COUNT(*) FROM bookings WHERE expert_id = ? AND status IN ('confirmed','requested') AND ends_at > ?) AS sessions,
              (SELECT COUNT(*) FROM notifications n WHERE n.user_id = ? AND n.read_at IS NULL AND ${noticesSql("artist", both)} AND ${noticeVisibleSql}) AS unread`,
      userId,
      now,
      userId,
    ))!;
    return {
      kind: "artist",
      ...PORTAL_DOOR.artist,
      main: [
        { href: "/studio", label: "Overview", icon: "home" },
        { href: "/studio/looks", label: "Looks", icon: "looks" },
        { href: "/sessions", label: "Live sessions", icon: "sessions", count: c.sessions, countLabel: "upcoming" },
        { href: "/studio/live", label: "Availability", icon: "calendar" },
        { href: "/studio/earnings", label: "Earnings", icon: "coins" },
        { href: "/studio/payouts", label: "Payouts", icon: "bank" },
      ],
      // Notifications sit with Account: the same page in both portals, with both sides' notices for someone on both
      // (the user, 2026-12-17: "combined and adjust the arrangement on the left side bar accordingly").
      you: [
        { href: "/studio/profile", label: "Artist profile", icon: "person" },
        // Their face, as learners are matched to it: in the artist menu too, not only the learner one (the user, 2026-12-31:
        // "i had both learner and artist profile and deleted the learner, now on the left tab i no longer see my face
        // profile"). /profile shows the artist's face when they're in the studio (lib/auth profileSide).
        { href: "/profile", label: "Face profile", icon: "face" },
        { href: "/notifications", label: "Notifications", icon: "bell", count: c.unread, countLabel: "new" },
        { href: "/account", label: "Account", icon: "account" },
      ],
      other,
    };
  }
  const c = (await one<{ sessions: number; unread: number }>(
    `SELECT (SELECT COUNT(*) FROM bookings WHERE user_id = ? AND status IN ('confirmed','requested') AND ends_at > ?) AS sessions,
            (SELECT COUNT(*) FROM notifications n WHERE n.user_id = ? AND n.read_at IS NULL AND ${noticesSql("learner", both)} AND ${noticeVisibleSql}) AS unread`,
    userId,
    now,
    userId,
  ))!;
  const you: PortalLink[] = [
    { href: "/profile", label: "Face profile", icon: "face" },
    { href: "/notifications", label: "Notifications", icon: "bell", count: c.unread, countLabel: "new" },
    { href: "/account", label: "Account", icon: "account" },
  ];
  // The first-time tour again (SiteTour), from the learner's own settings, as in the app; not in a page the app opened,
  // which has the app's own tour.
  if (!(await openedByApp())) you.push({ href: "/matches?tour=1", label: "Take the tour", icon: "tour" });
  if (staff) you.push({ href: "/admin", label: "Admin", icon: "shield" });
  return {
    kind: "learner",
    ...PORTAL_DOOR.learner,
    main: [
      { href: "/portal", label: "Overview", icon: "home" },
      { href: "/matches", label: "Matches", icon: "matches" },
      { href: "/browse", label: "Browse", icon: "browse" },
      { href: "/saved", label: "Saved", icon: "saved", tour: "saved" },
      { href: "/library", label: "Library", icon: "library", tour: "library" },
      { href: "/sessions", label: "Live sessions", icon: "sessions", count: c.sessions, countLabel: "upcoming", tour: "sessions" },
      { href: "/payments", label: "Payments", icon: "payments" },
    ],
    you,
    other,
  };
});
