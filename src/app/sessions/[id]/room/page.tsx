import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getBooking, canJoin } from "@/lib/bookings";
import { readyToTeach } from "@/lib/checklists";
import { VideoRoom } from "@/components/VideoRoom";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Live session" };

async function Room({ params }: { params: PageProps<"/sessions/[id]/room">["params"] }) {
  const { id } = await params;
  const user = await requireUser(undefined, `/sessions/${id}/room`);
  const b = await getBooking(id);
  if (!b || (b.user_id !== user.id && b.expert_id !== user.id)) notFound();
  if (!canJoin(b, user.id === b.expert_id ? "artist" : "learner")) redirect(`/sessions/${id}`);
  // The artist reads the before-session checklist and says they're ready first (lib/checklists.ts).
  if (user.id === b.expert_id && !await readyToTeach(b.id)) redirect(`/sessions/${id}#ready-h`);
  return <VideoRoom bookingId={id} backHref={`/sessions/${id}`} />;
}

export default function RoomPage(props: PageProps<"/sessions/[id]/room">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Room params={props.params} />
    </Suspense>
  );
}
