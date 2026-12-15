import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { faceAnswers, getFaceProfile } from "@/lib/queries";
import { parseShades } from "@/lib/face";
import { FaceProfileWizard } from "@/components/FaceProfileWizard";
import { ShareFace } from "@/components/ShareFace";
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
  // Learning after teaching: the face photo they took as an artist is the one for this profile too (the user, 2026-12-14:
  // "only one picture will be taken whether they have 1 or 2 profiles"), once they agree to how it's used here.
  const artistFace = user?.teaches && !existing ? await getFaceProfile(user.id, "artist") : undefined;
  if (artistFace && sp.retake !== "1") return <ShareFace to="learner" photo={artistFace.photo_front} />;
  // Someone who teaches too takes one photo for both profiles.
  const both = !!user?.teaches;
  return (
    <FaceProfileWizard
      mode="learner"
      signedIn={!!user}
      both={both}
      // Signed up to learn and teach: the photo is done for both, so their artist profile is next.
      next={sp.then === "artist" && user?.teaches ? "/studio/profile?welcome=1" : "/matches"}
      shadesFromFinder={fromFinder}
      initial={existing ? faceAnswers(existing) : artistFace ? faceAnswers(artistFace) : null}
      note={
        both
          ? existing || artistFace
            ? "You have one face photo for both your profiles, so a new one replaces it on your artist profile too."
            : "This one photo is for both your learner and artist profiles, so you won’t need another."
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
