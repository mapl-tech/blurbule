import { unpublishLook } from "@/app/actions/studio";

/**
 * Unpublishing a look (the user, 2026-12-15): with requests waiting for the artist's answer, or sessions they've
 * confirmed, it says first what happens to them (lib/off-sale.ts), and takes a second tap. Works without JavaScript,
 * like deleting a look.
 */
export function UnpublishLook({ lookId, waiting, confirmed }: { lookId: string; waiting: number; confirmed: number }) {
  const action = unpublishLook.bind(null, lookId);
  if (!waiting && !confirmed) {
    return (
      <form action={action}>
        <button className="btn btn-ghost w-full">Unpublish</button>
      </form>
    );
  }
  const requests = waiting
    ? `The ${waiting === 1 ? "request" : `${waiting} requests`} waiting for your answer ${waiting === 1 ? "is" : "are"} declined, and ${waiting === 1 ? "the learner is" : "the learners are"} told. Nothing is charged. `
    : "";
  const sessions =
    confirmed === 1
      ? "The session you’ve confirmed for it still goes ahead: join it as booked."
      : confirmed > 1
        ? `The ${confirmed} sessions you’ve confirmed for it still go ahead: join them as booked.`
        : "Sessions you’ve confirmed still go ahead.";
  return (
    <details className="group">
      <summary className="btn btn-ghost w-full list-none [&::-webkit-details-marker]:hidden">
        <span className="group-open:hidden">Unpublish</span>
        <span className="hidden group-open:inline">Keep it published</span>
      </summary>
      <div className="mt-2 flex flex-col items-start gap-3 rounded-[16px] bg-amber-soft px-4 py-3">
        <p className="text-small text-ink">
          {requests}
          {sessions}
        </p>
        <form action={action}>
          <button className="btn btn-secondary btn-sm">{waiting ? "Unpublish and decline" : "Unpublish"}</button>
        </form>
      </div>
    </details>
  );
}
