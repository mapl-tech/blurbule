"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ResendLinkForm } from "@/components/AccountForms";
import { Envelope } from "@/components/icons";
import { isBare } from "@/components/PortalNav";

/**
 * Until someone confirms their email: at the top of every portal page, where the link went and what it unlocks, the
 * link again, and a way to fix a mistyped address. Not on the account page, which says the same in its email section,
 * nor in a video room or an artist's first set-up, which have the whole screen.
 */
export function ConfirmEmailNote({ email, artist }: { email: string; artist: boolean }) {
  const pathname = usePathname();
  if (isBare(pathname) || pathname === "/account") return null;
  return (
    <section aria-labelledby="confirm-note-h" className="container-page pt-6 md:pt-8">
      <div className="confirm-note">
        <Envelope className="mt-0.5 size-6 text-rose-700 md:mt-0" />
        <div className="min-w-0 flex-1 basis-[calc(100%-40px)] md:basis-0">
          <h2 id="confirm-note-h" className="text-body font-semibold text-ink">
            Check your inbox
          </h2>
          <p className="mt-1 text-small text-ink-2">
            We sent a link to <span className="font-semibold text-ink [overflow-wrap:anywhere]">{email}</span>. Open it to confirm your email
            {artist ? ", so news about your bookings and payouts reaches you." : ", so you can unlock tutorials and book live sessions."}{" "}
            <Link href="/account#email" className="link whitespace-nowrap">
              Wrong address?
            </Link>
          </p>
        </div>
        <div className="shrink-0 pl-10 md:pl-0">
          <ResendLinkForm label="Send it again" />
        </div>
      </div>
    </section>
  );
}
