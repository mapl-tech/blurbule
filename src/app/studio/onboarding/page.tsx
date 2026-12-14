import { Suspense } from "react";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { faceAnswers, getFaceProfile } from "@/lib/queries";
import { parseShades } from "@/lib/face";
import { FaceProfileWizard } from "@/components/FaceProfileWizard";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Your face profile" };

async function Onboarding({ searchParams }: { searchParams: PageProps<"/studio/onboarding">["searchParams"] }) {
  const user = await requireUser(["expert"], "/studio/onboarding");
  const sp = await searchParams;
  const existing = await getFaceProfile(user.id, "artist");
  if (existing && sp.retake !== "1") redirect("/studio");
  // Shades confirmed on the skin tone finder before signing up come along in the address: `depth=5&depth=6`.
  const fromFinder = parseShades(sp.depth);
  // Teaching after learning: their learner answers carry over, and the photo is a new one, private like the first.
  const carried = user.learns && !existing ? await getFaceProfile(user.id, "learner") : undefined;
  return (
    <FaceProfileWizard
      mode="expert"
      signedIn
      next={existing ? "/studio" : "/studio/profile?welcome=1"}
      shadesFromFinder={fromFinder}
      initial={existing ? faceAnswers(existing) : carried ? faceAnswers(carried) : null}
      note={
        carried
          ? "We’ve filled in your answers from your learner profile, so just check them as you go. This photo matches you with learners, who never see it. Your learner selfie stays as it is."
          : user.learns
            ? "This photo matches you with learners, who never see it. Your learner selfie stays as it is."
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
