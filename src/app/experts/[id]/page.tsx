import { PortalIfAsked } from "@/components/PortalFrame";
import Link from "next/link";
import { waitCta, waitHref, waitThey, waitYou } from "@/lib/artist-wait";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getCurrentUser, openedByApp } from "@/lib/auth";
import { canSeeArtistPage } from "@/lib/face-gate";
import { all, one } from "@/lib/db";
import { artistWait, favoriteLooks, getExpertCard, getFaceProfile, toMatchProfile, VERIFIED_FIRST, type Look } from "@/lib/queries";
import { BADGE_SQL } from "@/lib/badge";
import { stepsShownSql } from "@/lib/snapshots";
import { compareFeatures, matchScore, type FeatureComparison } from "@/lib/face";
import { formatUsd, splitFees } from "@/lib/money";
import { aPercent, cap } from "@/lib/text";
import { videoLength } from "@/lib/video";
import { featureTip } from "@/lib/feature-tips";
import { LookKindChip } from "@/components/LookKindChip";
import { LIVE_GIVES, TickList } from "@/components/TickList";
import { MatchRing } from "@/components/MatchRing";
import { SaveArtist } from "@/components/SaveArtist";
import { LookFavorite } from "@/components/LookFavorite";
import { StickyAction } from "@/components/StickyAction";
import { FaceGate } from "@/components/FaceGate";
import { ShareButton } from "@/components/ShareButton";
import { Check, CheckCircle, ChevronRight } from "@/components/icons";
import { BackLink, BeforeAfter, PageSkeleton, VerifiedBadge, formatLearnerPrice, formatTutorialPrice } from "@/components/ui";
import { lengthWords } from "@/lib/booking-rules";
import { sampleLearner } from "@/lib/sample-learner";

/** Beside every price learners see (the user, 2026-12-17): what the price covers, and what checkout may add. */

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

async function ExpertProfile({ params, searchParams }: { params: PageProps<"/experts/[id]">["params"]; searchParams: PageProps<"/experts/[id]">["searchParams"] }) {
  const { id } = await params;
  const viewer = await getCurrentUser();
  // Someone who learns and teaches, looking at their own artist page, isn't scored against themselves.
  const self = viewer?.id === id;
  // A hidden artist's page is only for themselves and our team.
  const expert = await getExpertCard(id, { includeHidden: self || viewer?.role === "admin" });
  if (!expert) notFound();
  // Photo-first (lib/face-gate.ts): without a face photo, only the artist's name and the way to add one.
  // Opened from a friend's Share (?shared=1): the gate says a friend shared the page (the user, 2026-12-31).
  if (!(await canSeeArtistPage(viewer, id))) {
    const shared = (await searchParams).shared === "1" && !expert.hidden_at ? { artist: expert.name } : undefined;
    return <FaceGate kind="artist" heading={expert.name} path={`/experts/${id}`} signedIn={!!viewer} teachesOnly={!!viewer?.teaches && !viewer.learns} shared={shared} />;
  }
  const face = (await getFaceProfile(id, "artist"))!;
  // The back link goes back to the list the artist was opened from (the user, 2026-12-20, of Browse): the Browse deck and
  // the Saved page say which with ?from=; from anywhere else, the learner's matches.
  const from = (await searchParams).from;
  const back = BACK[typeof from === "string" && Object.hasOwn(BACK, from) ? (from as keyof typeof BACK) : "matches"];
  const first = expert.name;
  // Seen only by the artist and our team until their tax information is in (the user, 2026-12-15: "tutorials stop
  // selling") and their card works (2026-12-31; lib/artist-wait.ts); others don't find the page (queries.VISIBLE).
  const wait = expert.hidden_at ? null : await artistWait(id);
  const unlisted = !!wait;
  // Shared only while anyone may open the page: on show, with tax information and card in, and not in the iPhone app's pages.
  const shareable = !expert.hidden_at && !unlisted && !(viewer && (await openedByApp()));

  const learnerFace = viewer?.learns && !self ? await getFaceProfile(viewer.id, "learner") : undefined;
  // The artist on their own page sees it as learners do, matched with a made-up learner (the user, 2026-12-17): worked
  // out from their own face each time, shown as a preview, and never saved.
  const sample = self ? sampleLearner(toMatchProfile(face)) : null;
  const learner = learnerFace ? toMatchProfile(learnerFace) : (sample?.profile ?? null);
  const match = learner ? matchScore(learner, toMatchProfile(face)) : null;
  const rows = compareFeatures(learner, toMatchProfile(face));
  // The features both of you have said, how many are the same, and a gentle tip for each one that differs.
  const known = rows.filter((r) => r.likeness !== null);
  const sameCount = known.filter((r) => r.likeness === "same").length;
  const tips = learner ? rows.flatMap((row) => (featureTip(row) ? [{ row, tip: featureTip(row)! }] : [])) : [];

  const published = await all<Look & { owned: number; chapters: number; badge: number }>(
    // Steps as the viewer is shown them (lib/snapshots.ts stepsShownSql): a buyer's from the video they bought, and none
    // that wait to be checked against a new video.
    `SELECT l.*, EXISTS(SELECT 1 FROM purchases p WHERE p.look_id = l.id AND p.user_id = ?) AS owned, ${BADGE_SQL} AS badge,
            ${stepsShownSql("b.video_file")} AS chapters
       FROM looks l
       LEFT JOIN LATERAL (SELECT s.video_file FROM purchases pu JOIN payments pay ON pay.id = pu.payment_id
                            JOIN look_snapshots s ON s.id = pay.snapshot_id
                           WHERE pu.user_id = ? AND pu.look_id = l.id LIMIT 1) b ON TRUE
      WHERE l.expert_id = ? AND l.status = 'published' ORDER BY ${VERIFIED_FIRST}`,
    viewer?.id ?? "", viewer?.id ?? "", id,
  );
  // A look can be a video tutorial, taught live, or both (the user, 2026-12-12): each list has its own.
  const looks = published.filter((l) => l.sell_tutorial && l.video_file);
  const liveLooks = expert.live_enabled
    ? published.filter((l) => l.sell_live && l.live_minutes && l.live_price_cents).sort((a, b) => a.live_price_cents! - b.live_price_cents!)
    : [];

  const live = liveLooks.length ? { fromCents: splitFees(liveLooks[0].live_price_cents!).shownCents } : null;
  // Learners and visitors book; an artist who doesn't learn, or the artist themselves, can't. Nor anyone, while hidden.
  const canBook = !!live && !expert.hidden_at && (!viewer || (viewer.learns && !self));
  // The same people can unlock a look: its card says so (the user, 2026-12-11: "shouldnt there be something here to
  // unlock the tutorial"). The card opens the look's page, where it's unlocked.
  const canUnlock = !expert.hidden_at && (!viewer || (viewer.learns && !self));

  // The card beside the name (the user's choice, 2026-12-11): the match, for a learner who has one; an invitation, for
  // anyone who could learn and hasn't matched yet; and for the artist themselves, how learners see the page.
  // The bookmark on the match card: whether this learner has saved them already (swiped right or pressed it before).
  const saved = !!learnerFace && !!await one("SELECT 1 FROM artist_picks WHERE user_id = ? AND expert_id = ? AND choice = 'saved'", viewer!.id, id);

  // A learner's favourite looks (LookFavorite): a heart on each look, filled and ringed on the ones they like, so they
  // stand out when they come back (the user, 2026-12-20: "so when they go on the artist page they can see which ones
  // they like (it stands out)"). Not for the artist themselves, nor anyone signed out.
  const favs = viewer?.learns && !self ? await favoriteLooks(viewer.id) : null;
  const heart = (l: Look) =>
    favs && <LookFavorite lookId={l.id} title={l.title} on={favs.has(l.id)} className="absolute top-3 right-3 z-10" />;

  // Where the card's first button goes: the tutorials, or the live sessions when there are no tutorials.
  const lookButtons = (
    <>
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
    </>
  );

  // The match, the page's one big moment (the redesign, 2026-12-20: "make the artist page look award winning"): a white
  // card on the head band, its ring in the buttons' coral-to-rose. What it says and offers is as approved (2026-12-11).
  const ring = <MatchRing score={match?.score ?? null} size="hero" id="head" />;
  const counts = known.length > 0 && (
    <p className="mt-1.5 text-base text-ink-2">
      {sameCount} of {known.length} features the same
    </p>
  );
  const matchCard = sample && match ? (
    <section aria-labelledby="match-h" className="artist-match">
      <p className="s-label s-label-peach mb-5">Preview</p>
      {ring}
      <h2 id="match-h" className="artist-match-title">
        <span className="sr-only">{aPercent(match.score)} </span>Blurbule match with {sample.name}’s features
      </h2>
      {counts}
      {/* The notice at the top of the page says who the made-up learner is (the owner, 2026-12-12: not twice). */}
      <p className="mt-5 text-base text-ink-2">Each learner sees their own match with you here.</p>
      <div className="artist-match-actions">
        {lookButtons}
        <Link href="/studio/profile" className="btn btn-ghost w-full">
          Edit your profile
        </Link>
      </div>
    </section>
  ) : match ? (
    <section aria-labelledby="match-h" className="artist-match">
      <div className="flex items-start justify-between gap-4">
        {ring}
        {!expert.hidden_at && <SaveArtist id={id} name={first} saved={saved} />}
      </div>
      <h2 id="match-h" className="artist-match-title">
        <span className="sr-only">{aPercent(match.score)} </span>Blurbule match with your features
      </h2>
      {counts}
      <div className="artist-match-actions">{lookButtons}</div>
    </section>
  ) : !self && (!viewer || viewer.learns) ? (
    <section aria-labelledby="match-h" className="artist-match">
      {ring}
      <h2 id="match-h" className="artist-match-title">
        How well does {first} match you?
      </h2>
      <p className="mt-5 text-base text-ink-2">Compare your features with {first}’s, one by one, and see whose tutorials suit your face.</p>
      {/* Back to this page once the face scan is done: the page's one way to it (the user's #21, approved 2026-12-20:
          the top card's button renamed "See how we match", the lower "Find my matches" gone). */}
      <Link href={`/start?next=${encodeURIComponent(`/experts/${id}`)}`} className="btn btn-primary mt-6 w-full">
        See how we match
      </Link>
    </section>
  ) : null;

  // The first finished photo on the page loads first: on a computer it's on the first screen.
  const firstPhoto = looks[0]?.id ?? liveLooks[0]?.id;

  return (
    <div className="artist-page container-page pt-6 md:pt-10">
      {learnerFace && <BackLink href={back.href}>{back.label}</BackLink>}
      {sample && (
        <p className="notice notice-info mb-8 max-w-[46rem]">
          <strong className="font-semibold">Preview: your page as learners see it.</strong> {sample.name} is a made-up learner,
          standing in for a real one so you can see the match, the comparison and the tips. Nothing in this preview is saved.
        </p>
      )}

      {/* Words only at the top (the user's choice, 2026-12-11): no photo. The face profile photo is private, for matching,
          and their looks below each carry their own before and finished photos. The head sits on a soft blush band
          (edge to edge on phones), the match card beside the words on computers, and between the name and the bio on
          phones. The bio is the artist's own words, so it reads as their quote, level with the foot of the match card
          on computers. */}
      <div className="artist-head">
        <div className="grid gap-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,23.5rem)] lg:grid-rows-[auto_1fr] lg:gap-x-14 lg:gap-y-8">
          <header className="lg:col-start-1 lg:row-start-1">
            <div className="flex items-start justify-between gap-4">
              <h1 className="display artist-name min-w-0 text-ink">{expert.name}</h1>
              {shareable && (
                <span className="mt-1 shrink-0">
                  <ShareButton path={`/experts/${id}`} title={`${first} on Blurbule`} text={`${first}’s makeup looks on Blurbule`} />
                </span>
              )}
            </div>
            {/* The artist's own answers from their profile, which they fill in before they can publish: a ticked line
                each (the user, 2026-12-20: "to fill up empty space, make 9 years doing makeup, known for everyday, soft
                glam and bold lip separate lines checkmark"). */}
            {expert.specialties.length > 0 ? (
              <ul role="list" className="mt-6 flex flex-col gap-3 text-body text-ink">
                {[yearsDoingMakeup(expert.years_experience), `Known for ${listOf(expert.specialties)}`].map((t) => (
                  <li key={t} className="flex items-start gap-2.5 text-balance">
                    {/* The home page's olive tick (the user, 2026-12-20: "change the pink checkmark to the hero one"),
                        centred on the first line. */}
                    <Check className="mt-[5px] size-4 text-olive-ink" />
                    {t}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-4 text-body text-ink-2">Makeup artist</p>
            )}
            {/* What can't be had here right now: one red bubble each, as on the artist's own Looks pages, in place of
                an empty section (the user, 2026-12-17). */}
            {(looks.length === 0 || !live) && (
              <p className="mt-5 flex flex-wrap gap-2">
                {looks.length === 0 && <span className="chip bg-danger-soft text-danger">No video tutorials yet</span>}
                {!live && <span className="chip bg-danger-soft text-danger">Not taking live sessions</span>}
              </p>
            )}
          </header>

          {matchCard && <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">{matchCard}</div>}

          {(expert.hidden_at || unlisted || expert.bio) && (
            <div className="flex flex-col gap-6 lg:col-start-1 lg:row-start-2 lg:self-end">
              {wait && (
                <p className="notice notice-warn">
                  {self ? (
                    <>
                      Learners can’t see this page or buy your tutorials until you {waitYou(wait)}.{" "}
                      <Link href={waitHref(wait)} className="link font-semibold">
                        {waitCta(wait)}
                      </Link>
                    </>
                  ) : (
                    `Hidden from learners until this artist ${waitThey(wait)}.`
                  )}
                </p>
              )}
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
              {expert.bio && (
                <blockquote className="artist-bio">
                  <span className="artist-bio-mark" aria-hidden="true">
                    “
                  </span>
                  <p className="whitespace-pre-line">{expert.bio}</p>
                </blockquote>
              )}
            </div>
          )}
        </div>
      </div>

      {/* The tutorials and the live sessions, each in a white box (the user, 2026-12-17: the page looked flat). No price
          note in either box (the user, 2026-12-20: "remove this from artist page: Prices include all platform and
          processing fees. Any applicable taxes are added at checkout."): the look's page and the booking page say it,
          beside the price paid. */}
      {looks.length > 0 && (
        <LookBox
          id="tutorials"
          labelId="looks-h"
          title={`Video tutorials by ${first}`}
          count={looks.length}
          className="mt-8 md:mt-10"
          intro={
            <p className="lede mt-4 max-w-[40rem]">
              Watch the look done on {first}’s face, at your own pace. Each tutorial lists every product and shade {first} used,
              and you can rewatch it any time.
            </p>
          }
        >
          {looks.map((l) => (
            <li key={l.id} className="look-fav relative">
              <Link href={`/looks/${l.id}`} className="look-link h-full">
                <BeforeAfter before={l.photo_before} after={l.photo_front} name={first} size="sm" priority={l.id === firstPhoto} />
                <div className="mt-4 flex flex-1 flex-col gap-1">
                  {/* Full or partial (the user, 2026-12-20), then the Verified badge: tutorials with it come first
                      (lib/badge.ts), and say so. */}
                  <span className="mb-1 flex flex-wrap items-center gap-2">
                    <LookKindChip kind={l.kind} />
                    {l.badge ? <VerifiedBadge /> : null}
                  </span>
                  <h3 className="look-title display text-[23px] leading-tight text-ink">{l.title}</h3>
                  <p className="text-base text-ink-2">
                    {cap(l.difficulty)}
                    {l.video_seconds ? `, ${videoLength(l.video_seconds)} video` : ""}
                    {l.chapters ? `, ${l.chapters} steps` : ""}
                  </p>
                  <div className="artist-look-foot">
                    {l.owned ? (
                      <span className="inline-flex items-center gap-1.5 text-base font-semibold text-sage">
                        <CheckCircle className="size-5" />
                        In your library
                      </span>
                    ) : (
                      <span className="text-base text-ink-2">
                        <span className="artist-price">{formatTutorialPrice(l.price_cents)}</span>
                        {canUnlock ? " to unlock" : ""}
                      </span>
                    )}
                    {/* The whole card is the link, and the button says where it goes: the tutorial's own page, where
                        it's unlocked (the user, 2026-12-11: "it should be more obvious that clicking this takes me to a
                        new page where i can unlock the tutorial"). "Watch", owned or not (2026-12-31: "should say watch",
                        of "See the tutorial"; then "just watch not 'watch the tutorial'": the price beside it
                        already says "to unlock"). */}
                    <span className={`btn btn-sm ${canUnlock && !l.owned ? "btn-primary" : "btn-secondary"}`}>
                      Watch
                      <ChevronRight className="-mr-1 size-4" />
                    </span>
                  </div>
                </div>
              </Link>
              {heart(l)}
            </li>
          ))}
        </LookBox>
      )}

      {/* Below the tutorials, not at the top (the user, 2026-12-11: "this should be at the bottom or below not the top").
          Each look taught live has its own length and price (the user, 2026-12-12). Three cards to a row (the user,
          2026-12-19: "i liked the 3 colum design"). */}
      {live ? (
        <LookBox
          id="live"
          labelId="live-h"
          title={`Learn a look live with ${first}`}
          count={liveLooks.length}
          className={looks.length > 0 ? "mt-6 md:mt-8" : "mt-8 md:mt-10"}
          intro={
            <>
              <p className="lede mt-4 max-w-[40rem]">
                One to one, just you and {first} on a video call. Watch the look done on {first}’s face, step by step, and
                ask questions as it happens.
              </p>
              {/* What every live session gives (LIVE_GIVES), together on a soft panel. */}
              <TickList
                items={LIVE_GIVES}
                lineSize="text-base"
                className={`mt-6 gap-5 rounded-[20px] bg-paper-2 p-5 sm:p-6 ${liveLooks.length === 1 ? "lg:grid-cols-2 lg:gap-8" : liveLooks.length === 2 ? "md:grid-cols-2 md:gap-8 lg:grid-cols-1 lg:gap-5" : "md:grid-cols-2 md:gap-8"}`}
              />
            </>
          }
          after={
            !canBook &&
            viewer &&
            !self && (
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
            )
          }
        >
          {liveLooks.map((l, i) => (
            <li key={l.id} className="look-fav relative">
              <Link href={canBook ? `/experts/${id}/book?look=${l.id}` : `/looks/${l.id}`} className="look-link h-full">
                <BeforeAfter before={l.photo_before} after={l.photo_front} name={first} size="sm" priority={l.id === firstPhoto} />
                <div className="mt-4 flex flex-1 flex-col gap-1">
                  <span className="mb-1">
                    <LookKindChip kind={l.kind} />
                  </span>
                  <h3 className="look-title display text-[23px] leading-tight text-ink">{l.title}</h3>
                  <p className="text-base text-ink-2">Live session, {lengthWords(l.live_minutes!)}</p>
                  <div className="artist-look-foot">
                    <span className="artist-price">{formatLearnerPrice(l.live_price_cents!)}</span>
                    <span id={i === 0 ? "live-cta" : undefined} className={`btn btn-sm ${canBook ? "btn-primary" : "btn-secondary"}`}>
                      {canBook ? "Choose a time" : "See the look"}
                      <ChevronRight className="-mr-1 size-4" />
                    </span>
                  </div>
                </div>
              </Link>
              {heart(l)}
            </li>
          ))}
        </LookBox>
      ) : null}

      <section id="compare" className="artist-box mt-6 scroll-mt-24 md:mt-8" aria-labelledby="compare-h">
        <div className="grid gap-8 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1fr)] lg:gap-16">
          {/* Beside the table, staying in view as it scrolls: the match at a glance, then a gentle tip for each feature
              that differs (the user's choice, 2026-12-11). */}
          <div className="lg:sticky lg:top-28 lg:self-start">
            <h2 id="compare-h" className="display display-3 text-ink">
              {sample ? `${sample.name} and ${first}, feature by feature` : learner ? `You and ${first}, feature by feature` : `${first}’s features`}
            </h2>
            {learner && <p className="lede mt-3">{sample ? "Skin tone counts most in a match." : "Skin tone counts most in your match."}</p>}
            {match && known.length > 0 && (
              <div className="mt-7 flex items-center gap-4 rounded-[20px] bg-paper-2 p-4">
                <MatchRing score={match.score} size="md" id="compare" />
                <p className="text-base text-ink-2">
                  <span className="block font-semibold text-ink">
                    {sameCount === known.length ? `All ${known.length} features the same` : `${sameCount} of ${known.length} features the same`}
                  </span>
                  {known.length > sameCount && `${known.length - sameCount} that ${known.length - sameCount === 1 ? "differs" : "differ"}`}
                </p>
              </div>
            )}
            {tips.length > 0 && (
              <div className="mt-8 border-t border-line pt-6">
                <h3 className="text-title font-semibold text-ink">{sample ? `Where ${sample.name} differs, and the tips they see` : "Where you differ"}</h3>
                <ul role="list" className="mt-4 flex flex-col gap-4 text-base text-ink-2">
                  {tips.map(({ row, tip }) => (
                    <li key={row.key}>
                      <span className="font-semibold text-ink">{row.label}.</span> {tip}
                    </li>
                  ))}
                </ul>
                <p className="mt-5 text-base text-ink-2">Just suggestions: take what helps and skip the rest.</p>
              </div>
            )}
          </div>
          <FaceTable
            rows={rows}
            first={first}
            withYou={!!learner}
            you={sample ? { label: `${sample.name} (sample)`, theirs: `${sample.name}’s` } : { label: "You", theirs: "yours" }}
          />
        </div>
      </section>

      {!self && !expert.hidden_at && viewer?.role !== "admin" && (
        <p className="mt-12 border-t border-line pt-4 text-base text-ink-2 md:mt-16">
          Something wrong with {first}’s page?{" "}
          <Link href={`/report?artist=${id}`} className="link inline-flex min-h-11 items-center font-semibold">
            Report it
          </Link>
        </p>
      )}

      {canBook && live && (
        // On phones, only once the live looks have been scrolled past: the tutorials come first.
        <StickyAction watch="live-cta" after>
          <p className="leading-tight">
            <span className="block text-[20px] font-semibold text-ink tabular-nums">From {formatUsd(live.fromCents)}</span>
            <span className="text-base text-ink-2">Live, one to one</span>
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
      <span className="artist-like artist-like-same">
        <CheckCircle className="size-3.5" />
        Same
      </span>
    );
  if (value === "close") return <span className="artist-like artist-like-close">Close</span>;
  return null;
}

/**
 * A box of looks: its heading and words, then its cards, three to a row on computers (the user, 2026-12-19: "i liked the
 * 3 colum design"). While there are fewer than three, the words sit beside the cards (one look: the words take two of
 * the three columns; two looks: one), so no row ends half empty; from three, above them. Tablets: two to a row, the words
 * beside a lone look. Cards stay a third of the box wide on computers whatever the count, as the grid inside matches the
 * box's own columns and gap.
 */
function LookBox({
  id,
  labelId,
  title,
  count,
  intro,
  after,
  className,
  children,
}: {
  id: string;
  labelId: string;
  title: string;
  count: number;
  intro: React.ReactNode;
  after?: React.ReactNode;
  className: string;
  children: React.ReactNode;
}) {
  const words = count === 1 ? "lg:col-span-2" : count === 2 ? "sm:col-span-2 lg:col-span-1" : "sm:col-span-2 lg:col-span-3";
  const cards = count === 1 ? "" : count === 2 ? "sm:col-span-2 sm:grid-cols-2" : "sm:col-span-2 sm:grid-cols-2 lg:col-span-3 lg:grid-cols-3";
  return (
    <section id={id} className={`artist-box scroll-mt-24 ${className}`} aria-labelledby={labelId}>
      <div className="grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
        <div className={words}>
          <h2 id={labelId} className="display display-3 text-ink">
            {title}
          </h2>
          {intro}
        </div>
        <ul role="list" className={`grid gap-x-6 gap-y-10 ${cards}`}>
          {children}
        </ul>
      </div>
      {after}
    </section>
  );
}

/** `you`: the learner's column, named for the viewer ("You", "yours") or for the artist's made-up learner. */
function FaceTable({ rows, first, withYou, you }: { rows: FeatureComparison[]; first: string; withYou: boolean; you: { label: string; theirs: string } }) {
  return (
    <div>
      <table className="w-full text-left text-base">
        <caption className="sr-only">{withYou ? `${first}’s features next to ${you.theirs}` : `${first}’s features`}</caption>
        <thead className="border-b-2 border-line text-label text-ink-2">
          <tr>
            <th scope="col" className="py-3 pr-4 font-semibold">
              Feature
            </th>
            <th scope="col" className="px-2 py-3 font-semibold">
              {first}
            </th>
            {withYou && (
              <th scope="col" className="py-3 pl-4 font-semibold">
                {you.label}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-line align-top">
              <th scope="row" className="py-3.5 pr-4 font-normal text-ink-2">
                {r.label}
              </th>
              <td className="px-2 py-3.5 font-semibold text-ink">{cap(r.theirs)}</td>
              {withYou && (
                <td className="py-3.5 pl-4 text-ink">
                  <span className="flex flex-col items-start gap-1">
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

const BACK = {
  matches: { href: "/matches", label: "Your matches" },
  browse: { href: "/browse", label: "Browse all artists" },
  saved: { href: "/saved", label: "Your saved artists" },
  passed: { href: "/saved?view=passed", label: "Artists you passed on" },
} as const;

export default function ExpertPage(props: PageProps<"/experts/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <PortalIfAsked searchParams={props.searchParams}>
        <ExpertProfile params={props.params} searchParams={props.searchParams} />
      </PortalIfAsked>
    </Suspense>
  );
}
