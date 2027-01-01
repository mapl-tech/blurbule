import { Suspense, type ReactNode } from "react";
import { openedInPortal } from "@/lib/portal-links";
import { PortalStay } from "@/components/PortalStay";
import { currentSide, getCurrentUser, openedByApp } from "@/lib/auth";
import { getPortal } from "@/lib/portal";
import type { Side } from "@/lib/sides";
import { PortalSideNav } from "@/components/PortalNav";
import { PortalPhoneBar, PortalTopBar } from "@/components/PortalBars";
import { ConfirmEmailNote } from "@/components/ConfirmEmailNote";
import { PaymentIssues } from "@/components/PaymentNote";
import { paymentIssues } from "@/lib/payment-issues";
import { appCardWords } from "@/lib/card-words";
import { PageSide } from "@/components/useSide";

/** The artist's payment notes; in a page the iPhone app opened, the card is said to pay only for what's owed there. */
async function artistIssues(userId: string) {
  const [issues, inApp] = await Promise.all([paymentIssues(userId), openedByApp()]);
  return inApp ? issues.map((i) => ({ ...i, body: appCardWords(i.body) })) : issues;
}

/**
 * A portal page: from 1024px the portal's side menu sits beside the page; below that the page has the whole width and
 * the menu is in the portal's own bar (PortalPhoneBar). Someone not signed in (a visitor looking at their
 * matches) gets the page alone. `side`: the portal the page belongs to; pages both portals share (sessions,
 * notifications, account) leave it out and open in the one used last, except a booking, which opens in the portal of
 * the person's part in it (worked out as the page loads, so it can be a promise). Until the email is confirmed, every
 * page starts with a note saying where the link went. The site's footer isn't on a portal's pages (the user, 2026-12-20:
 * "remove the footer from the portal pages/tabs"); its legal pages are in the footer of the site's other pages, and
 * not in the header (the user, 2026-12-20: "take them out of the header").
 */
export function PortalFrame({ children, side }: { children: ReactNode; side?: Side | Promise<Side | undefined> }) {
  return (
    <Suspense fallback={<div aria-hidden className="min-h-[70svh]" />}>
      <Frame side={side}>{children}</Frame>
    </Suspense>
  );
}

async function Frame({ children, side }: { children: ReactNode; side?: Side | Promise<Side | undefined> }) {
  const user = await getCurrentUser();
  if (!user) return children;
  const wanted = await side;
  const current = await currentSide(user, wanted);
  const portal = await getPortal(user.id, current, user.learns && user.teaches, user.role === "admin");
  return (
    // In the portal's own colours (data-side; globals.css): blush for learners, the dark studio for artists.
    <div className="portal" data-side={current} data-no-footer="portal">
      {/* The header and its portal menu follow a page that says which portal it's in. */}
      {wanted && user.learns && user.teaches && <PageSide side={current} />}
      {/* Links to a look, an artist or booking open in the portal; between its pages the website's header stays away. */}
      <PortalStay />
      <PortalPhoneBar portal={portal} name={user.display_name} side={current} />
      <aside className="portal-side">
        <PortalSideNav portal={portal} name={user.display_name} side={current} />
      </aside>
      <div className="portal-main">
        <PortalTopBar portal={portal} name={user.display_name} />
        {/* Where "Skip to content" lands in a portal (app/layout.tsx SKIP_SCRIPT): past the side menu and the top bar. */}
        <div id="portal-page" tabIndex={-1} className="outline-none">
        {!user.email_verified_at && <ConfirmEmailNote email={user.email} artist={current === "artist"} />}
        {/* Payment details that need them (a payout sent back, a card declined or expiring), until they're fixed: each
            Artist portal page shows them under its own title (PaymentNote). In a page the iPhone app opened, in the
            app's words for the card, as the Payouts page says it (lib/card-words.ts appCardWords). */}
        <PaymentIssues issues={current === "artist" && user.teaches ? await artistIssues(user.id) : []}>{children}</PaymentIssues>
        </div>
      </div>
    </div>
  );
}

/**
 * One of the website's pages the portal opens (a look, an artist, booking: lib/portal-links.ts), in the portal's frame when
 * it was opened from there (?in=portal; the user, 2027-01-01: "pages opened from within the portal should have the portal
 * header. pages outside the portal should have the home page header"). In the portal used last; with the website's
 * header anywhere else, and for someone not signed in.
 */
export async function PortalIfAsked({ searchParams, children }: { searchParams: Promise<Record<string, string | string[] | undefined>>; children: ReactNode }) {
  return openedInPortal(await searchParams) ? <PortalFrame>{children}</PortalFrame> : children;
}
