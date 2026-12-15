import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { findSubscriber } from "@/lib/newsletter";
import { confirmNewsletter } from "@/app/actions/newsletter";
import { NewsletterForm } from "@/components/NewsletterForm";
import { SubmitOnOpen } from "@/components/SubmitOnOpen";

export const metadata: Metadata = { title: "Confirm your newsletter", robots: { index: false } };

/**
 * Where the confirmation email's link lands: following it is the yes (the user, 2026-12-15: "clicking the confirmation
 * link should suffice as accepting, dont add too many steps"). The page confirms as it opens in the person's browser
 * (SubmitOnOpen); mail scanners, which open links without running the page, don't confirm anyone.
 */
export default function ConfirmPage(props: PageProps<"/newsletter/confirm">) {
  return (
    <div className="container-page pt-10 pb-20 md:pt-16">
      <div className="mx-auto max-w-[34rem]">
        <Suspense fallback={<div className="h-40 animate-pulse rounded-[16px] bg-blush-100" aria-busy="true" aria-label="Loading" />}>
          <Confirm searchParams={props.searchParams} />
        </Suspense>
      </div>
    </div>
  );
}

async function Confirm({ searchParams }: { searchParams: PageProps<"/newsletter/confirm">["searchParams"] }) {
  const { token } = await searchParams;
  const t = typeof token === "string" ? token : "";
  const sub = t ? await findSubscriber(t) : null;

  if (!sub) {
    return (
      <>
        <h1 className="display display-2 text-ink">This link has expired</h1>
        <p className="lede mt-4">
          Confirmation links work for a week. Enter your email and we’ll send you a new one.
        </p>
        <div className="mt-8">
          <NewsletterForm />
        </div>
      </>
    );
  }

  if (sub.status === "subscribed") {
    return (
      <>
        <h1 className="display display-2 text-ink">You’re subscribed</h1>
        <p className="lede mt-4">
          The newsletter will go to {sub.email}. Every one has an Unsubscribe button, if you change your mind.
        </p>
        <p className="mt-4 text-small text-ink-2">
          Didn’t ask for it?{" "}
          <Link href={`/newsletter/unsubscribe?token=${encodeURIComponent(t)}`} className="link font-semibold">
            Unsubscribe
          </Link>
          , and you won’t hear from us.
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
          <Link href="/blog" className="btn btn-primary">
            Read the blog
          </Link>
          <Link href="/start" className="link inline-flex min-h-11 items-center text-base">
            Find my matches
          </Link>
        </div>
      </>
    );
  }

  return (
    <>
      <h1 className="display display-2 text-ink">Confirming your newsletter</h1>
      <p className="lede mt-4" role="status">
        Adding {sub.email}, for new guides from the blog and the latest looks from our artists.
      </p>
      <form action={confirmNewsletter.bind(null, t)} className="mt-8">
        <SubmitOnOpen />
      </form>
    </>
  );
}
