import { Suspense } from "react";
import { redirect } from "next/navigation";
import { sitePathOrNull } from "@/lib/paths";
import { getCurrentUser } from "@/lib/auth";
import { parseShades } from "@/lib/face";
import { googleConfigured, googleProblemText, googleStartHref } from "@/lib/google";
import { FREE_LOOKS } from "@/lib/look-spot-rules";
import { ArtistSignupShowcase } from "@/components/ArtistSignupShowcase";
import { GoogleAgreementNote, SignupForm } from "@/components/AuthForms";
import { AuthLayout, DeckAside } from "@/components/AuthShowcase";
import { GoogleButton, OrDivider } from "@/components/GoogleButton";
import { Check } from "@/components/icons";
import { SignedInPanel } from "@/components/SignedInPanel";

export const metadata = { title: "Create your account" };

/**
 * The form is for guests: someone logged in goes on to ?next (a path on this site) or gets the way to their portal,
 * with the side they came to sign up for (?role) offered first if their account isn't on it yet. Continue with Google
 * comes first when it's set up: it signs them up as a learner, like every account made with Google (lib/google.ts),
 * carrying ?next and the skin tone finder's shades (?depth) through Google; someone with "Teach makeup" ticked (ticked
 * from the start on ?role=expert) goes on to add teaching to the account (/teach).
 */
async function SignupColumn({ searchParams }: { searchParams: PageProps<"/signup">["searchParams"] }) {
  const user = await getCurrentUser();
  const { next, role, google, depth } = await searchParams;
  if (user) {
    if (sitePathOrNull(next)) redirect(next as string);
    return <SignedInPanel user={user} page="signup" wants={role === "expert" ? "artist" : role === "learner" ? "learner" : undefined} />;
  }
  const problem = googleProblemText(typeof google === "string" ? google : null);
  const artist = role === "expert";
  // A problem with Google, and the Google button: while "Teach makeup" is ticked, on this page or the artist one, one
  // that adds teaching once the account exists.
  const googleBlock = (teach: boolean) => (
    <>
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
              side: teach ? "artist" : null,
              shades: parseShades(depth),
            })}
          />
          <GoogleAgreementNote lead={teach ? "With Google, your account starts as a learner, and you add teaching right after." : undefined} />
          <OrDivider label="or sign up with your email" />
        </>
      )}
    </>
  );
  return (
    <>
      {/* The header's "Start teaching" leads to this page, and its "Find my matches" is the learners' way in: neither
          belongs above the artist sign-up, so the header's button steps aside here, as it does on /start
          (.header-cta in globals.css). */}
      {artist && <span hidden data-hide-header-cta />}
      <SignupForm
        // The heading for anyone signing up; someone who came to teach reads the artist one instead, for as long as
        // "Teach makeup" stays ticked below (the form keeps the choice).
        intro={
          <>
            <h1 className="display display-2 mb-3 text-balance text-ink">Create your account</h1>
            <p className="mb-8 text-body text-ink-2">Free to join. You only pay when you unlock a tutorial or book a live session.</p>
          </>
        }
        artistIntro={
          artist ? (
            <>
              {/* Someone who came to teach reads the words of the button they pressed ("Create my artist account", on the
                  artist page), and the reassurance they read there (the user, 2026-12-20: "/signup?role=expert needs to look
                  more award winning"). "Free to join" is already in the line above, so it isn't ticked again. */}
              <h1 className="display display-2 mb-4 text-balance text-ink">Create your artist account</h1>
              <p className="mb-5 text-body text-ink-2">
                {/* The user, 2026-12-18: "teach from the comfort of your home" / "make money straight from your couch", then "shouldnt be exact and redundant, use common sense and creativty": each place says */}
                Free to join, and you set your own prices. Your couch can be your studio.
              </p>
              <ul role="list" className="s-checks su-checks mb-8">
                <li>
                  <Check />
                  Your first {FREE_LOOKS} looks are free
                </li>
                <li>
                  <Check />
                  No following needed
                </li>
              </ul>
            </>
          ) : undefined
        }
        before={googleBlock(false)}
        artistBefore={googleBlock(true)}
      />
    </>
  );
}

/**
 * Beside the form from 1024px up: for someone who came to teach, the artist showcase, which stays in view as the form
 * scrolls; for everyone else, the matches deck. It depends on ?role, so it waits in its own Suspense, holding the
 * column's place.
 */
async function SignupAside({ searchParams }: { searchParams: PageProps<"/signup">["searchParams"] }) {
  const { role } = await searchParams;
  if (role !== "expert") return <DeckAside />;
  return (
    <div className="hidden lg:block lg:self-stretch">
      <ArtistSignupShowcase />
    </div>
  );
}

export default function SignupPage({ searchParams }: PageProps<"/signup">) {
  return (
    <AuthLayout
      formWidth="max-w-[480px]"
      aside={
        <Suspense fallback={<div className="hidden lg:block" />}>
          <SignupAside searchParams={searchParams} />
        </Suspense>
      }
    >
      <Suspense fallback={<div className="h-[640px]" />}>
        <SignupColumn searchParams={searchParams} />
      </Suspense>
    </AuthLayout>
  );
}
