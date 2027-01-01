import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui";
import { LookDetail } from "@/components/LookDetail";
import { PUBLISH_WORDS } from "@/lib/look-editor-words";

export const metadata = { title: PUBLISH_WORDS.view };

/**
 * "View as learners see it", from the look's editor: the look's own page (components/LookDetail), inside the Artist
 * studio's layout, so the header and menu stay the studio's (the user, 2027-01-01: "why did the header change when i
 * clicked to see how the page looks. should be consistent across the portal view"). Its back link goes to the editor;
 * anyone but its artist is sent to the look's usual page.
 */
export default function ViewAsLearners(props: PageProps<"/studio/looks/[id]/view">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <LookDetail params={props.params} searchParams={props.searchParams} inStudio />
    </Suspense>
  );
}
