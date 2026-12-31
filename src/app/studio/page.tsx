import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { requireArtist } from "@/lib/artist-gate";
import { openedByApp } from "@/lib/auth";
import { studioOverview } from "@/lib/studio-overview";
import { photoSrcSet } from "@/lib/media";
import { ARTIST_PORTAL } from "@/lib/portal";
import { CheckCircle } from "@/components/icons";
import { PageSkeleton } from "@/components/ui";
import { PaymentNote } from "@/components/PaymentNote";
import { CheckNudge } from "@/components/CheckNudge";
import { EvenRows, FadeBox } from "@/components/FadeBox";

export const metadata = { title: ARTIST_PORTAL };

/**
 * The artist portal's overview (lib/studio-overview.ts, which the iPhone app's Studio tab is sent too): the set-up still
 * to do, the money at a glance, then what's coming up, their looks, the money coming in, their free times, what's new and
 * their profile. Each card shows a little and links to the rest.
 */
async function Studio() {
  const user = await requireArtist("/studio");
  const o = await studioOverview(user);
  // Our team's check isn't offered for the card in a page opened inside the iPhone app (auth.openedByApp).
  const inApp = await openedByApp();

  return (
    <div className="container-page flex flex-col gap-8 pt-8 pb-4 md:gap-10 md:pt-12">
      {/* No photo by the greeting (the user, 2026-12-11): the face photo stays private, as in the Learner portal. */}
      <header>
        <h1 className="display display-2 text-ink [overflow-wrap:anywhere]">{o.greeting}</h1>
        <p className="mt-3 max-w-[36rem] text-body text-ink-2 md:text-[18px]">{o.intro}</p>
      </header>
      <PaymentNote skip={o.skipIssues} />

      {o.hidden ? (
        <p className="notice notice-warn" role="status">
          {o.hidden.text}
          <Link href={o.hidden.link.href} className="link font-semibold">
            {o.hidden.link.label}
          </Link>
          {o.hidden.end || null}
        </p>
      ) : null}

      {o.checklist && (
        <section className="card p-6 md:p-8" aria-labelledby="setup-h">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <h2 id="setup-h" className="display display-4 text-ink">
              {o.checklist.title}
            </h2>
            <span className="text-small font-semibold text-rose-700 tabular-nums">
              {o.checklist.done} of {o.checklist.of} done
            </span>
          </div>
          <div className="mb-5 h-2 overflow-hidden rounded-full bg-blush-100" aria-hidden>
            <div className="h-full rounded-full bg-rose-700" style={{ width: `${(o.checklist.done / o.checklist.of) * 100}%` }} />
          </div>
          <ol role="list" className="flex flex-col gap-1">
            {o.checklist.items.map((c) => (
              <li key={c.label}>
                <Link href={c.href} className="flex min-h-12 items-center gap-3 rounded-[14px] px-2 hover:bg-blush-100">
                  {c.done ? (
                    <CheckCircle className="size-6 text-sage" />
                  ) : (
                    <span aria-hidden className="size-6 shrink-0 rounded-full border-2 border-line-strong" />
                  )}
                  <span className="min-w-0">
                    <span className={c.done ? "text-ink-2 line-through decoration-ink-3/50" : "font-medium text-ink"}>{c.label}</span>
                    {c.hint && <span className="block text-small text-ink-2">{c.hint}</span>}
                  </span>
                  <span className="sr-only">{c.done ? "(done)" : "(to do)"}</span>
                </Link>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* Four figures as a ledger line: big numerals, plain labels, hairlines between, no boxes. */}
      <section aria-label="At a glance">
        <ul role="list" className="grid grid-cols-2 border-y border-line xl:grid-cols-4">
          {o.stats.map(({ value, label, href }, i) => (
            <li
              key={label}
              className={`border-line ${i % 2 === 1 ? "border-l" : ""} ${i >= 2 ? "border-t xl:border-t-0" : ""} ${i === 2 ? "xl:border-l" : ""}`}
            >
              <Link href={href} className="group flex h-full flex-col gap-1 px-1 py-6 sm:px-6">
                <span className="display text-[32px] leading-none tabular-nums text-ink md:text-[38px]">{value}</span>
                <span className="text-small text-ink-2 group-hover:text-rose-700">{label}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {/* Built as the Learner portal's overview (the user, 2026-12-31: "design the boxes same as the learners portal"):
          cards in a row as tall as the shorter of the two, the other's extra fading out (EvenRows, FadeBox), and small
          photos on their own soft tile. */}
      <EvenRows className="grid gap-5 xl:grid-cols-2">
        <Card id="next" title={o.next.title} more={o.next.more}>
          {o.next.items.length ? (
            <ul role="list" className="divide-y divide-line">
              {o.next.items.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0">
                  <Link href={`/sessions/${b.id}`} className="min-w-0 flex-1 hover:text-rose-700">
                    {/* Two lines at most, ending in "…". */}
                    <span title={b.lookTitle ?? undefined} className="line-clamp-2 font-semibold text-ink [overflow-wrap:anywhere]">{b.title}</span>
                    <span className="block text-small text-ink-2">{b.with}</span>
                    <span className="block text-small text-ink-2">{b.when}</span>
                    {b.status && <span className="block text-small font-semibold text-rose-700">{b.status}</span>}
                  </Link>
                  {b.canJoin && (
                    <Link href={`/sessions/${b.id}/room`} className="btn btn-primary btn-sm">
                      Join now
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            o.next.empty && <Empty text={o.next.empty.text} href={o.next.empty.link?.href} label={o.next.empty.link?.label} />
          )}
        </Card>

        <Card id="looks" title={o.looks.title} more={o.looks.more}>
          {o.looks.change && <p className="notice notice-warn mb-4">{o.looks.change}</p>}
          {o.looks.items.length ? (
            <ul role="list" className="flex flex-col gap-3">
              {o.looks.items.map((l) => (
                <li key={l.id}>
                  <Link href={`/studio/looks/${l.id}`} className="group flex items-center gap-4">
                    <Thumb url={l.photo} />
                    <span className="min-w-0">
                      <span title={l.title} className="line-clamp-2 font-semibold text-ink [overflow-wrap:anywhere] group-hover:text-rose-700">{l.title}</span>
                      <span className="block text-small text-ink-2">{l.line}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            o.looks.empty && <Empty text={o.looks.empty.text} href={o.looks.empty.link?.href} label={o.looks.empty.link?.label} />
          )}
        </Card>

        <Card id="money" title={o.money.title} more={o.money.more}>
          {o.money.items.length ? (
            <ul role="list" className="divide-y divide-line">
              {o.money.items.map((m) => (
                <li key={m.id} className="flex items-start justify-between gap-4 py-3 first:pt-0">
                  <span className="min-w-0 text-ink">
                    {m.memo}
                    {m.held && <span className="chip ml-2">Held</span>}
                    <span className="block text-small text-ink-2">{m.when}</span>
                  </span>
                  {/* A payout is their money arriving in their bank (its memo says where), so it isn't shown as a loss. */}
                  <span className={`shrink-0 font-semibold tabular-nums ${m.loss ? "text-danger" : "text-ink"}`}>{m.amount}</span>
                </li>
              ))}
            </ul>
          ) : (
            o.money.empty && <Empty text={o.money.empty.text} />
          )}
        </Card>

        <Card id="hours" title={o.hours.title} more={o.hours.more}>
          <p className="text-ink">{o.hours.text}</p>
        </Card>

        <Card id="news" title={o.news.title} more={o.news.more}>
          {o.news.items.length ? (
            <ul role="list" className="divide-y divide-line">
              {o.news.items.map((n) => (
                <li key={n.id} className="py-3 first:pt-0">
                  <Link href={n.href} className="group flex items-start gap-3">
                    {n.isNew && <span className="mt-2 size-2 shrink-0 rounded-full bg-rose-700" aria-hidden />}
                    <span className="min-w-0 text-ink group-hover:text-rose-700">
                      {n.isNew && <span className="sr-only">New: </span>}
                      {n.text}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            o.news.empty && <Empty text={o.news.empty.text} />
          )}
        </Card>

        <Card id="profile" title={o.profile.title} more={o.profile.more}>
          <p className="text-ink">
            {o.profile.text}{" "}
            {o.profile.page && (
              <Link href={o.profile.page.href} className="link font-semibold">
                {o.profile.page.label}
              </Link>
            )}
          </p>
        </Card>
      </EvenRows>

      {/* Our team's check, in a band of its own under the cards rather than in Your looks, where it would fade out with
          the box's extra or stretch the box beside it. */}
      {o.looks.check && !inApp && (
        <section aria-label="Get your tutorial Verified" className="card p-5 md:p-6">
          <CheckNudge offer={o.looks.check} className="mx-auto max-w-[40rem]" />
        </section>
      )}
    </div>
  );
}

/** One part of the overview: a heading, a few items or an empty state, and the way to the full page. */
function Card({ id, title, more, children }: { id: string; title: string; more: { href: string; label: string }; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-h`} className="card flex flex-col p-5 md:p-6">
      <h2 id={`${id}-h`} className="display display-4 mb-4 text-ink">
        {title}
      </h2>
      <FadeBox>{children}</FadeBox>
      <Link href={more.href} className="link mt-4 inline-flex min-h-11 items-center self-start text-small font-semibold">
        {more.label}
      </Link>
    </section>
  );
}

function Empty({ text, href, label }: { text: string; href?: string; label?: string }) {
  return (
    <p className="text-ink-2">
      {text}
      {href && label && (
        <>
          {" "}
          <Link href={href} className="link font-semibold">
            {label}
          </Link>
        </>
      )}
    </p>
  );
}

/** A look's finished face, small, on its own soft tile, so a photo that can't be loaded (hidden by BrokenPhotos) still
 * leaves the tile, as in the Learner portal. */
function Thumb({ url }: { url: string | null }) {
  return (
    <span aria-hidden className="block h-16 w-12 shrink-0 overflow-hidden rounded-[12px] bg-blush-100">
      {url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} srcSet={photoSrcSet(url)} sizes="64px" alt="" className="size-full object-cover object-[50%_35%]" />
      )}
    </span>
  );
}

export default function StudioPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Studio />
    </Suspense>
  );
}
