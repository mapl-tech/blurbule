import Link from "next/link";
import { firstName } from "@/lib/names";
import { Suspense } from "react";
import { requireArtist } from "@/lib/artist-gate";
import { all } from "@/lib/db";
import { formatUsd } from "@/lib/money";
import { createLook } from "@/app/actions/studio";
import { BeforeAfter, EmptyState, PageSkeleton } from "@/components/ui";
import type { ReviewStatus } from "@/lib/queries";
import { isFullLook, lookKindLabel } from "@/lib/look-kinds";

/** Where a published look stands with our team's check, as a short line under it. */
const REVIEW: Record<ReviewStatus, { label: string; cls: string }> = {
  waiting: { label: "Waiting for our team’s check", cls: "text-ink-2" },
  verified: { label: "Verified", cls: "font-semibold text-sage" },
  changes: { label: "Needs a change: open it to see our team’s note", cls: "font-semibold text-rose-700" },
};

export const metadata = { title: "Your looks" };

async function Looks() {
  const user = await requireArtist("/studio/looks");
  const looks = await all<{
    id: string; title: string; status: string; kind: string; review_status: ReviewStatus; price_cents: number; photo_before: string | null;
    photo_front: string | null; sales: number; removed_at: string | null; held_at: string | null; ticked: number;
    sell_tutorial: number; sell_live: number; live_minutes: number | null; live_price_cents: number | null;
  }>(
    `SELECT l.id, l.title, l.status, l.kind, l.review_status, l.price_cents, l.photo_before, l.photo_front, l.removed_at, l.held_at,
            l.sell_tutorial, l.sell_live, l.live_minutes, l.live_price_cents,
            (SELECT COUNT(*) FROM purchases p WHERE p.look_id = l.id) AS sales,
            EXISTS (SELECT 1 FROM checklists c WHERE c.kind = 'tutorial' AND c.look_id = l.id AND c.video_file = l.video_file) AS ticked
       FROM looks l WHERE l.expert_id = ? ORDER BY l.created_at DESC`,
    user.id,
  );
  const first = firstName(user.name);
  return (
    <div className="container-page pt-8 md:pt-14">
      <header className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-[40rem]">
          <h1 className="display display-2 text-ink">Your looks</h1>
          <p className="lede mt-4">
            No more gatekeeping. Do a look on your own face, list every product and shade you used, and teach it as a video
            tutorial, live, or both. Save it as a draft any time: only you see it until you publish.
          </p>
        </div>
        <form action={createLook} className="shrink-0">
          <button className="btn btn-primary w-full sm:w-auto">New look</button>
        </form>
      </header>
      <div className="mt-10 md:mt-12">
        {looks.length === 0 ? (
          <EmptyState
            title="No looks yet"
            body="Start with your signature look, the one people always ask you about. Add your before and finished photos and the products, choose to teach it as a video, live or both, then publish when it's ready."
          />
        ) : (
          <ul role="list" className="grid gap-x-6 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
            {looks.map((l) => (
              <li key={l.id}>
                <Link href={`/studio/looks/${l.id}`} className="look-link h-full">
                  <BeforeAfter before={l.photo_before} after={l.photo_front} name={first} size="sm" />
                  <div className="mt-5 flex items-start justify-between gap-3">
                    <h2 className="look-title display text-[23px] leading-tight text-ink">{l.title}</h2>
                    <span className={`mt-1 shrink-0 ${l.removed_at || l.held_at ? "chip bg-danger-soft text-danger" : l.status === "published" ? "chip chip-strong" : "chip"}`}>
                      {l.removed_at ? "Taken down" : l.held_at ? "Off sale" : l.status === "published" ? "Published" : "Draft"}
                    </span>
                  </div>
                  {/* How it's taught (the user, 2026-12-12): one line each, with its own price. */}
                  {!isFullLook(l.kind) && <p className="mt-1.5 text-small text-ink-2">{lookKindLabel(l.kind)}</p>}
                  {l.sell_tutorial ? (
                    <p className="mt-1.5 text-small text-ink-2">
                      Tutorial: {l.price_cents ? `${formatUsd(l.price_cents)}, ${l.sales} sold` : "no price yet"}
                    </p>
                  ) : null}
                  {l.sell_live ? (
                    <p className="mt-1 text-small text-ink-2">
                      Live: {l.live_minutes && l.live_price_cents ? `${l.live_minutes} minutes, ${formatUsd(l.live_price_cents)}` : "no length and price yet"}
                    </p>
                  ) : null}
                  {!l.sell_tutorial && !l.sell_live && <p className="mt-1.5 text-small text-ink-2">Not set up yet</p>}
                  {l.status === "published" && l.sell_tutorial ? <p className={`mt-1 text-small ${REVIEW[l.review_status].cls}`}>{REVIEW[l.review_status].label}</p> : null}
                  {/* On sale since before checklists began (lib/checklists.ts): it stays on sale, and its artist is asked. */}
                  {l.status === "published" && l.sell_tutorial && !l.ticked ? <p className="mt-1 text-small font-semibold text-rose-700">Tick the checklist for your video</p> : null}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default function LooksPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Looks />
    </Suspense>
  );
}
