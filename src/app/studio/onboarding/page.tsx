import { Suspense } from "react";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { faceAnswers, getFaceProfile } from "@/lib/queries";
import { parseShades } from "@/lib/face";
import { FaceProfileWizard } from "@/components/FaceProfileWizard";
import { ShareFace } from "@/components/ShareFace";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Your face profile" };

async function Onboarding({ searchParams }: { searchParams: PageProps<"/studio/onboarding">["searchParams"] }) {
  const user = await requireUser(["expert"], "/studio/onboarding");
  const sp = await searchParams;
  const existing = await getFaceProfile(user.id, "artist");
  if (existing && sp.retake !== "1") redirect("/studio");
  // Shades confirmed on the skin tone finder before signing up come along in the address: `depth=5&depth=6`.
  const fromFinder = parseShades(sp.depth);
  // Teaching after learning: the face photo they took as a learner is the one for this profile too (the user,
  // 2026-12-14: "only one picture will be taken whether they have 1 or 2 profiles"), once they agree to how it's used here.
  const learnerFace = user.learns && !existing ? await getFaceProfile(user.id, "learner") : undefined;
  if (learnerFace && sp.retake !== "1") return <ShareFace to="artist" photo={learnerFace.photo_front} />;
  // Someone who learns too takes one photo for both profiles.
  const both = user.learns;
  return (
    <FaceProfileWizard
      mode="expert"
      signedIn
      both={both}
      next={existing ? "/studio" : "/studio/profile?welcome=1"}
      shadesFromFinder={fromFinder}
      initial={existing ? faceAnswers(existing) : learnerFace ? faceAnswers(learnerFace) : null}
      note={
        both
          ? existing || learnerFace
            ? "You have one face photo for both your profiles, so a new one replaces it on your learner profile too."
            : "This one photo is for both your learner and artist profiles, so you won’t need another."
          : undefined
      }
    />
  );
}

export default function OnboardingPage(props: PageProps<"/studio/onboarding">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Onboarding searchParams={props.searchParams} />
    </Suspense>
  );
}
