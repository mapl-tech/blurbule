import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { canSeeArtistPage } from "@/lib/face-gate";
import { all, one } from "@/lib/db";
import { getExpertCard, getFaceProfile, toMatchProfile, VERIFIED_FIRST, type Look } from "@/lib/queries";
import { BADGE_SQL } from "@/lib/badge";
import { compareFeatures, matchScore, type FeatureComparison } from "@/lib/face";
import { formatUsd, splitFees } from "@/lib/money";
import { aPercent, cap } from "@/lib/text";
import { videoLength } from "@/lib/video";
import { featureTip } from "@/lib/feature-tips";
import { isFullLook, lookKindLabel } from "@/lib/look-kinds";
import { MatchRing } from "@/components/MatchRing";
import { SaveArtist } from "@/components/SaveArtist";
import { StickyAction } from "@/components/StickyAction";
import { FaceGate } from "@/components/FaceGate";
import { CheckCircle, ChevronRight } from "@/components/icons";
import { BackLink, BeforeAfter, PageSkeleton, VerifiedBadge, formatAllIn } from "@/components/ui";
import { lengthWords } from "@/lib/booking-rules";


/** "soft glam, bold lip and bridal" */
const listOf = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : (items[0] ?? ""));

/** "9 years doing makeup", "1 year doing makeup", "Under a year doing makeup" */
const yearsDoingMakeup = (n: number) => (n < 1 ? "Under a year doing makeup" : `${n} year${n === 1 ? "" : "s"} doing makeup`);

/**
 * Search engines and link previews never have a face photo, so they get what the gate shows (lib/face-gate.ts): the
 * name, and nothing about the artist. The page is kept out of search results and the sitemap.
 */
export async function generateMetadata({ params }: PageProps<"/experts/[id]">) {
  const { id } = await params;
  return {
    title: (await getExpertCard(id))?.name ?? "Artist",
    description: "A makeup artist teaching on Blurbule. Add your face photo to see their looks and how well you match.",
    robots: { index: false },
  };
}

async function ExpertProfile({ params }: { params: PageProps<"/experts/[id]">["params"] }) {
  const { id } = await params;
  const viewer = await getCurrentUser();
  // Someone who learns and teaches, looking at their own artist page, isn't scored against themselves.
  const self = viewer?.id === id;
  // A hidden artist's page is only for themselves and our team.
  const expert = await getExpertCard(id, { includeHidden: self || viewer?.role === "admin" });
  if (!expert) notFound();
  // Photo-first (lib/face-gate.ts): without a face photo, only the artist's name and the way to add one.
  if (!(await canSeeArtistPage(viewer, id))) return <FaceGate kind="artist" heading={expert.name} path={`/experts/${id}`} signedIn={!!viewer} />;
  const face = (await getFaceProfile(id, "artist"))!;
  const first = expert.name;

  const learnerFace = viewer?.learns && !self ? await getFaceProfile(viewer.id, "learner") : undefined;
  const learner = learnerFace ? toMatchProfile(learnerFace) : null;
  const match = learner ? matchScore(learner, toMatchProfile(face)) : null;
  const rows = compareFeatures(learner, toMatchProfile(face));
  // The features both of you have said, how many are the same, and a gentle tip for each one that differs.
  const known = rows.filter((r) => r.likeness !== null);
  const sameCount = known.filter((r) => r.likeness === "same").length;
  const tips = learner ? rows.flatMap((row) => (featureTip(row) ? [{ row, tip: featureTip(row)! }] : [])) : [];

  const published = await all<Look & { owned: number; chapters: number; badge: number }>(
    `SELECT l.*, EXISTS(SELECT 1 FROM purchases p WHERE p.look_id = l.id AND p.user_id = ?) AS owned, ${BADGE_SQL} AS badge,
            (SELECT COUNT(*) FROM look_chapters c WHERE c.look_id = l.id) AS chapters
       FROM looks l WHERE l.expert_id = ? AND l.status = 'published' ORDER BY ${VERIFIED_FIRST}`,
    viewer?.id ?? "", id,
  );
  // A look can be a video tutorial, taught live, or both (the user, 2026-12-12): each list has its own.
  const looks = published.filter((l) => l.sell_tutorial && l.video_file);
  const liveLooks = expert.live_enabled
    ? published.filter((l) => l.sell_live && l.live_minutes && l.live_price_cents).sort((a, b) => a.live_price_cents! - b.live_price_cents!)
    : [];

  // One or two tutorials get a wide card each, with their steps (the user's choice, 2026-12-11); more make a grid.
  const wide = looks.length > 0 && looks.length <= 2;
  const steps = wide
    ? await all<{ look_id: string; title: string }>(
        `SELECT look_id, title FROM look_chapters WHERE look_id IN (${looks.map(() => "?").join(", ")}) ORDER BY start_sec`,
        ...looks.map((l) => l.id),
      )
    : [];

  const live = liveLooks.length ? { fromCents: splitFees(liveLooks[0].live_price_cents!).totalCents } : null;
  // Learners and visitors book; an artist who doesn't learn, or the artist themselves, can't. Nor anyone, while hidden.
  const canBook = !!live && !expert.hidden_at && (!viewer || (viewer.learns && !self));
  // The same people can unlock a look: its card says so (the user, 2026-12-11: "shouldnt there be something here to
  // unlock the tutorial"). The card opens the look's page, where it's unlocked.
  const canUnlock = !expert.hidden_at && (!viewer || (viewer.learns && !self));

  // The card beside the name (the user's choice, 2026-12-11): the match, for a learner who has one; an invitation, for
  // anyone who could learn and hasn't matched yet; and for the artist themselves, how learners see the page.
  // The heart on the match card: whether this learner has saved them already (swiped right or pressed it before).
  const saved = !!match && !!await one("SELECT 1 FROM artist_picks WHERE user_id = ? AND expert_id = ? AND choice = 'saved'", viewer!.id, id);

  const matchCard = match ? (
    <section aria-labelledby="match-h" className="card p-5 md:p-6">
      <div className="flex items-center gap-4">
        <MatchRing score={match.score} size="auto" />
        <div>
          <h2 id="match-h" className="text-title font-semibold leading-snug text-ink">
            <span className="sr-only">{aPercent(match.score)} </span>Blurbule match with your features
          </h2>
          {known.length > 0 && (
            <p className="mt-1 text-small text-ink-2">
              {sameCount} of {known.length} features the same
            </p>
          )}
        </div>
        {!expert.hidden_at && (
          <SaveArtist id={id} name={first} saved={saved} />
        )}
      </div>
      <div className="mt-5 flex flex-col gap-2.5">
        {looks.length > 0 ? (
          <a href="#tutorials" className="btn btn-primary w-full">
            See the tutorials
          </a>
        ) : liveLooks.length > 0 ? (
          <a href="#live" className="btn btn-primary w-full">
            See the live sessions
          </a>
        ) : null}
        <a href="#compare" className={`btn w-full ${looks.length || liveLooks.length ? "btn-secondary" : "btn-primary"}`}>
          Compare feature by feature
        </a>
      </div>
    </section>
  ) : self ? (
    <section aria-labelledby="match-h" className="card p-5 md:p-6">
      <h2 id="match-h" className="text-title font-semibold leading-snug text-ink">
        Your page, as learners see it
      </h2>
      <p className="mt-2 text-small text-ink-2">Learners see their Blurbule match with you here, and how their features compare with yours.</p>
      <Link href="/studio/profile" className="btn btn-secondary mt-5 w-full">
        Edit your profile
      </Link>
    </section>
  ) : !viewer || viewer.learns ? (
    <section aria-labelledby="match-h" className="card p-5 md:p-6">
      <div className="flex items-center gap-4">
        <MatchRing score={null} size="auto" />
        <h2 id="match-h" className="text-title font-semibold leading-snug text-ink">
          How well does {first} match you?
        </h2>
      </div>
      <p className="mt-4 text-small text-ink-2">Compare your features with {first}’s, one by one, and see whose tutorials suit your face.</p>
      <Link href="/start" className="btn btn-primary mt-5 w-full">
        Find my matches
      </Link>
    </section>
  ) : null;

  return (
    <div className="container-page pt-6 md:pt-10">
      {learner && (
        <BackLink href="/matches">Your matches</BackLink>
      )}

      {/* Words only at the top (the user's choice, 2026-12-11): no photo. The face profile photo is private, for matching,
          and their looks below each carry their own before and finished photos. The match card sits beside the words on
          computers, and between the name and the bio on phones. */}
      <div
        className={`grid gap-7 lg:grid-cols-[minmax(0,46rem)_minmax(0,22rem)] lg:grid-rows-[auto_1fr] lg:justify-between lg:gap-x-16 lg:gap-y-6 ${learner ? "" : "pt-2 md:pt-4"}`}
      >
        <header className="lg:col-start-1 lg:row-start-1">
          <h1 className="display display-2 text-ink">{expert.name}</h1>
          <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-base text-ink-2">
            <span>
              {/* The artist's own answers from their profile, which they fill in before they can publish. */}
              {expert.specialties.length > 0 ? `${yearsDoingMakeup(expert.years_experience)}, known for ${listOf(expert.specialties)}` : "Makeup artist"}
            </span>
          </p>
        </header>

        {matchCard && <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">{matchCard}</div>}

        {(expert.hidden_at || expert.bio) && (
          <div className="flex flex-col gap-6 lg:col-start-1 lg:row-start-2">
            {expert.hidden_at && (
              <p className="notice notice-warn">
                {/* Hidden by a suspension (lib/admin-moderate.ts suspendAccount, bookings.showArtistAgain): lifting it shows them. */}
                {expert.hidden_note?.startsWith("Account suspended:")
                  ? self
                    ? "Learners can’t see this page right now, because your account is suspended. We’ve emailed you about it."
                    : "Hidden from learners while their account is suspended. Lift the suspension from the admin page to show them again."
                  : expert.hidden_note
                    ? self
                      ? "Learners can’t see this page right now, while our team looks into a report. We’ve emailed you about it."
                      : `Hidden from learners after a report: ${expert.hidden_note} Show them again from the admin page.`
                    : self
                      ? "Learners can’t see this page right now, because you didn’t join a session. Our team will be in touch."
                      : "Hidden from learners after a missed session. Show them again from the admin page."}
              </p>
            )}
            {expert.bio && <p className="lede whitespace-pre-line">{expert.bio}</p>}
          </div>
        )}
      </div>

      <section id="tutorials" className="mt-16 scroll-mt-24 md:mt-24" aria-labelledby="looks-h">
        <h2 id="looks-h" className="display display-3 text-ink">
          Video tutorials by {first}
        </h2>
        {looks.length === 0 ? (
          <p className="mt-4 text-ink-2">{first} hasn’t published a video tutorial yet.</p>
        ) : (
          <ul role="list" className={wide ? "mt-8 flex max-w-[66rem] flex-col gap-12" : "mt-8 grid gap-x-6 gap-y-12 sm:grid-cols-2 lg:grid-cols-3"}>
            {looks.map((l) => {
              const lookSteps = steps.filter((s) => s.look_id === l.id);
              return (
              <li key={l.id}>
                <Link
                  href={`/looks/${l.id}`}
                  className={`look-link h-full ${wide ? "md:grid md:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] md:items-center md:gap-10" : ""}`}
                >
                  <BeforeAfter before={l.photo_before} after={l.photo_front} name={first} size={wide ? "md" : "sm"} />
                  <div className={`mt-5 flex flex-1 flex-col gap-1 ${wide ? "md:mt-0" : ""}`}>
                    {/* Tutorials with the Verified badge come first (lib/badge.ts), and say so. */}
                    {l.badge ? (
                      <span className="mb-1">
                        <VerifiedBadge />
                      </span>
                    ) : null}
                    <h3 className={`look-title display leading-tight text-ink ${wide ? "text-[23px] md:text-[30px]" : "text-[23px]"}`}>{l.title}</h3>
                    <p className="text-small text-ink-2">
                      {isFullLook(l.kind) ? "" : `${lookKindLabel(l.kind)}, `}
                      {isFullLook(l.kind) ? cap(l.difficulty) : l.difficulty}
                      {l.video_seconds ? `, ${videoLength(l.video_seconds)} video` : ""}
                      {l.chapters ? `, ${l.chapters} steps` : ""}
                    </p>
                    {wide && lookSteps.length > 0 && (
                      <ol className="mt-4 flex flex-col gap-2 border-t border-line pt-4 text-small text-ink" aria-label="Steps in this tutorial">
                        {lookSteps.slice(0, 5).map((s, i) => (
                          <li key={i} className="flex gap-3">
                            <span className="w-4 shrink-0 font-semibold text-rose-700 tabular-nums">{i + 1}</span>
                            <span className="min-w-0">{s.title}</span>
                          </li>
                        ))}
                        {lookSteps.length > 5 && <li className="pl-7 text-ink-2">and {lookSteps.length - 5} more</li>}
                      </ol>
                    )}
                    <div className={`mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-3 ${wide ? "pt-6" : "pt-4"}`}>
                      {l.owned ? (
                        <span className="inline-flex items-center gap-1.5 text-small font-semibold text-sage">
                          <CheckCircle className="size-5" />
                          In your library
                        </span>
                      ) : (
                        <span className="text-small text-ink-2">
                          <span className="text-title font-semibold text-ink tabular-nums">{formatAllIn(l.price_cents)}</span>
                          {canUnlock ? " to unlock" : ""}
                        </span>
                      )}
                      {/* The whole card is the link, and the button says where it goes: the tutorial's own page, where
                          it's unlocked (the user, 2026-12-11: "it should be more obvious that clicking this takes me to a
                          new page where i can unlock the tutorial"). */}
                      <span className={`btn btn-sm ${canUnlock && !l.owned ? "btn-primary" : "btn-secondary"}`}>
                        {l.owned ? "Watch the tutorial" : "See the tutorial"}
                        <ChevronRight className="-mr-1 size-4" />
                      </span>
                    </div>
                  </div>
                </Link>
              </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Below the tutorials, not at the top (the user, 2026-12-11: "this should be at the bottom or below not the top").
          Each look taught live has its own length and price (the user, 2026-12-12). */}
      {live ? (
        <section id="live" className="mt-16 scroll-mt-24 md:mt-24" aria-labelledby="live-h">
          <h2 id="live-h" className="display display-3 text-ink">
            Learn a look live with {first}
          </h2>
          <p className="lede mt-3 max-w-[46rem]">
            One to one on video. Watch the look done on {first}’s own face, step by step, and ask questions as it happens.
            Recorded, so the replay stays in your library.
          </p>
          <ul role="list" className="mt-8 grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
            {liveLooks.map((l, i) => (
              <li key={l.id}>
                <Link href={canBook ? `/experts/${id}/book?look=${l.id}` : `/looks/${l.id}`} className="look-link h-full">
                  <BeforeAfter before={l.photo_before} after={l.photo_front} name={first} size="sm" />
                  <div className="mt-4 flex flex-1 flex-col gap-1">
                    <h3 className="look-title display text-[23px] leading-tight text-ink">{l.title}</h3>
                    <p className="text-small text-ink-2">
                      {isFullLook(l.kind) ? "" : `${lookKindLabel(l.kind)}, `}
                      Live session, {lengthWords(l.live_minutes!)}
                    </p>
                    <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-3 pt-4">
                      <span className="text-title font-semibold text-ink tabular-nums">{formatAllIn(l.live_price_cents!)}</span>
                      <span id={i === 0 ? "live-cta" : undefined} className={`btn btn-sm ${canBook ? "btn-primary" : "btn-secondary"}`}>
                        {canBook ? "Choose a time" : "See the look"}
                        <ChevronRight className="-mr-1 size-4" />
                      </span>
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          {!canBook && viewer && !self && (
            <p className="notice notice-info mt-8 max-w-[46rem]">
              {viewer.role === "admin" ? (
                "Team accounts can’t book sessions."
              ) : (
                <>
                  To book {first},{" "}
                  <Link href={`/learn?next=${encodeURIComponent(`/experts/${id}`)}`} className="link font-semibold">
                    start learning with this account
                  </Link>
                  .
                </>
              )}
            </p>
          )}
          <p className="mt-6 flex gap-2 text-small text-ink-2">
            <CheckCircle className="size-5 shrink-0 text-rose-700" />
            Can’t make it? Switch to another time {first} has free, up to 24 hours before.
          </p>
        </section>
      ) : (
        <p className="notice notice-info mt-16 max-w-[46rem] md:mt-24">{first} isn’t taking live sessions right now.</p>
      )}

      <section id="compare" className="mt-16 grid scroll-mt-24 gap-8 md:mt-24 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1fr)] lg:gap-16" aria-labelledby="compare-h">
        {/* Beside the table, staying in view as it scrolls: the match at a glance, then a gentle tip for each feature
            that differs (the user's choice, 2026-12-11). */}
        <div className="lg:sticky lg:top-28 lg:self-start">
          <h2 id="compare-h" className="display display-3 text-ink">
            {learner ? `You and ${first}, feature by feature` : `${first}’s features`}
          </h2>
          {learner && <p className="lede mt-3">Skin tone counts most in your match.</p>}
          {match && known.length > 0 && (
            <div className="mt-8 flex items-center gap-4">
              <MatchRing score={match.score} size="md" />
              <p className="text-small text-ink-2">
                <span className="block text-body font-semibold text-ink">
                  {sameCount === known.length ? `All ${known.length} features the same` : `${sameCount} of ${known.length} features the same`}
                </span>
                {known.length > sameCount && `${known.length - sameCount} that ${known.length - sameCount === 1 ? "differs" : "differ"}`}
              </p>
            </div>
          )}
          {tips.length > 0 && (
            <div className="mt-8 border-t border-line pt-6">
              <h3 className="text-body font-semibold text-ink">Where you differ</h3>
              <ul role="list" className="mt-4 flex flex-col gap-4 text-small text-ink-2">
                {tips.map(({ row, tip }) => (
                  <li key={row.key}>
                    <span className="font-semibold text-ink">{row.label}.</span> {tip}
                  </li>
                ))}
              </ul>
              <p className="mt-5 text-label text-ink-2">Just suggestions: take what helps and skip the rest.</p>
            </div>
          )}
          {!learner && (!viewer || viewer.learns) && !self && (
            <Link href="/start" className="btn btn-secondary mt-6">
              Find my matches
            </Link>
          )}
        </div>
        <FaceTable rows={rows} first={first} withYou={!!learner} />
      </section>

      {!self && !expert.hidden_at && viewer?.role !== "admin" && (
        <p className="mt-16 border-t border-line pt-6 text-small text-ink-2 md:mt-20">
          Something wrong with {first}’s page?{" "}
          <Link href={`/report?artist=${id}`} className="link font-semibold">
            Report it
          </Link>
        </p>
      )}

      {canBook && live && (
        // On phones, only once the live looks have been scrolled past: the tutorials come first.
        <StickyAction watch="live-cta" after>
          <p className="leading-tight">
            <span className="block text-[20px] font-semibold text-ink tabular-nums">From {formatUsd(live.fromCents)}</span>
            <span className="text-tag text-ink-2">Live, one to one</span>
          </p>
          <a href="#live" className="btn btn-primary">
            Book live
          </a>
        </StickyAction>
      )}
    </div>
  );
}

function Likeness({ value }: { value: FeatureComparison["likeness"] }) {
  if (value === "same")
    return (
      <span className="inline-flex items-center gap-1 text-tag font-semibold text-rose-700">
        <CheckCircle className="size-4" />
        Same
      </span>
    );
  if (value === "close") return <span className="text-tag font-semibold text-ink-2">Close</span>;
  return null;
}

function FaceTable({ rows, first, withYou }: { rows: FeatureComparison[]; first: string; withYou: boolean }) {
  return (
    <div>
      <table className="w-full text-left text-small">
        <caption className="sr-only">{withYou ? `${first}’s features next to yours` : `${first}’s features`}</caption>
        <thead className="border-b border-line text-label text-ink-2">
          <tr>
            <th scope="col" className="py-3 pr-4 font-semibold">
              Feature
            </th>
            <th scope="col" className="px-2 py-3 font-semibold">
              {first}
            </th>
            {withYou && (
              <th scope="col" className="py-3 pl-4 font-semibold">
                You
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-line align-top">
              <th scope="row" className="py-3 pr-4 font-normal text-ink-2">
                {r.label}
              </th>
              <td className="px-2 py-3 font-semibold text-ink">{cap(r.theirs)}</td>
              {withYou && (
                <td className="py-3 pl-4 text-ink">
                  <span className="flex flex-col items-start gap-0.5">
                    {r.yours ? cap(r.yours) : <span className="text-ink-3">Not set</span>}
                    <Likeness value={r.likeness} />
                  </span>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ExpertPage(props: PageProps<"/experts/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ExpertProfile params={props.params} />
    </Suspense>
  );
}
