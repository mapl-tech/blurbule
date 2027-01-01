import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getFaceProfile } from "@/lib/queries";
import { sitePathOrNull } from "@/lib/paths";
import { startLearning } from "@/app/actions/sides";
import { AddSide } from "@/components/AddSide";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Start learning", robots: { index: false } };

/**
 * An artist starts learning with the same account. Guests start with their photos; learners go to their portal. Sent
 * from a page that needs a face photo first (components/FaceGate.tsx, by way of /start), they go back to it after.
 */
async function Learn({ searchParams }: { searchParams: PageProps<"/learn">["searchParams"] }) {
  const user = await getCurrentUser();
  const back = sitePathOrNull((await searchParams).next);
  const start = back ? `/start?next=${encodeURIComponent(back)}` : "/start";
  if (!user) redirect(start);
  if (user.learns) redirect(back ? start : "/portal");
  // One face photo for both profiles (the user, 2026-12-14): the one they took as an artist, if they have it.
  const face = await getFaceProfile(user.id, "artist");
  return (
    <AddSide
      title="Learn with the account you have"
      lede="There’s nothing new to sign up for. Your name, email, password and settings stay the same, and you’ll get a Learner portal next to your Artist portal. You can switch between them from the menu."
      steps={[
        face
          ? {
              title: "Your face photo",
              text: "The face photo you took as an artist finds the artists who share your features too, so there’s nothing to take again. It stays private.",
            }
          : {
              title: "One selfie, zero makeup",
              text: "A private selfie that finds the artists who share your features. It’s the one photo for both your profiles.",
            },
        { title: "Your Blurbule matches", text: "Artists who share your skin tone, undertone and features, closest first." },
        { title: "Learn your way", text: "Unlock tutorials and book live sessions with other artists." },
      ]}
      action={startLearning.bind(null, back)}
      button="Start learning"
      back="/studio"
    />
  );
}

export default function LearnPage({ searchParams }: PageProps<"/learn">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Learn searchParams={searchParams} />
    </Suspense>
  );
}
