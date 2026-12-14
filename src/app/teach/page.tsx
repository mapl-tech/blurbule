import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { startTeaching } from "@/app/actions/sides";
import { AddSide } from "@/components/AddSide";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Teach on Blurbule" };

/** A learner starts teaching with the same account. Guests sign up as artists; artists and staff go where they belong. */
async function Teach() {
  const user = await getCurrentUser();
  if (!user) redirect("/signup?role=expert");
  if (user.role === "admin") redirect("/admin");
  if (user.teaches) redirect("/studio");
  return (
    <AddSide
      title="Teach with the account you have"
      lede="There’s nothing new to sign up for. Your name, email, password and settings stay the same, and you’ll get an Artist portal next to your Learner portal. You can switch between them from the menu."
      steps={[
        {
          title: "A photo for matching",
          text: "A bare-face photo that matches you with learners, who never see it. We fill in your face answers from your learner profile, so you just check them, and your learner selfie stays as it is.",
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
