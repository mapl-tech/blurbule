import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { findSubscriber } from "@/lib/newsletter";
import { leaveNewsletter } from "@/app/actions/newsletter";
import { NewsletterForm } from "@/components/NewsletterForm";

export const metadata: Metadata = { title: "Unsubscribe", robots: { index: false } };

/**
 * The newsletter's Unsubscribe button. One tap, no questions and no account needed; mail scanners open links by
 * themselves, so it's a button here rather than the link alone. Leaving stops the newsletter at once; the address stays,
 * marked unsubscribed with the time (the user, 2026-12-13), so our team can see who left and when.
 */
export default function UnsubscribePage(props: PageProps<"/newsletter/unsubscribe">) {
  return (
    <div className="container-page pt-10 pb-20 md:pt-16">
      <div className="mx-auto max-w-[34rem]">
        <Suspense fallback={<div className="h-40 animate-pulse rounded-[16px] bg-blush-100" aria-busy="true" aria-label="Loading" />}>
          <Unsubscribe searchParams={props.searchParams} />
        </Suspense>
      </div>
    </div>
  );
}

async function Unsubscribe({ searchParams }: { searchParams: PageProps<"/newsletter/unsubscribe">["searchParams"] }) {
  const { token, done } = await searchParams;
  const t = typeof token === "string" ? token : "";
  const sub = t ? await findSubscriber(t) : null;

  if (done || !sub || sub.status === "unsubscribed") {
    return (
      <>
        <h1 className="display display-2 text-ink">You&apos;re unsubscribed</h1>
        <p className="lede mt-4">
          {done
            ? "You won’t get another newsletter from us."
            : sub
              ? "You’ve already unsubscribed, so you won’t get another newsletter."
              : "This address isn’t on the newsletter list, so there’s nothing more to do."}
        </p>
        <h2 className="display display-4 mt-12 text-ink">Changed your mind?</h2>
        <div className="mt-4">
          <NewsletterForm />
        </div>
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
      <h1 className="display display-2 text-ink">Unsubscribe from the newsletter?</h1>
      <p className="lede mt-4">{sub.email} won&apos;t get the newsletter any more.</p>
      <form action={leaveNewsletter.bind(null, t)} className="mt-8">
        <button className="btn btn-primary btn-lg w-full sm:w-auto">Unsubscribe</button>
      </form>
      <p className="mt-4 text-small text-ink-2">
        This doesn&apos;t affect your Blurbule account, if you have one: account emails such as receipts and booking
        reminders still arrive.
      </p>
    </>
  );
}
