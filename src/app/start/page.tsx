import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { faceAnswers, getFaceProfile } from "@/lib/queries";
import { parseShades } from "@/lib/face";
import { sitePathOrNull } from "@/lib/paths";
import { FaceProfileWizard } from "@/components/FaceProfileWizard";
import { ShareFace } from "@/components/ShareFace";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Find your matches", alternates: { canonical: "/start" } };

async function StartFlow({ searchParams }: { searchParams: PageProps<"/start">["searchParams"] }) {
  const user = await getCurrentUser();
  const sp = await searchParams;
  // Shades confirmed on the skin tone finder come along in the address: `depth=5&depth=6`.
  const fromFinder = parseShades(sp.depth);
  // Sent from a page that needs a face photo first (components/FaceGate.tsx): back there once it's saved. A path on
  // this site only (lib/paths.ts), never "//host".
  const back = sitePathOrNull(sp.next);
  // Someone who only teaches is offered learning first: the same account can do both.
  if (user && !user.learns) redirect(back ? `/learn?next=${encodeURIComponent(back)}` : "/learn");
  const existing = user ? await getFaceProfile(user.id, "learner") : undefined;
  // "Find my matches" for someone who has them: their matches. Setting up again is "Retake photo" on their face profile.
  if (existing && sp.retake !== "1") redirect(back ?? "/matches");
  // Learning after teaching: the face photo they took as an artist is the one for this profile too (the user, 2026-12-14:
  // "only one picture will be taken whether they have 1 or 2 profiles"), once they agree to how it's used here.
  const artistFace = user?.teaches && !existing ? await getFaceProfile(user.id, "artist") : undefined;
  if (artistFace && sp.retake !== "1") return <ShareFace to="learner" photo={artistFace.photo_front} next={back} />;
  // Someone who teaches too takes one photo for both profiles.
  const both = !!user?.teaches;
  return (
    <FaceProfileWizard
      mode="learner"
      signedIn={!!user}
      both={both}
      // Signed up to learn and teach: the photo is done for both, so their artist profile is next.
      next={sp.then === "artist" && user?.teaches ? "/studio/profile?welcome=1" : (back ?? "/matches")}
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
    <>
      {/* The header's "Find my matches" leads here, so it steps aside on this page (.header-cta in globals.css). */}
      <span hidden data-hide-header-cta />
      <Suspense fallback={<PageSkeleton />}>
        <StartFlow searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
