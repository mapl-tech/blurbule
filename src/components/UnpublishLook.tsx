import { UNPUBLISH_WORDS as W } from "@/lib/look-editor-words";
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
        <button className="btn btn-ghost w-full">{W.unpublish}</button>
      </form>
    );
  }
  const requests = W.requests(waiting);
  const sessions = W.sessions(confirmed);
  return (
    <details className="group">
      <summary className="btn btn-ghost w-full list-none [&::-webkit-details-marker]:hidden">
        <span className="group-open:hidden">{W.unpublish}</span>
        <span className="hidden group-open:inline">{W.keep}</span>
      </summary>
      <div className="mt-2 flex flex-col items-start gap-3 rounded-[16px] bg-amber-soft px-4 py-3">
        <p className="text-small text-ink">
          {requests}
          {sessions}
        </p>
        <form action={action}>
          <button className="btn btn-secondary btn-sm">{waiting ? W.andDecline : W.unpublish}</button>
        </form>
      </div>
    </details>
  );
}
