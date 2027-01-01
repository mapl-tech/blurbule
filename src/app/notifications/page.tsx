import Link from "next/link";
import { Suspense } from "react";
import { after } from "next/server";
import { currentSide, requireUser } from "@/lib/auth";
import { listNotices, markNoticesRead, noNoticesText, type NoticeIconName } from "@/lib/notices";
import { vapidKeys } from "@/lib/notifications";
import { payoutWaitingNote } from "@/lib/payout-waiting";
import { PushToggle } from "@/components/PushToggle";
import { Bank, Coins, PlaySquare, Receipt } from "@/components/icons";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Notifications" };

async function Notifications() {
  const user = await requireUser(["learner", "expert"], "/notifications");
  // Someone who learns and teaches sees both sides' notices here, together, each marked with its side (the user,
  // 2026-12-17: "combined"); the page is the same in both portals. The list and its words are lib/notices.ts, which
  // the iPhone app's Notifications use too.
  const side = await currentSide(user);
  const pushKey = vapidKeys()?.publicKey;
  // While money of theirs waits on their payout details, what's missing is said once, at the top, rather than in each
  // weekly "$X is ready to send you" (lib/payout-waiting.ts; the Earnings page says it the same way).
  const [notices, waiting] = await Promise.all([listNotices(user, side), user.teaches ? payoutWaitingNote(user.id) : null]);
  // Seen once this page has been sent: unread ones are still marked as new here, and the count in the header clears.
  if (notices.some((n) => n.isNew)) after(async () => await markNoticesRead(user, side));

  return (
    <div className="container-page max-w-[760px] pt-8 md:pt-14">
      <h1 className="display display-2 text-ink">Notifications</h1>

      {/* The Earnings page's card for the same thing: amber edge, the bank, the one filled button (the user, 2027-01-01:
          "it can be shown once top of the screen"). */}
      {waiting && (
        <section
          aria-labelledby="payout-waiting-h"
          className="card mt-8 flex flex-col gap-4 rounded-[28px] border-amber p-5 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 items-start gap-3">
            <Bank className="mt-0.5 size-6 shrink-0 text-amber" />
            <div className="min-w-0">
              <h2 id="payout-waiting-h" className="text-body font-semibold text-ink">
                {waiting.title}
              </h2>
              <p className="mt-1 text-body text-ink-2">{waiting.line}</p>
            </div>
          </div>
          <Link href={waiting.href} className="btn btn-primary self-start whitespace-nowrap sm:self-auto">
            {waiting.cta}
          </Link>
        </section>
      )}

      {pushKey && (
        <section className={`card ${waiting ? "mt-6" : "mt-8"} rounded-[28px] px-5 py-4`} aria-label="Notifications on this device">
          <PushToggle publicKey={pushKey} />
        </section>
      )}

      {notices.length === 0 ? (
        <p className="mt-10 text-body text-ink-2">{noNoticesText(user, side)}</p>
      ) : (
        // Each notice on its own white card (the user, 2026-12-17: the Payments page as the model); new ones edged in peach.
        <ul role="list" className="mt-6 flex flex-col gap-3">
          {notices.map((n) => (
            <li key={n.id}>
              <Link
                href={n.href}
                className={`card group flex items-start gap-4 rounded-[28px] p-4 transition-[border-color,box-shadow] duration-150 ease-out hover:border-[var(--edge-peach)] hover:shadow-[var(--shadow-soft)] motion-reduce:transition-none sm:px-5 ${n.isNew ? "border-[var(--edge-peach)]" : ""}`}
              >
                {"photo" in n.picture ? (
                  // The tile is behind the photo, so one that can't be loaded leaves the tile, not a gap (components/BrokenPhotos.tsx).
                  <span aria-hidden className="size-14 shrink-0 overflow-hidden rounded-full bg-blush-100">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={n.picture.photo} alt="" className="size-full object-cover" />
                  </span>
                ) : (
                  // Money for an artist; for a learner, a tutorial (a report or checklist about it) or a payment. With no
                  // picture to show, a look's notice still says it's about a look (one deleted since, say).
                  <span aria-hidden className="grid size-14 shrink-0 place-items-center rounded-full bg-blush-100 text-rose-700">
                    <NoticeIcon icon={n.picture.icon} />
                  </span>
                )}
                {/* Beside the picture's top: a short notice centred on it, a long one running on below (design review,
                    2026-12-19: centred, the picture floated mid-way down a seven-line notice). */}
                <span className="flex min-h-14 min-w-0 flex-1 flex-col justify-center">
                  <span className="block text-body text-ink">
                    <span className="font-semibold group-hover:underline">{n.strong}</span>
                    {n.text}
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-2 text-label text-ink-2">
                    {n.ago}
                    {/* On both sides: which profile it's about (none for one about the whole account). */}
                    {n.sideTag && <span className="rounded-full border border-line px-2 text-tag font-semibold text-ink-2">{n.sideTag}</span>}
                  </span>
                </span>
                {n.isNew && <span className="shrink-0 rounded-full bg-rose-700 px-2.5 py-0.5 text-tag font-semibold text-white">New</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function NoticeIcon({ icon }: { icon: NoticeIconName | null }) {
  if (icon === "coins") return <Coins className="size-6" />;
  if (icon === "play") return <PlaySquare className="size-6" />;
  if (icon === "receipt") return <Receipt className="size-6" />;
  return null;
}

export default function NotificationsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Notifications />
    </Suspense>
  );
}
