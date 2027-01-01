import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser, homeFor } from "@/lib/auth";
import { appleStartHref, pendingAppleSignup } from "@/lib/apple-web";
import { AppleSignupForm } from "@/components/AuthForms";
import { AuthLayout } from "@/components/AuthShowcase";
import { AppleButton } from "@/components/AppleButton";

export const metadata = { title: "Finish signing up", robots: { index: false } };

/**
 * Someone new, back from Apple without a full name (Apple gives it only the first time someone uses their Apple Account
 * with Blurbule, and they can choose not to share it; lib/apple-web.ts): they add it, and the account is made, as a
 * learner like every account made with Apple or Google. The address is the one Apple gave, which may be Apple's own
 * forwarding address (Hide My Email): it's shown, so they can see what we'll write to. The sign-up waits 30 minutes;
 * after that, or in another browser, they start again with Apple. As /signup/google does for Google.
 */
async function FinishColumn() {
  const user = await getCurrentUser();
  if (user) redirect(await homeFor(user));
  const pending = await pendingAppleSignup();
  if (!pending) {
    return (
      <>
        <h1 className="display display-2 mb-3 text-ink">Let’s start again</h1>
        <p className="mb-8 text-body text-ink-2">
          This sign-up waited too long, or was started in another browser. It only takes a moment with Apple.
        </p>
        <AppleButton href={appleStartHref({ from: "signup" })} />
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
        You’re signing up with Apple as <span className="font-semibold text-ink [overflow-wrap:anywhere]">{pending.email}</span>. Add your
        full name below, and you’re in.
      </p>
      <AppleSignupForm email={pending.email} first={pending.first_name} last={pending.last_name} />
      <p className="mt-6 text-center text-small text-ink-2">
        Not you?{" "}
        <a href={appleStartHref({ from: "signup", next: pending.next, side })} className="font-semibold text-berry underline underline-offset-4">
          Use another Apple Account
        </a>
      </p>
    </>
  );
}

export default function FinishAppleSignupPage() {
  return (
    <AuthLayout formWidth="max-w-[480px]">
      <Suspense fallback={<div className="h-[560px]" />}>
        <FinishColumn />
      </Suspense>
    </AuthLayout>
  );
}
