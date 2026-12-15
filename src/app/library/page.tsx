import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { settleBookings } from "@/lib/bookings";
import { BeforeAfter, EmptyState, PageSkeleton, formatWhen } from "@/components/ui";
import { videoLength, videoLengthWords } from "@/lib/video";

export const metadata = { title: "Library" };

type Owned = {
  id: string;
  title: string;
  name: string;
  before: string | null;
  after: string | null;
  chapters: number;
  video_seconds: number | null;
  last_viewed_at: string | null;
  created_at: string;
  video_file: string | null;
};

/** "today", "yesterday", "3 days ago", "2 weeks ago": how long since the visitor last opened it. */
function ago(iso: string) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  const rtf = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });
  if (days < 7) return rtf.format(-days, "day");
  if (days < 60) return rtf.format(-Math.floor(days / 7), "week");
  return rtf.format(-Math.floor(days / 30), "month");
}

async function Library() {
  const user = await requireUser(["learner"], "/library");
  await settleBookings();
  // Each as it was when they bought it (lib/snapshots.ts; the user, 2026-12-15, after Etsy), even if its artist has
  // changed it since.
  const looks = await all<Owned>(
    `SELECT l.id, COALESCE(s.title, l.title) AS title, u.display_name AS name,
            COALESCE(s.photo_before, l.photo_before) AS before, COALESCE(s.photo_front, l.photo_front) AS after,
            (SELECT COUNT(*) FROM look_chapters c WHERE c.look_id = l.id) AS chapters,
            p.last_viewed_at, p.created_at, l.video_file, l.video_seconds
       FROM purchases p JOIN looks l ON l.id = p.look_id JOIN users u ON u.id = l.expert_id
       LEFT JOIN payments pay ON pay.id = p.payment_id
       LEFT JOIN look_snapshots s ON s.id = pay.snapshot_id
      WHERE p.user_id = ? ORDER BY COALESCE(p.last_viewed_at, p.created_at) DESC`,
    user.id,
  );
  const recordings = await all<{ id: string; starts_at: string; name: string }>(
    `SELECT b.id, b.starts_at, u.display_name AS name FROM bookings b JOIN users u ON u.id = b.expert_id
      WHERE b.user_id = ? AND b.recording_file IS NOT NULL ORDER BY b.starts_at DESC`,
    user.id,
  );
  const resume = looks.find((l) => l.last_viewed_at);
  const count = [
    looks.length > 0 && `${looks.length} tutorial${looks.length === 1 ? "" : "s"}`,
    recordings.length > 0 && `${recordings.length} session replay${recordings.length === 1 ? "" : "s"}`,
  ].filter(Boolean);

  return (
    <div className="container-page pt-8 md:pt-14">
      <header className="max-w-[760px]">
        <h1 className="display display-2 text-ink">Your library</h1>
        <p className="lede mt-4">
          {count.length
            ? `${count.join(" and ")}, ready when you are.`
            : "Tutorials you unlock and the replays of your live sessions are kept here, to rewatch whenever you like."}
        </p>
      </header>

      {looks.length === 0 && recordings.length === 0 ? (
        <div className="mt-10">
          <EmptyState
            title="Looking a little bare in here"
            body="Unlock a tutorial from one of your matches and it stays here, with every product and shade listed."
            action={{ href: "/matches", label: "See my matches" }}
          />
        </div>
      ) : (
        <div className="mt-10 flex flex-col gap-16 md:mt-12 md:gap-20">
          {resume && (
            <section aria-labelledby="resume-h" className="grid items-center gap-8 rounded-[16px] bg-card p-4 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)] md:gap-12 md:p-6 lg:p-8">
              <BeforeAfter before={resume.before} after={resume.after} name={resume.name} size="md" priority />
              <div className="flex flex-col items-start px-1 pb-2 md:px-0 md:pb-0">
                <p className="text-small font-semibold text-rose-700">Pick up where you left off</p>
                <h2 id="resume-h" className="display display-3 mt-2 text-ink">
                  {resume.title}
                </h2>
                <p className="mt-3 text-base text-ink-2">
                  With {resume.name}
                  {resume.video_seconds ? `, a ${videoLengthWords(resume.video_seconds)} video` : ""}
                  {resume.chapters ? ` in ${resume.chapters} step${resume.chapters === 1 ? "" : "s"}` : ""}. You last opened it{" "}
                  {ago(resume.last_viewed_at!)}.
                </p>
                <Link href={`/looks/${resume.id}#tutorial`} className="btn btn-primary btn-lg mt-7 w-full sm:w-auto">
                  Continue the tutorial
                </Link>
              </div>
            </section>
          )}

          {/* With a single tutorial, the panel above already is the whole library. */}
          {(looks.length > 1 || (looks.length === 1 && !resume)) && (
            <section aria-labelledby="all-h">
              <h2 id="all-h" className="display display-4 text-ink">
                Tutorials
              </h2>
              <ul role="list" className="mt-6 grid gap-x-6 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
                {looks.map((l) => (
                  <li key={l.id}>
                    <Link href={`/looks/${l.id}#tutorial`} className="look-link h-full">
                      <BeforeAfter before={l.before} after={l.after} name={l.name} size="sm" />
                      <h3 className="look-title display mt-5 text-[23px] leading-tight text-ink">{l.title}</h3>
                      <p className="mt-1.5 text-small text-ink-2">
                        {l.name}
                        {l.video_seconds ? `, ${videoLength(l.video_seconds)} video` : ""}
                      </p>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {recordings.length > 0 && (
            <section aria-labelledby="rec-h">
              <h2 id="rec-h" className="display display-4 text-ink">
                Live session replays
              </h2>
              <ul role="list" className="mt-6 border-t border-line">
                {recordings.map((r) => (
                  <li key={r.id} className="border-b border-line">
                    <Link
                      href={`/sessions/${r.id}`}
                      className="flex min-h-16 flex-col justify-center gap-1 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6"
                    >
                      <span className="font-semibold text-ink">Session with {r.name}</span>
                      <span className="text-small text-ink-2">{formatWhen(r.starts_at, user.timezone)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

export default function LibraryPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Library />
    </Suspense>
  );
}
