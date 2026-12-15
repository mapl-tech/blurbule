import { Suspense } from "react";
import { redirect } from "next/navigation";
import { sitePathOrNull } from "@/lib/paths";
import { getCurrentUser } from "@/lib/auth";
import { parseShades } from "@/lib/face";
import { googleConfigured, googleProblemText, googleStartHref } from "@/lib/google";
import { SignupForm } from "@/components/AuthForms";
import { AuthShowcase } from "@/components/AuthShowcase";
import { GoogleButton, OrDivider } from "@/components/GoogleButton";
import { SignedInPanel } from "@/components/SignedInPanel";

export const metadata = { title: "Create your account" };

/**
 * The form is for guests: someone logged in goes on to ?next (a path on this site) or gets the way to their portal,
 * with the side they came to sign up for (?role) offered first if their account isn't on it yet. Continue with Google
 * comes first when it's set up: it carries ?next, ?role and the skin tone finder's shades (?depth) through Google to the
 * page where they finish (/signup/google).
 */
async function SignupColumn({ searchParams }: { searchParams: PageProps<"/signup">["searchParams"] }) {
  const user = await getCurrentUser();
  const { next, role, google, depth } = await searchParams;
  if (user) {
    if (sitePathOrNull(next)) redirect(next as string);
    return <SignedInPanel user={user} page="signup" wants={role === "expert" ? "artist" : role === "learner" ? "learner" : undefined} />;
  }
  const problem = googleProblemText(typeof google === "string" ? google : null);
  return (
    <>
      <h1 className="display display-2 mb-3 text-ink">Create your account</h1>
      <p className="mb-8 text-body text-ink-2">
        {role === "expert"
          ? "Free to join, and you set your own prices."
          : "Free to join. You only pay when you unlock a tutorial or book a live session."}
      </p>
      {problem && (
        <p className="notice notice-error mb-6" role="alert">
          {problem}
        </p>
      )}
      {googleConfigured() && (
        <>
          <GoogleButton
            href={googleStartHref({
              from: "signup",
              next: typeof next === "string" ? next : null,
              side: role === "expert" ? "artist" : null,
              shades: parseShades(depth),
            })}
          />
          <OrDivider label="or sign up with your email" />
        </>
      )}
      <SignupForm />
    </>
  );
}

export default function SignupPage({ searchParams }: PageProps<"/signup">) {
  return (
    <div className="container-page grid gap-12 py-12 md:py-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:items-center lg:gap-20">
      <div className="mx-auto w-full max-w-[480px] lg:mx-0 lg:justify-self-end">
        <Suspense fallback={<div className="h-[640px]" />}>
          <SignupColumn searchParams={searchParams} />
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
