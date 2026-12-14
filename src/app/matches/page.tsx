import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui";
import { DeckPage } from "@/components/DeckPage";

export const metadata = { title: "Your matches" };

export default function MatchesPage(props: PageProps<"/matches">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <DeckPage mode="matches" searchParams={props.searchParams} />
    </Suspense>
  );
}
