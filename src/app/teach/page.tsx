import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getFaceProfile } from "@/lib/queries";
import { startTeaching } from "@/app/actions/sides";
import { AddSide } from "@/components/AddSide";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Start teaching", robots: { index: false } };

/**
 * A learner starts teaching with the same account. Guests see the artists' own page first, which has the sign-up on it
 * (the user, 2026-12-20: “Clicking start your teaching takes you to sign up page for artist, it needs to link to a landing page for artists”); artists and staff go where they belong.
 */
async function Teach() {
  const user = await getCurrentUser();
  if (!user) redirect("/for-artists");
  if (user.role === "admin") redirect("/admin");
  if (user.teaches) redirect("/studio");
  // One face photo for both profiles (the user, 2026-12-14): the one they took as a learner, if they have it.
  const face = await getFaceProfile(user.id, "learner");
  return (
    <AddSide
      title="Teach with the account you have"
      lede="There’s nothing new to sign up for. Your name, email, sign-in and settings stay the same, and you’ll get an Artist portal next to your Learner portal. You can switch between them from the menu."
      steps={[
        face
          ? {
              title: "Your face photo",
              text: "The face photo you took as a learner matches you with learners too, so there’s nothing to take again. Learners never see it.",
            }
          : {
              title: "A photo for matching",
              text: "A bare-face photo that matches you with learners, who never see it. It’s the one photo for both your profiles.",
            },
        { title: "Your artist profile", text: "Your story, your styles and how long you’ve been doing makeup." },
        { title: "Your first look", text: "Publish a video tutorial, offer live sessions, or both." },
      ]}
      action={startTeaching}
      button="Start teaching"
      back="/portal"
    />
  );
}

export default function TeachPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Teach />
    </Suspense>
  );
}
