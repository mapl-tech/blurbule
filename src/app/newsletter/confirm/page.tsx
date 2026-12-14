import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { findSubscriber } from "@/lib/newsletter";
import { confirmNewsletter } from "@/app/actions/newsletter";
import { NewsletterForm } from "@/components/NewsletterForm";

export const metadata: Metadata = { title: "Confirm your newsletter", robots: { index: false } };

/**
 * Where the confirmation email's link lands. It asks for one tap rather than confirming on opening, because mail
 * scanners open links by themselves, and only the person should be able to say yes.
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
          Confirmation links work for a week. Enter your email and we&apos;ll send you a new one.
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
        <h1 className="display display-2 text-ink">You&apos;re subscribed</h1>
        <p className="lede mt-4">
          The newsletter will go to {sub.email}. Every one has an Unsubscribe button, if you change your mind.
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
      <h1 className="display display-2 text-ink">Confirm your newsletter</h1>
      <p className="lede mt-4">
        We’ll send it to {sub.email}, with new guides from the blog and the latest tutorials from our artists.
      </p>
      <form action={confirmNewsletter.bind(null, t)} className="mt-8">
        <button className="btn btn-primary btn-lg w-full sm:w-auto">Yes, send me the newsletter</button>
      </form>
      <p className="mt-4 text-small text-ink-2">Didn&apos;t ask for it? Close this page, and you won&apos;t hear from us.</p>
    </>
  );
}
