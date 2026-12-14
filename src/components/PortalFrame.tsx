import { Suspense, type ReactNode } from "react";
import { currentSide, getCurrentUser } from "@/lib/auth";
import { getPortal } from "@/lib/portal";
import type { Side } from "@/lib/sides";
import { PortalSideNav } from "@/components/PortalNav";
import { ConfirmEmailNote } from "@/components/ConfirmEmailNote";
import { PaymentNote } from "@/components/PaymentNote";
import { paymentIssues } from "@/lib/payment-issues";

/**
 * A portal page: from 1024px the portal's side menu sits beside the page; below that the page has the whole width and
 * the menu is the tab bar along the bottom (AppTabs, in the header). Someone not signed in (a visitor looking at their
 * matches) gets the page alone. `side`: the portal the page belongs to; pages both portals share (sessions,
 * notifications, account) leave it out and open in the one used last. Until the email is confirmed, every page starts
 * with a note saying where the link went.
 */
export function PortalFrame({ children, side }: { children: ReactNode; side?: Side }) {
  return (
    <Suspense fallback={<div aria-hidden className="min-h-[70svh]" />}>
      <Frame side={side}>{children}</Frame>
    </Suspense>
  );
}

async function Frame({ children, side }: { children: ReactNode; side?: Side }) {
  const user = await getCurrentUser();
  if (!user) return children;
  const current = await currentSide(user, side);
  const portal = await getPortal(user.id, current, user.learns && user.teaches, user.role === "admin");
  return (
    <div className="portal">
      <aside className="portal-side">
        <PortalSideNav portal={portal} name={user.display_name} />
      </aside>
      <div className="portal-main">
        {!user.email_verified_at && <ConfirmEmailNote email={user.email} artist={current === "artist"} />}
        {/* Payment details that need them (a payout sent back, a card declined or expiring): until they're fixed. */}
        {current === "artist" && user.teaches && <PaymentNote issues={await paymentIssues(user.id)} />}
        {children}
      </div>
    </div>
  );
}
