import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { faceAnswers, getFaceProfile } from "@/lib/queries";
import { parseShades } from "@/lib/face";
import { FaceProfileWizard } from "@/components/FaceProfileWizard";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Find your match" };

async function StartFlow({ searchParams }: { searchParams: PageProps<"/start">["searchParams"] }) {
  const user = await getCurrentUser();
  const sp = await searchParams;
  // Shades confirmed on the skin tone finder come along in the address: `depth=5&depth=6`.
  const fromFinder = parseShades(sp.depth);
  // Someone who only teaches is offered learning first: the same account can do both.
  if (user && !user.learns) redirect("/learn");
  const existing = user ? await getFaceProfile(user.id, "learner") : undefined;
  // "Find my matches" for someone who has them: their matches. Setting up again is "Retake photo" on their face profile.
  if (existing && sp.retake !== "1") redirect("/matches");
  // Learning after teaching: their artist answers carry over, and the photos are a new set, private to them.
  const carried = user?.teaches && !existing ? await getFaceProfile(user.id, "artist") : undefined;
  return (
    <FaceProfileWizard
      mode="learner"
      signedIn={!!user}
      // Signed up to learn and teach: their artist photos come next.
      next={sp.then === "artist" && user?.teaches ? "/studio/onboarding" : "/matches"}
      shadesFromFinder={fromFinder}
      initial={existing ? faceAnswers(existing) : carried ? faceAnswers(carried) : null}
      note={
        carried
          ? "We’ve filled in your answers from your artist profile, so just check them as you go. This selfie is only for finding your matches, and it stays private. Your artist photo stays as it is."
          : user?.teaches
            ? "This selfie is only for finding your matches, and it stays private. Your artist photo is a separate one."
            : undefined
      }
    />
  );
}

export default function StartPage(props: PageProps<"/start">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <StartFlow searchParams={props.searchParams} />
    </Suspense>
  );
}
