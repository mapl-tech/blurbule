import { Suspense } from "react";
import { redirect } from "next/navigation";
import { sitePathOrNull } from "@/lib/paths";
import { getCurrentUser } from "@/lib/auth";
import { googleConfigured, googleProblemText, googleStartHref } from "@/lib/google";
import { LoginForm } from "@/components/AuthForms";
import { AuthShowcase } from "@/components/AuthShowcase";
import { GoogleButton, OrDivider } from "@/components/GoogleButton";
import { SignedInPanel } from "@/components/SignedInPanel";

export const metadata = { title: "Log in" };

/**
 * The form is for guests: someone logged in goes on to ?next (a path on this site) or gets the way to their portal.
 * Continue with Google comes first when it's set up (lib/google.ts); a trip to Google that didn't work comes back here
 * with ?google=, which says what happened.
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
          <OrDivider label="or log in with your email" />
        </>
      )}
      <LoginForm />
    </>
  );
}

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <div className="container-page grid gap-12 py-12 md:py-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:items-center lg:gap-20">
      <div className="mx-auto w-full max-w-[440px] lg:mx-0 lg:justify-self-end">
        <Suspense fallback={<div className="h-[420px]" />}>
          <LoginColumn searchParams={searchParams} />
        </Suspense>
      </div>
      <div className="hidden lg:block">
        <Suspense fallback={<div className="aspect-[8/5] rounded-[16px] bg-blush-100" />}>
          <AuthShowcase order="newest" />
        </Suspense>
      </div>
    </div>
  );
}
