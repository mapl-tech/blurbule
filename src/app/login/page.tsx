import { Suspense } from "react";
import { redirect } from "next/navigation";
import { sitePathOrNull } from "@/lib/paths";
import { getCurrentUser } from "@/lib/auth";
import { googleConfigured, googleProblemText, googleStartHref } from "@/lib/google";
import { GoogleAgreementNote, LoginForm } from "@/components/AuthForms";
import { AuthLayout } from "@/components/AuthShowcase";
import { GoogleButton, OrDivider } from "@/components/GoogleButton";
import { SignedInPanel } from "@/components/SignedInPanel";

export const metadata = { title: "Log in" };

/**
 * The form is for guests: someone logged in goes on to ?next (a path on this site) or gets the way to their portal.
 * Continue with Google comes first when it's set up (lib/google.ts); someone new who presses it is signed up as a
 * learner, so the note under it says what that agrees to. A trip to Google that didn't work comes back here with ?google=,
 * which says what happened.
 */
async function LoginColumn({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const user = await getCurrentUser();
  const { next, google } = await searchParams;
  if (user) {
    if (sitePathOrNull(next)) redirect(next as string);
    return <SignedInPanel user={user} page="login" />;
  }
  const problem = googleProblemText(typeof google === "string" ? google : null);
  return (
    <>
      <h1 className="display display-2 mb-8 text-ink">Welcome back</h1>
      {problem && (
        <p className="notice notice-error mb-6" role="alert">
          {problem}
        </p>
      )}
      {googleConfigured() && (
        <>
          <GoogleButton href={googleStartHref({ from: "login", next: typeof next === "string" ? next : null })} />
          <GoogleAgreementNote lead="New here? Continuing with Google signs you up as a learner." />
          <OrDivider label="or log in with your email" />
        </>
      )}
      <LoginForm />
    </>
  );
}

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <AuthLayout formWidth="max-w-[440px]">
      <Suspense fallback={<div className="h-[420px]" />}>
        <LoginColumn searchParams={searchParams} />
      </Suspense>
    </AuthLayout>
  );
}
