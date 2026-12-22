import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { requireUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { formatUsd } from "@/lib/money";
import { getChapters, getLook, getProducts } from "@/lib/queries";
import { checkChecklist, checkedItems, type LookCheck } from "@/lib/look-checks";
import { verifiedBadgeState } from "@/lib/admin-checklists";
import { lookKindLabel } from "@/lib/look-kinds";
import { mediaUrl } from "@/lib/media";
import { isPlaylist } from "@/lib/storage-keys";
import { videoLength, videoTime } from "@/lib/video";
import { adminZone, formatInZone } from "@/lib/zones";
import { orderNumber } from "@/lib/order-number";
import { StoredVideo } from "@/components/StoredVideo";
import { BadgeChip } from "@/components/admin/BadgeChip";
import { LookCheckDecision } from "@/components/admin/LookCheckDecision";
import { ChevronLeft } from "@/components/icons";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Admin: Tutorial check" };

/*
 * One tutorial check an artist paid for (lib/look-checks.ts; the user, 2026-12-17: the look verification, now $1.99): the
 * tutorial as learners would get it (its photos, video, steps and shopping list) beside the checklist learners tick
 * after buying a tutorial. Ticking every item passes it, for the Verified badge; anything else goes to the artist with
 * our note, and they can ask again, free. Once decided, it shows what was decided, by whom and when.
 */

const day = (iso: string | null, tz: string) => (iso ? formatInZone(iso, tz, { month: "short", day: "numeric", year: "numeric" }) : "–");

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-tag text-ink-2">{label}</dt>
      <dd className="text-small text-ink">{children}</dd>
    </div>
  );
}

function Photo({ id, label }: { id: string | null; label: string }) {
  if (!id) return null;
  const src = mediaUrl(id)!;
  return (
    <figure className="flex w-32 shrink-0 flex-col gap-1.5">
      <a href={src} target="_blank" rel="noopener" className="block overflow-hidden rounded-[14px] bg-blush-100 ring-1 ring-line">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`${src}?w=320`} alt={label} loading="lazy" className="aspect-[3/4] w-full object-cover" />
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
      <figcaption className="text-tag text-ink-2">{label}</figcaption>
    </figure>
  );
}

const STATUS: Record<LookCheck["status"], string> = {
  pending: "Being paid for",
  failed: "Card declined: nothing was bought",
  waiting: "Waiting for you",
  changes: "Changes asked",
  passed: "Passed",
  closed: "Closed: the look was deleted",
};

type Params = { params: Promise<{ id: string }> };

async function Check({ params }: Params) {
  const { id } = await params;
  const me = await requireUser(["admin"], `/admin/tutorials/checks/${id}`);
  const tz = adminZone(me.timezone);
  const c = await one<LookCheck>("SELECT * FROM look_checks WHERE id = ?", id);
  const look = c && (await getLook(c.look_id));
  if (!c || !look) notFound();
  const artist = await one<{ id: string; name: string; email: string; deleted: number }>(
    "SELECT id, name, email, password_hash = 'deleted' AS deleted FROM users WHERE id = ?",
    c.expert_id,
  );
  const pay = c.payment_id
    ? await one<{ total_cents: number; price_cents: number; tax_cents: number; paid_at: string | null }>("SELECT total_cents, price_cents, tax_cents, paid_at FROM payments WHERE id = ?", c.payment_id)
    : undefined;
  // Checks the artist paid for together, in one card payment (lib/look-checks.ts requestChecks): how many.
  const together = c.batch_id ? Number((await one<{ n: number }>("SELECT COUNT(*) AS n FROM look_checks WHERE batch_id = ?", c.batch_id))!.n) : 1;
  const checker = c.checked_by ? (await one<{ name: string }>("SELECT name FROM users WHERE id = ?", c.checked_by))?.name : undefined;
  const video = look.video_file
    ? await one<{ path: string | null; created_at: string }>("SELECT path, created_at FROM files WHERE id = ?", look.video_file)
    : undefined;
  const chapters = await getChapters(look.id);
  const products = await getProducts(look.id);
  const badge = await verifiedBadgeState(look);
  const gone = !!(look.deleted_at || look.left_at);
  const open = c.status === "waiting" && !gone;
  const last = checkedItems(c);
  const missed = last.filter((i) => !i.ticked);
  const items = checkChecklist(look.kind);

  return (
    <div className="container-page pt-8 pb-20">
      <Link href="/admin/tutorials?view=checks" className="inline-flex items-center gap-1 text-small font-semibold text-rose-700">
        <ChevronLeft className="size-4" /> Tutorial checks
      </Link>
      <header className="mt-4">
        <h1 className="display display-3 text-ink">Check of “{look.title || "Untitled"}”</h1>
        <p className="mt-2 max-w-[46rem] text-ink-2">
          {artist?.deleted ? "An artist who has since left" : (artist?.name ?? "The artist")} paid for our team to check this tutorial. Watch it as a learner
          would, and tick the checklist learners tick after buying a tutorial. Every item ticked passes it, and this video gets the Verified badge.
          Anything not ticked goes to the artist with your note, and they can ask for a check again, free, once it’s changed.
        </p>
      </header>

      <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 border-y border-line py-5 sm:grid-cols-3 lg:grid-cols-6">
        <Fact label="Where it stands">{gone && c.status === "waiting" ? STATUS.closed : STATUS[c.status]}</Fact>
        <Fact label="Artist">
          {artist ? (
            <Link href={`/admin/people/${artist.id}?side=artist`} className="link font-medium">
              {artist.deleted ? "Deleted account" : artist.name}
            </Link>
          ) : (
            "–"
          )}
        </Fact>
        <Fact label="Paid">
          {pay ? `${formatUsd(pay.total_cents)} on ${day(pay.paid_at, tz)}${together > 1 ? `, for ${together} tutorials` : ""}` : "–"}
          {pay && c.payment_id && <span className="block text-tag text-ink-2">Order {orderNumber(c.payment_id)}</span>}
        </Fact>
        <Fact label={c.checks ? "Asked again" : "Asked"}>{day(c.asked_at, tz)}</Fact>
        <Fact label="Checked">{c.checks ? `${c.checks} time${c.checks === 1 ? "" : "s"}, last ${day(c.checked_at, tz)}${checker ? ` by ${checker}` : ""}` : "Not yet"}</Fact>
        <Fact label="Verified badge">
          <BadgeChip b={badge} tz={tz} />
        </Fact>
      </dl>

      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0">
          <p className="text-small text-ink-2">
            {lookKindLabel(look.kind)}, {look.status === "published" ? "on sale" : "not on sale"}.{" "}
            <Link href={`/looks/${look.id}`} className="link font-semibold">
              Open its page as learners see it
            </Link>
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Photo id={look.photo_before} label="Before (bare face)" />
            <Photo id={look.photo_front} label="Finished look" />
          </div>
          <section aria-labelledby="video-h" className="mt-6 max-w-[44rem]">
            <h3 id="video-h" className="text-title font-semibold text-ink">
              Video
            </h3>
            {look.video_file ? (
              <figure className="mt-3 flex flex-col gap-1.5">
                <StoredVideo
                  controls
                  preload="metadata"
                  src={mediaUrl(look.video_file)!}
                  hls={!!video?.path && isPlaylist(video.path)}
                  className="aspect-video w-full rounded-[14px] bg-cocoa"
                />
                <figcaption className="text-tag text-ink-2">
                  Uploaded {day(video?.created_at ?? null, tz)}
                  {look.video_seconds ? `, ${videoLength(look.video_seconds)}` : ""}
                  {c.status !== "waiting" && c.video_file && c.video_file !== look.video_file ? ". A new video since this check: it isn’t the one checked." : ""}
                </figcaption>
              </figure>
            ) : (
              <p className="mt-3 text-small text-ink-2">No video.</p>
            )}
          </section>
          <section aria-labelledby="steps-h" className="mt-8">
            <h3 id="steps-h" className="text-title font-semibold text-ink">
              Steps
            </h3>
            {chapters.length ? (
              <ol role="list" className="mt-3 flex flex-col gap-1.5 text-small">
                {chapters.map((s) => (
                  <li key={s.id} className="flex gap-3">
                    <span className="w-14 shrink-0 text-ink-2 tabular-nums">{videoTime(s.start_sec)}</span>
                    <span className="text-ink">{s.title}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-3 text-small text-ink-2">No steps marked.</p>
            )}
          </section>
          <section aria-labelledby="products-h" className="mt-8">
            <h3 id="products-h" className="text-title font-semibold text-ink">
              Shopping list
            </h3>
            {products.length ? (
              <ul role="list" className="mt-3 divide-y divide-line border-y border-line text-small">
                {products.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5">
                    <span className="min-w-0 text-ink">
                      <span className="font-semibold">{p.brand}</span> {p.name}
                      {p.shade ? `, ${p.shade}` : ""}
                      <span className="text-ink-2"> ({p.category})</span>
                    </span>
                    <a href={p.clean_url ?? p.submitted_url} target="_blank" rel="noopener noreferrer" className="link shrink-0 text-tag">
                      {p.retailer ?? "Store page"}
                      <span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-small text-ink-2">No products listed.</p>
            )}
          </section>
        </div>

        <aside className="self-start lg:sticky lg:top-24" aria-label="Your decision">
          <div className="card p-5 md:p-6">
            {open && look.video_file ? (
              <>
                {c.checks > 0 && (missed.length > 0 || c.note) && (
                  <div className="mb-5 rounded-[14px] bg-paper-2 p-4 text-small">
                    <p className="font-semibold text-ink">Last time, on {day(c.checked_at, tz)}, you asked for changes</p>
                    {missed.length > 0 && (
                      <ul role="list" className="mt-2 flex list-disc flex-col gap-1 pl-5 text-ink-2">
                        {missed.map((i) => (
                          <li key={i.id}>{i.text}</li>
                        ))}
                      </ul>
                    )}
                    {c.note && <p className="mt-2 text-ink-2">Your note: {c.note}</p>}
                  </div>
                )}
                <LookCheckDecision checkId={c.id} video={look.video_file} items={items.map((i) => ({ id: i.id, text: i.text }))} />
              </>
            ) : (
              <div className="flex flex-col gap-3 text-small">
                <p className="font-semibold text-ink">{gone && c.status === "waiting" ? STATUS.closed : STATUS[c.status]}</p>
                {c.status === "passed" && <p className="text-ink-2">Every item was ticked{checker ? ` by ${checker}` : ""} on {day(c.checked_at, tz)}.</p>}
                {c.status === "changes" && (
                  <>
                    <p className="text-ink-2">
                      Asked{checker ? ` by ${checker}` : ""} on {day(c.checked_at, tz)}. The artist asks for a check again once they’ve made the changes.
                    </p>
                    {missed.length > 0 && (
                      <ul role="list" className="flex list-disc flex-col gap-1 pl-5 text-ink">
                        {missed.map((i) => (
                          <li key={i.id}>{i.text}</li>
                        ))}
                      </ul>
                    )}
                    {c.note && <p className="text-ink">Your note: {c.note}</p>}
                  </>
                )}
                {c.status === "closed" || (gone && c.status === "waiting") ? (
                  <p className="text-ink-2">The artist deleted the look before it was checked, so there’s nothing to do. It isn’t refunded.</p>
                ) : null}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

export default function LookCheckPage({ params }: Params) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Check params={params} />
    </Suspense>
  );
}
