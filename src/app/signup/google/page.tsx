import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser, homeFor } from "@/lib/auth";
import { googleStartHref, pendingSignup } from "@/lib/google";
import { GoogleSignupForm } from "@/components/AuthForms";
import { AuthShowcase } from "@/components/AuthShowcase";
import { GoogleButton } from "@/components/GoogleButton";

export const metadata = { title: "Finish signing up" };

/**
 * Someone new, back from Google (lib/google.ts): they confirm their name and choose to learn, teach or both, and the
 * account is made. The sign-up waits 30 minutes; after that, or in another browser, they start again with Google.
 */
async function FinishColumn() {
  const user = await getCurrentUser();
  if (user) redirect(await homeFor(user));
  const pending = await pendingSignup();
  if (!pending) {
    return (
      <>
        <h1 className="display display-2 mb-3 text-ink">Let’s start again</h1>
        <p className="mb-8 text-body text-ink-2">
          This sign-up waited too long, or was started in another browser. It only takes a moment with Google.
        </p>
        <GoogleButton href={googleStartHref({ from: "signup" })} />
        <p className="mt-6 text-center text-small text-ink-2">
          Or{" "}
          <Link href="/signup" className="font-semibold text-berry underline underline-offset-4">
            sign up with your email
          </Link>
          .
        </p>
      </>
    );
  }
  const side = pending.sides === "artist" ? "artist" : pending.sides === "learner" ? "learner" : null;
  return (
    <>
      <h1 className="display display-2 mb-3 text-ink">Almost there</h1>
      <p className="mb-8 text-body text-ink-2">
        You’re signing up with Google as <span className="font-semibold text-ink">{pending.email}</span>. Check your name, and tell us what
        you’re here for.
      </p>
      <GoogleSignupForm email={pending.email} first={pending.first_name} last={pending.last_name} side={side} />
      <p className="mt-6 text-center text-small text-ink-2">
        Not you?{" "}
        <a href={googleStartHref({ from: "signup", next: pending.next, side })} className="font-semibold text-berry underline underline-offset-4">
          Use another Google account
        </a>
      </p>
    </>
  );
}

export default function FinishGoogleSignupPage() {
  return (
    <div className="container-page grid gap-12 py-12 md:py-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:items-center lg:gap-20">
      <div className="mx-auto w-full max-w-[480px] lg:mx-0 lg:justify-self-end">
        <Suspense fallback={<div className="h-[640px]" />}>
          <FinishColumn />
        </Suspense>
      </div>
      <div className="hidden lg:block">
        <Suspense fallback={<div className="aspect-[8/5] rounded-[16px] bg-blush-100" />}>
          <AuthShowcase order="oldest" />
        </Suspense>
      </div>
    </div>
  );
}
