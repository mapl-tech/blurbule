import { Suspense } from "react";
import { getCurrentUser } from "@/lib/auth";
import { ContactForm } from "@/components/ContactForm";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Contact us" };

async function Contact() {
  const user = await getCurrentUser();
  return (
    <div className="container-page max-w-[760px] pt-8 pb-6 md:pt-14">
      <h1 className="display display-2 text-ink">Ask us anything</h1>
      <p className="lede mt-4 max-w-[36rem]">A question, a bug or an idea for us: pick what it’s about and we’ll reply by email.</p>
      <div className="mt-10 border-t border-line pt-8 md:pt-10">
        <ContactForm name={user?.display_name ?? ""} email={user?.email ?? ""} topic={user?.teaches && !user.learns ? "artist" : "learner"} />
      </div>
    </div>
  );
}

export default function ContactPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Contact />
    </Suspense>
  );
}
