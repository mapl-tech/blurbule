import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui";
import { DeckPage } from "@/components/DeckPage";

export const metadata = { title: "Browse all artists" };

/** Every artist on Blurbule as a swipe deck, for a learner with a face profile (the same rule as Matches). */
export default function BrowsePage(props: PageProps<"/browse">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <DeckPage mode="all" searchParams={props.searchParams} />
    </Suspense>
  );
}
