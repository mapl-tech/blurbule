import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { startLearning } from "@/app/actions/sides";
import { AddSide } from "@/components/AddSide";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Learn on Blurbule" };

/** An artist starts learning with the same account. Guests start with their photos; learners go to their portal. */
async function Learn() {
  const user = await getCurrentUser();
  if (!user) redirect("/start");
  if (user.learns) redirect("/portal");
  return (
    <AddSide
      title="Learn with the account you have"
      lede="There’s nothing new to sign up for. Your name, email, password and settings stay the same, and you’ll get a Learner portal next to your Artist portal. You can switch between them from the menu."
      steps={[
        {
          title: "One selfie, zero makeup",
          text: "A private selfie that finds the artists who share your features. Your artist photo stays as it is, and we fill in your face answers from your artist profile, so you just check them.",
        },
        { title: "Your Blurbule matches", text: "Artists who share your skin tone, undertone and features, closest first." },
        { title: "Learn your way", text: "Unlock tutorials and book live sessions with other artists." },
      ]}
      action={startLearning}
      button="Start learning"
      back="/studio"
    />
  );
}

export default function LearnPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Learn />
    </Suspense>
  );
}
