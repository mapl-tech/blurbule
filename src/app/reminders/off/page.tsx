import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { findReminderReader } from "@/lib/start-reminders";
import { leaveStartReminders } from "@/app/actions/start-reminders";

export const metadata: Metadata = { title: "Turn off reminders", robots: { index: false } };

/**
 * The Unsubscribe button in the reminders to get started (lib/start-reminders.ts). One tap, no log-in; mail scanners
 * open links by themselves, so it's a button here rather than the link alone.
 */
export default function RemindersOffPage(props: PageProps<"/reminders/off">) {
  return (
    <div className="container-page pt-10 pb-20 md:pt-16">
      <div className="mx-auto max-w-[34rem]">
        <Suspense fallback={<div className="h-40 animate-pulse rounded-[16px] bg-blush-100" aria-busy="true" aria-label="Loading" />}>
          <RemindersOff searchParams={props.searchParams} />
        </Suspense>
      </div>
    </div>
  );
}

async function RemindersOff({ searchParams }: { searchParams: PageProps<"/reminders/off">["searchParams"] }) {
  const { token, done } = await searchParams;
  const t = typeof token === "string" ? token : "";
  const reader = t ? await findReminderReader(t) : null;

  if (done || !reader || reader.off) {
    return (
      <>
        <h1 className="display display-2 text-ink">Reminders off</h1>
        <p className="lede mt-4">
          {done || reader ? "You won’t get another reminder to get started." : "This link doesn’t match an account, so there’s nothing more to do."}
        </p>
        <p className="mt-8 text-small text-ink-2">
          <Link href="/" className="link">
            Back to Blurbule
          </Link>
        </p>
      </>
    );
  }

  return (
    <>
      <h1 className="display display-2 text-ink">Turn off these reminders?</h1>
      <p className="lede mt-4">{reader.email} won’t get any more reminders to get started.</p>
      <form action={leaveStartReminders.bind(null, t)} className="mt-8">
        <button className="btn btn-primary btn-lg w-full sm:w-auto">Turn them off</button>
      </form>
      <p className="mt-4 text-small text-ink-2">
        Account emails, such as receipts and booking reminders, still arrive. The newsletter, if you get it, has its own Unsubscribe button.
      </p>
    </>
  );
}
