import Link from "next/link";
import { photoSrcSet } from "@/lib/media";
import { formatInZone } from "@/lib/zones";
import type { TryReportItem } from "@/lib/tries";
import { decideTryReportAction, setCommentBuyersOnlyAction } from "@/app/actions/tries";

const STATUS: Record<TryReportItem["status"], { label: string; tone: string }> = {
  open: { label: "Waiting", tone: "bg-amber-soft text-amber" },
  hidden: { label: "Hidden", tone: "bg-danger-soft text-danger" },
  kept: { label: "Left up", tone: "bg-sage-soft text-sage" },
  restored: { label: "Put back", tone: "bg-sage-soft text-sage" },
};

/**
 * Reports of Tries and comments (lib/tries.ts), for our team to decide: hide it, or leave it up; and put back one that
 * was hidden. Nothing is hidden until someone here decides.
 */
export function TryReports({ items, tz }: { items: TryReportItem[]; tz: string }) {
  return (
    <ul role="list" className="mt-4 border-t border-line">
      {items.map((r) => (
        <li key={r.id} id={`try-report-${r.id}`} className="flex flex-col gap-4 border-b border-line py-5 sm:flex-row sm:items-start">
          {r.photo && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={r.photo} srcSet={photoSrcSet(r.photo)} sizes="96px" alt={`${r.author}’s Try`} className="aspect-[3/4] w-24 shrink-0 rounded-[14px] bg-blush-100 object-cover" />
          )}
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2">
              <span className={`chip ${STATUS[r.status].tone}`}>{STATUS[r.status].label}</span>
              <span className="font-semibold text-ink">{r.kind === "comment" ? `Comment by ${r.author}` : `Try by ${r.author}`}</span>
              <span className="text-small text-ink-2">
                on{" "}
                <Link href={`/looks/${r.lookId}?try=${r.tryId}#try-${r.tryId}`} className="link">
                  “{r.lookTitle}”
                </Link>
              </span>
            </p>
            {r.kind === "comment" ? (
              <blockquote className="mt-2 rounded-[12px] bg-paper-2 px-3 py-2 text-body whitespace-pre-line text-ink [overflow-wrap:anywhere]">{r.comment}</blockquote>
            ) : (
              r.note && <p className="mt-2 text-body whitespace-pre-line text-ink [overflow-wrap:anywhere]">“{r.note}”</p>
            )}
            <dl className="mt-3 grid gap-x-6 gap-y-1 text-small sm:grid-cols-[auto_1fr]">
              <dt className="text-ink-2">Reason</dt>
              <dd className="font-semibold text-ink">{r.reason}</dd>
              {r.details && (
                <>
                  <dt className="text-ink-2">They said</dt>
                  <dd className="whitespace-pre-line text-ink [overflow-wrap:anywhere]">{r.details}</dd>
                </>
              )}
              <dt className="text-ink-2">Reported by</dt>
              <dd className="text-ink">
                {r.reporterId ? (
                  <Link href={`/admin/people/${r.reporterId}`} className="link">
                    {r.reporter}
                  </Link>
                ) : (
                  r.reporter
                )}
                , {formatInZone(r.createdAt, tz, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
              </dd>
              <dt className="text-ink-2">Posted by</dt>
              <dd>
                <Link href={`/admin/people/${r.authorId}`} className="link">
                  {r.author}
                </Link>
              </dd>
              {r.buyersOnly && (
                <>
                  <dt className="text-ink-2">Who sees it</dt>
                  <dd className="text-ink">
                    {r.buyersOnly.on ? "Only people who unlocked the look" : "Every member"}
                    <span className="text-ink-2">{r.buyersOnly.byTeam ? " (our team’s call)" : " (the screen’s call)"}</span>
                  </dd>
                </>
              )}
            </dl>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2 sm:flex-col">
            {r.status === "open" ? (
              <>
                <form action={decideTryReportAction.bind(null, r.id, "hide")}>
                  <button className="btn btn-danger btn-sm w-full">Hide it</button>
                </form>
                <form action={decideTryReportAction.bind(null, r.id, "keep")}>
                  <button className="btn btn-secondary btn-sm w-full">Leave it up</button>
                </form>
              </>
            ) : r.status === "hidden" ? (
              <form action={decideTryReportAction.bind(null, r.id, "restore")}>
                <button className="btn btn-secondary btn-sm w-full">Put it back</button>
              </form>
            ) : null}
            {r.buyersOnly && r.commentId && !r.hiddenNow && (
              <form action={setCommentBuyersOnlyAction.bind(null, r.id, r.commentId, !r.buyersOnly.on)}>
                <button className="btn btn-secondary btn-sm w-full">{r.buyersOnly.on ? "Show to every member" : "Buyers only"}</button>
              </form>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
