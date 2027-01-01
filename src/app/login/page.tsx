import { Suspense } from "react";
import { redirect } from "next/navigation";
import { sitePathOrNull } from "@/lib/paths";
import { getCurrentUser } from "@/lib/auth";
import { googleConfigured, googleProblemText, googleStartHref } from "@/lib/google";
import { appleWebConfigured } from "@/lib/apple";
import { appleStartHref, appleWebProblemText } from "@/lib/apple-web";
import { ContinueAgreementNote, LoginForm } from "@/components/AuthForms";
import { AuthLayout } from "@/components/AuthShowcase";
import { AppleButton } from "@/components/AppleButton";
import { GoogleButton, OrDivider } from "@/components/GoogleButton";
import { continueLead } from "@/lib/sign-in-words";
import { SignedInPanel } from "@/components/SignedInPanel";

export const metadata = { title: "Log in", alternates: { canonical: "/login" } };

/**
 * The form is for guests: someone logged in goes on to ?next (a path on this site) or gets the way to their portal.
 * Continue with Apple, then Continue with Google, come first when they're set up (lib/apple-web.ts, lib/google.ts);
 * someone new who presses either is signed up as a learner, so the note under them says what that agrees to. A trip that
 * didn't work comes back here with ?apple= or ?google=, which says what happened.
 */
async function LoginColumn({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const user = await getCurrentUser();
  const { next, google, apple } = await searchParams;
  if (user) {
    if (sitePathOrNull(next)) redirect(next as string);
    return <SignedInPanel user={user} page="login" />;
  }
  const problem = googleProblemText(typeof google === "string" ? google : null) ?? appleWebProblemText(typeof apple === "string" ? apple : null);
  const ways = { apple: appleWebConfigured(), google: googleConfigured() };
  const to = typeof next === "string" ? next : null;
  return (
    <>
      <h1 className="display display-2 mb-8 text-ink">Welcome back</h1>
      {problem && (
        <p className="notice notice-error mb-6" role="alert">
          {problem}
        </p>
      )}
      {(ways.apple || ways.google) && (
        <>
          <div className="flex flex-col gap-3">
            {ways.apple && <AppleButton href={appleStartHref({ from: "login", next: to })} />}
            {ways.google && <GoogleButton href={googleStartHref({ from: "login", next: to })} />}
          </div>
          <ContinueAgreementNote lead={`New here? ${continueLead(ways)} signs you up as a learner.`} />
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
