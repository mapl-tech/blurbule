import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { myTries } from "@/lib/tries";
import { MyTriesGrid } from "@/components/MyTries";
import { EmptyState, PageSkeleton } from "@/components/ui";

export const metadata = { title: "Your Tries", robots: { index: false } };

/** Every Try the learner posted (lib/tries.ts), the newest first. Members only, like Tries themselves. */
async function YourTries() {
  const user = await requireUser(["learner"], "/tries");
  const tries = await myTries(user);
  return (
    <div className="container-page pt-8 pb-16 md:pt-14">
      <header className="max-w-[760px]">
        <h1 className="display display-2 text-ink">Your Tries</h1>
        <p className="lede mt-4">How your looks turned out, with the hearts and comments they got. Only Blurbule members see them.</p>
      </header>
      {tries.length === 0 ? (
        <div className="mt-10">
          <EmptyState
            title="No Tries yet"
            body="Did a look you unlocked? Post a Try on its page to show how it turned out."
            action={{ href: "/library", label: "Open your library" }}
          />
        </div>
      ) : (
        <MyTriesGrid tries={tries} className="mt-10" />
      )}
      <p className="mt-10 text-small text-ink-2">
        To delete one, open it and tap the three dots.{" "}
        <Link href="/community-rules" className="link font-semibold">
          Community rules
        </Link>
      </p>
    </div>
  );
}

export default function YourTriesPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <YourTries />
    </Suspense>
  );
}
