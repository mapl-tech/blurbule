import Link from "next/link";
import { photoSrcSet } from "@/lib/media";
import { TRIES_FULL_LINE, TRY_HELD_BACK, TRY_MORE_LINE, type TryView } from "@/lib/tries";
import { Lock, Sparkle } from "@/components/icons";
import { CommentForm, CommentMenu, HeartButton, PostTry, RulesLine, TryMenu } from "./TryParts";

// The Tries section of a look's page (lib/tries.ts): only for signed-in members, the newest first (no Artist's pick: the user, 2026-12-31).

/** How many comments a Try shows before "Show more". */
const COMMENTS_SHOWN = 3;

export function TriesSection({
  look,
  tries,
  total,
  all,
  canPost,
  full = false,
  isArtist,
  staff,
  viewerId,
  unlockHref,
}: {
  look: { id: string; title: string; artist: string };
  tries: TryView[];
  total: number;
  /** Every Try is shown (?tries=all). */
  all: boolean;
  canPost: boolean;
  /** The viewer has posted the most Tries one look takes (lib/tries.ts TRIES_PER_LOOK): a line instead of Post a Try. */
  full?: boolean;
  /** The viewer is the look's artist: they reply. */
  isArtist: boolean;
  staff: boolean;
  viewerId: string;
  /** Where unlocking the look starts (its buy card), for the line under a Try whose words are partly kept from the viewer. */
  unlockHref: string | null;
}) {
  return (
    <section id="tries" aria-labelledby="tries-h" className="mt-16 scroll-mt-24 md:mt-24">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="max-w-[40rem]">
          <h2 id="tries-h" className="display display-3 text-ink">
            Tries
          </h2>
          <p className="mt-2 text-body text-ink-2">
            {isArtist ? "How your look turned out on learners." : "How this look turned out on other members."}
          </p>
        </div>
        {canPost && tries.length > 0 && <PostTry lookId={look.id} lookTitle={look.title} />}
        {full && <p className="max-w-[24rem] text-small text-ink-2">{TRIES_FULL_LINE}</p>}
      </div>
      <RulesLine className="mt-3" />

      {tries.length === 0 ? (
        <div className="card card-tint mt-6 flex flex-col items-start gap-4 p-5 md:p-6">
          <div>
            <p className="font-semibold text-ink">No Tries yet</p>
            <p className="mt-1 text-small text-ink-2">
              {canPost
                ? "Did this look? Be the first to show how it turned out."
                : isArtist
                  ? "When learners post how your look turned out, you’ll see it here, and you can leave them a tip."
                  : "Learners who unlock this look can post how it turned out."}
            </p>
          </div>
          {canPost && <PostTry lookId={look.id} lookTitle={look.title} />}
        </div>
      ) : (
        <ul role="list" className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {tries.map((t) => (
            <li key={t.id}>
              <TryCard t={t} lookArtist={look.artist} isArtist={isArtist} staff={staff} viewerId={viewerId} unlockHref={unlockHref} />
            </li>
          ))}
        </ul>
      )}

      {!all && total > tries.length && (
        <p className="mt-6">
          <Link href={`/looks/${look.id}?tries=all#tries`} scroll={false} className="btn btn-secondary">
            Show all {total} Tries
          </Link>
        </p>
      )}
    </section>
  );
}

function TryCard({
  t,
  lookArtist,
  isArtist,
  staff,
  viewerId,
  unlockHref,
}: {
  t: TryView;
  lookArtist: string;
  isArtist: boolean;
  staff: boolean;
  viewerId: string;
  unlockHref: string | null;
}) {
  const comments = t.comments;
  const first = comments.slice(0, COMMENTS_SHOWN);
  const rest = comments.slice(COMMENTS_SHOWN);
  // With comments off, the artist can still reply, and the poster answer them.
  const canComment = !staff && !t.hidden && (!t.commentsOff || isArtist || t.mine);
  return (
    <article id={`try-${t.id}`} aria-labelledby={`try-${t.id}-h`} className="card flex h-full scroll-mt-24 flex-col overflow-hidden">
      <div className="relative">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={t.photo}
          srcSet={photoSrcSet(t.photo)}
          sizes="(min-width: 1024px) 380px, (min-width: 640px) 50vw, 100vw"
          alt={t.mine ? "Your Try of this look" : `${t.name}’s Try of this look`}
          loading="lazy"
          className="aspect-[3/4] w-full bg-blush-100 object-cover"
        />
      </div>
      <div className="flex flex-1 flex-col p-4 md:p-5">
        <div className="flex items-start justify-between gap-2">
          <h3 id={`try-${t.id}-h`} className="min-w-0 pt-2.5">
            <span className="font-semibold text-ink">{t.mine ? "You" : t.name}</span>
            <span className="ml-2 text-small text-ink-2">{t.ago}</span>
          </h3>
          <TryMenu tryId={t.id} name={t.name} authorId={t.authorId} mine={t.mine} staff={staff} commentsOff={t.commentsOff} />
        </div>
        {t.hidden && (
          <p className="mt-1 text-small text-ink-2">
            <span className="chip bg-danger-soft text-danger">Hidden by our team</span> {t.mine ? "Only you and our team can see it." : "Only its poster and our team can see it."}
          </p>
        )}
        {t.note && <p className="mt-1.5 text-body whitespace-pre-line text-ink [overflow-wrap:anywhere]">{t.note}</p>}
        {t.noteHeldBack && <HeldBack />}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <HeartButton tryId={t.id} hearted={t.hearted} count={t.hearts} name={t.name} own={t.mine || staff} />
        </div>

        {(comments.length > 0 || t.more) && (
          <div className="mt-3 border-t border-line pt-3">
            <h4 className="sr-only">Comments</h4>
            <ul role="list" className="flex flex-col gap-3">
              {first.map((c) => (
                <Comment key={c.id} c={c} tryId={t.id} viewerId={viewerId} />
              ))}
            </ul>
            {rest.length > 0 && (
              <details className="mt-3">
                <summary className="inline-flex min-h-11 cursor-pointer list-none items-center text-small font-semibold text-rose-700 [&::-webkit-details-marker]:hidden">
                  Show {rest.length} more {rest.length === 1 ? "comment" : "comments"}
                </summary>
                <ul role="list" className="mt-2 flex flex-col gap-3">
                  {rest.map((c) => (
                    <Comment key={c.id} c={c} tryId={t.id} viewerId={viewerId} />
                  ))}
                </ul>
              </details>
            )}
            {t.more && (
              // Some words here are kept for people who unlocked the look: one quiet line, no count (the user, 2026-12-31).
              <p className={`${comments.length ? "mt-2" : ""} flex items-center gap-1.5 text-small`}>
                <Lock className="size-4 shrink-0 text-ink-2" />
                {unlockHref ? (
                  <a href={unlockHref} className="link inline-flex min-h-11 items-center font-semibold">
                    {TRY_MORE_LINE}
                  </a>
                ) : (
                  <span className="text-ink-2">{TRY_MORE_LINE}</span>
                )}
              </p>
            )}
          </div>
        )}

        <div className="mt-auto">
          {canComment ? (
            <CommentForm tryId={t.id} artist={isArtist} name={t.name} />
          ) : t.commentsOff && !staff && !t.hidden ? (
            <p className="mt-3 text-small text-ink-2">Comments are off. {lookArtist} can still reply.</p>
          ) : null}
        </div>
      </div>
    </article>
  );
}

function Comment({ c, tryId, viewerId }: { c: TryView["comments"][number]; tryId: string; viewerId: string }) {
  return (
    <li className={`flex items-start gap-2 ${c.byArtist ? "rounded-[14px] bg-blush-100 px-3 py-2" : ""}`}>
      <div className="min-w-0 flex-1 pt-1">
        <p className="text-small">
          <span className="font-semibold text-ink">{c.authorId === viewerId ? "You" : c.name}</span>
          {c.byArtist && (
            <span className="ml-1.5 inline-flex items-center gap-1 text-label font-semibold text-rose-800">
              <Sparkle className="size-3.5" />
              Artist
            </span>
          )}
          <span className="ml-2 text-ink-2">{c.ago}</span>
        </p>
        {c.hidden && <p className="mt-0.5 text-label font-semibold text-danger">Hidden by our team</p>}
        <p className="mt-0.5 text-small whitespace-pre-line text-ink [overflow-wrap:anywhere]">{c.body}</p>
        {c.heldBack && <HeldBack />}
      </div>
      <CommentMenu tryId={tryId} commentId={c.id} name={c.name} authorId={c.authorId} removable={c.removable} reportable={c.reportable} />
    </li>
  );
}

/** Under the viewer's own words that only people who unlocked the look see: information, not a telling-off. */
function HeldBack() {
  return (
    <p className="mt-1 flex items-start gap-1.5 text-label text-ink-2">
      <Lock className="mt-px size-3.5 shrink-0" />
      {TRY_HELD_BACK}
    </p>
  );
}
