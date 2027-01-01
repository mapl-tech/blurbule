import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser, homeFor } from "@/lib/auth";
import { googleStartHref, pendingSignup } from "@/lib/google";
import { GoogleSignupForm } from "@/components/AuthForms";
import { AuthLayout } from "@/components/AuthShowcase";
import { GoogleButton } from "@/components/GoogleButton";

export const metadata = { title: "Finish signing up", robots: { index: false } };

/**
 * Someone new, back from Google without a full name the sign-up form would take (lib/google.ts; everyone else is signed
 * up straight away): they add it, and the account is made, as a learner like every account made with Google. The
 * sign-up waits 30 minutes; after that, or in another browser, they start again with Google.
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
        You’re signing up with Google as <span className="font-semibold text-ink">{pending.email}</span>. Add your full name below, and
        you’re in.
      </p>
      <GoogleSignupForm email={pending.email} first={pending.first_name} last={pending.last_name} />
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
    <AuthLayout formWidth="max-w-[480px]">
      <Suspense fallback={<div className="h-[560px]" />}>
        <FinishColumn />
      </Suspense>
    </AuthLayout>
  );
}
