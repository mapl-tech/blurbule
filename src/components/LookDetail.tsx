// A look's page (app/looks/[id]), and the same page opened from its editor inside the Artist studio
// (app/studio/looks/[id]/view): one page, so what learners see is what its artist sees (the user, 2027-01-01).
import Link from "next/link";
import { waitCta, waitHref, waitThey, waitYou } from "@/lib/artist-wait";
import { type ReactNode } from "react";
import { notFound, redirect } from "next/navigation";
import { after } from "next/server";
import { getCurrentUser, IN_APP_BUY, openedByApp } from "@/lib/auth";
import { canSeeLookPage } from "@/lib/face-gate";
import { FaceGate } from "@/components/FaceGate";
import { ShareButton } from "@/components/ShareButton";
import { one, run, nowIso, parseJson } from "@/lib/db";
import { PAUSED_SQL } from "@/lib/card-sql";
import {
  artistShown,
  artistWait,
  getLook,
  getProducts,
  getFaceProfile,
  hasPurchased,
  lookStats,
  toMatchProfile,
  type LookChapter,
  type LookProduct,
} from "@/lib/queries";
import { knownUndertone, lidPhrase, matchScore, shadesName, toShades, type PartialFeatureSet } from "@/lib/face";
import { mediaUrl } from "@/lib/media";
import { videoSource, type VideoSource } from "@/lib/files";
import { aPercent, cap } from "@/lib/text";
import { formatUsd, splitFees, tutorialFees } from "@/lib/money";
import { buyLook } from "@/app/actions/commerce";
import { staleProductIds, verifyStoredProduct } from "@/lib/affiliate";
import { AngleViewer } from "@/components/AngleViewer";
import { TutorialPlayer } from "@/components/TutorialPlayer";
import { videoLength, videoLengthWords, videoTime } from "@/lib/video";
import { StickyAction } from "@/components/StickyAction";
import { HideHeaderOnScroll } from "@/components/HideHeaderOnScroll";
import { ResendLinkForm } from "@/components/AccountForms";
import { CheckCircle, Drop, Lock } from "@/components/icons";
import { LIVE_GIVES, TickList } from "@/components/TickList";
import { skinTypeInfo, type SkinType } from "@/lib/skin-types";
import { BackLink, InlineEmail, Swatch, VerifiedBadge, formatWhen } from "@/components/ui";
import { PUBLISH_WORDS } from "@/lib/look-editor-words";
import { openedInPortal } from "@/lib/portal-links";
import { checkDue } from "@/lib/learner-checks";
import { getPayment } from "@/lib/payments";
import { LearnerCheckSection } from "@/components/LearnerCheckSection";
import { suspendedNote } from "@/lib/admin-moderate";
import { liveLook } from "@/lib/bookings";
import { hasBadge } from "@/lib/badge";
import { ProductRow } from "@/components/ProductList";
import { LookKindChip } from "@/components/LookKindChip";
import { lengthShort, lengthWords } from "@/lib/booking-rules";
import { changedSince, getSnapshot, tutorialFor } from "@/lib/snapshots";
import { canPostTry, lookTries, myTryCount, TRIES_PER_LOOK, TRIES_SHOWN } from "@/lib/tries";
import { TriesSection } from "@/components/Tries";

/**
 * The tab says which look this is. Drafts are private, so their names never reach the title. Search engines and link
 * previews never have a face photo, so they get what the gate shows (lib/face-gate.ts): the title and, for a look anyone
 * may open, its finished photo and its artist's first name as its link preview (lib/share-card.tsx; the user, 2026-12-31).
 * The page is kept out of search results and the sitemap.
 */

/** Beside every price learners see (the user, 2026-12-17): what it covers, and what checkout may add. */
// The price shown is the artist's price with a third added, a tutorial's rounded up to the next whole dollar (money.ts); the
// card fee and taxes come at checkout (the user, 2026-12-24 and 2026-12-28).
const PRICE_NOTE = "The card processing fee and any applicable taxes are added at checkout.";

/** What a live session gives, as it's built: the products once it's over (sessions/[id]), and the replay. */

/** "Same skin tone (Deep), warm undertone and hooded eyes": match reasons as one readable phrase. */
function listReasons(labels: string[]) {
  const parts = labels.map((l, i) => (i === 0 ? l : l.charAt(0).toLowerCase() + l.slice(1)));
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "");
}

export async function LookDetail({
  params,
  searchParams,
  inStudio = false,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  /** Opened from its editor (app/studio/looks/[id]/view): inside the Artist studio, so its artist only. */
  inStudio?: boolean;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const viewer = await getCurrentUser();
  // What the page needs is read a few at a time rather than one after another (the user, 2026-12-31: "Things are really
  // slow"): each group below only reads, and needs only what came before it.
  const [openedInApp, suspended, look] = await Promise.all([
    // Whether the page was opened inside the iPhone app, read here with the rest of the request: read after the queries
    // below, it could come after the page was sent (a visitor who has already left), where Next.js refuses it.
    !!viewer && openedByApp(),
    // Suspended by our team (lib/admin-moderate.ts): they can watch what they bought, not buy more.
    viewer ? suspendedNote(viewer.id) : null,
    getLook(id),
  ]);
  const isOwner = !!viewer && look?.expert_id === viewer.id;
  // The studio's "View as learners see it" is its artist's alone; anyone else gets the look's usual page.
  if (inStudio && !isOwner) redirect(`/looks/${id}`);
  const [owned, shown, wait] = await Promise.all([
    // A look the artist stopped selling stays open to everyone who bought it: they keep what they paid for.
    !!look && hasPurchased(viewer?.id, look.id),
    // So does every look of an artist who's hidden after missing a session (bookings.hideArtist), or whose tax information
    // isn't in yet (the user, 2026-12-15: "tutorials stop selling") or whose card doesn't work (2026-12-31;
    // lib/artist-wait.ts): not on show or for sale.
    !look || artistShown(look.expert_id),
    look && look.status === "published" ? artistWait(look.expert_id) : null,
  ]);
  const hidden = !!look && !shown;
  const unlisted = !!wait;
  const staff = viewer?.role === "admin";
  // A look its artist deleted stays only for the learners who bought it (lib/look-spots.ts), and our team.
  if (!look || (look.deleted_at && !owned && !staff) || ((look.status !== "published" || hidden) && !isOwner && !owned && !staff)) notFound();
  // Photo-first (lib/face-gate.ts): without a face photo, only the look's title and the way to add one. Its artist, our
  // team, and learners who bought it or booked it live get straight in.
  if (!(await canSeeLookPage(viewer, look))) {
    // Opened from a friend's Share (?shared=1): the gate says so, with the look's finished photo, its name and its
    // artist's first name, which the link's preview already showed them (the user, 2026-12-31). Only a look anyone may
    // open gets here (drafts and hidden artists' looks stop above).
    const shared =
      sp.shared === "1"
        ? {
            artist: (await one<{ name: string }>("SELECT display_name AS name FROM users WHERE id = ?", look.expert_id))?.name ?? "",
            photo: look.status === "published" && !unlisted ? mediaUrl(look.photo_front) : null,
          }
        : undefined;
    return <FaceGate kind="look" heading={look.title} path={`/looks/${look.id}`} signedIn={!!viewer} teachesOnly={!!viewer?.teaches && !viewer.learns} shared={shared} />;
  }

  const [expertRow, face, stats, boughtWith] = await Promise.all([
    one<{ name: string }>("SELECT u.display_name AS name FROM users u JOIN expert_profiles e ON e.user_id = u.id WHERE u.id = ?", look.expert_id),
    getFaceProfile(look.expert_id, "artist"),
    lookStats(look.id),
    // The tutorial's checklist (lib/learner-checks.ts): REPORT_HOURS after buying it, to say whether it had everything. It
    // follows the tutorial (components/LearnerCheckSection.tsx), and the card beside the video points down to it.
    owned && viewer
      ? one<{ payment_id: string | null }>("SELECT payment_id FROM purchases WHERE user_id = ? AND look_id = ?", viewer.id, look.id).then((r) => r?.payment_id ?? null)
      : null,
    // When a buyer last opened it: their portal lists what they're watching, latest first.
    owned ? run("UPDATE purchases SET last_viewed_at = ? WHERE user_id = ? AND look_id = ?", nowIso(), viewer!.id, look.id) : null,
  ]);
  const expert = expertRow!;
  const first = expert.name;
  const lids = face ? parseJson<PartialFeatureSet>(face.features, {}).lidType : undefined;
  const [pausedRow, due, bought] = await Promise.all([
    // Paused while a bank dispute of what they paid, ruled theirs, is unpaid (card-sql.PAUSED_SQL; the user, 2026-12-19).
    boughtWith && !isOwner ? one(`SELECT 1 AS x WHERE ${PAUSED_SQL("?")}`, boughtWith) : null,
    boughtWith ? checkDue(boughtWith, viewer!.id) : null,
    boughtWith && !isOwner ? getPayment(boughtWith) : null,
  ]);
  const paused = !!boughtWith && !isOwner && !!pausedRow;
  const unlocked = (owned && !paused) || isOwner || viewer?.role === "admin";
  // Taught as a video tutorial, live, or both (the user, 2026-12-12). A tutorial needs its video to be sold.
  const tutorialOn = !!look.sell_tutorial && !!look.video_file;
  const [boughtVersion, learnerFace, tutorial, products, ended, badge, live] = await Promise.all([
    // Changed by its artist since this learner bought it: their receipt keeps the look as they bought it
    // (lib/snapshots.ts; the user, 2026-12-15, after Etsy).
    bought ? getSnapshot(bought.snapshot_id).then(async (version) => ({ version, changed: !!version && (await changedSince(version)) })) : undefined,
    viewer?.learns && !isOwner ? getFaceProfile(viewer.id, "learner") : undefined,
    // The tutorial as this viewer watches it (lib/snapshots.ts tutorialFor): a buyer keeps the video they bought, with its
    // length, step times and captions, after its artist puts up a new one; anyone else gets the look's own, with its step
    // times once they're checked against its video.
    tutorialFor(viewer?.id, look),
    getProducts(look.id),
    // A learner whose live session of this look is over gets its products, as they booked it, and keeps them, as on the
    // session's page: never before it's over (the owner's notes, 2026-12-16: "once your session is completed").
    viewer && !isOwner
      ? one<{ snapshot_id: string | null }>(
          "SELECT snapshot_id FROM bookings WHERE user_id = ? AND look_id = ? AND status IN ('completed','no_show_user') ORDER BY starts_at DESC LIMIT 1",
          viewer.id,
          look.id,
        ).then(async (session) => (session ? { session, snapshot: await getSnapshot(session.snapshot_id) } : undefined))
      : undefined,
    // The Verified badge, earned by a learner's checklist or our team's check (lib/badge.ts).
    tutorialOn && hasBadge(look.id),
    // Bookable live now: on sale live, with its artist taking live sessions (bookings.liveLook).
    look.status === "published" && !hidden ? liveLook(look.id) : undefined,
  ]);
  const changedSinceBought = !!boughtVersion?.changed;

  // Shared only when anyone may open it: published (not a draft, nor off sale until fixed), not deleted, its artist on show
  // with their tax information in. Not in the iPhone app's pages, which have no share sheet of their own yet.
  const shareable = look.status === "published" && !look.deleted_at && !hidden && !unlisted && !openedInApp;
  const match = learnerFace && face ? matchScore(toMatchProfile(learnerFace), toMatchProfile(face)) : null;

  const chapters = tutorial.chapters;
  const sessionProducts = ended ? (ended.snapshot?.products ?? products) : null;
  const transcript = unlocked ? tutorial.transcript : null;

  // Store links that couldn't be checked yet are tried again in the background, at most every 6 hours, so they appear
  // here once they're confirmed even if the artist doesn't come back to the studio.
  // Shown as a tutorial: on sale as one, or bought. Buyers keep the video and their checklist even if the artist stops
  // selling it as a video tutorial. Its video is looked up while the store links are (neither needs the other).
  const tutorialShown = !!tutorial.video_file && (tutorialOn || owned);
  const [stale, tutorialVideo] = await Promise.all([
    look.status === "published" ? staleProductIds(look.id) : [],
    tutorialShown && unlocked ? videoSource(tutorial.video_file) : null,
  ]);
  if (stale.length) after(async () => { for (const pid of stale) await verifyStoredProduct(pid); });
  const fees = tutorialFees(look.price_cents);
  const canBook = !!live && !isOwner && (!viewer || viewer.learns);
  // Learners and visitors buy; an artist who doesn't learn can't (their own looks are already open to them).
  const canBuy = tutorialOn && !unlocked && !paused && !hidden && (!viewer || viewer.learns);
  // Before buying a tutorial: its chapters and a peek at its shopping list, under the photos (Preview).
  const peek = tutorialShown && !unlocked && (chapters.length > 0 || products.length > 0);
  // Opened inside the iPhone app: the tutorial is bought through Apple there, never with a card here (auth.openedByApp).
  const inApp = canBuy && openedInApp;
  // A learner pays once their email is confirmed; until then the card says so and offers the link again.
  const needsEmail = canBuy && !!viewer && !viewer.email_verified_at;

  const facts = [
    ["Level", cap(look.difficulty)],
    ["Video", tutorialShown && tutorial.video_seconds ? videoLength(tutorial.video_seconds) : null],
    ["Steps", tutorialShown && chapters.length ? String(chapters.length) : null],
    ["Live", live ? lengthShort(live.live_minutes) : null],
    ["Products", String(stats.products)],
  ].filter((f): f is [string, string] => !!f[1]);
  // Where the look stands when learners can't buy it or book it: one red bubble and a sentence under the title, as on the
  // artist's own Looks pages (the user, 2026-12-17: "a single bubble for an unpublished tutorial or unavailable live
  // session ... rather than the separate heading"). The artist sees what learners see, with what to do about it.
  const KEEP = "You bought it, so it’s still yours to rewatch.";
  const ONLY = "Only you, our team and learners who bought it can see it.";
  let status: { label: string; text: ReactNode } | null = null;
  if (look.status !== "published") {
    if (owned && !isOwner)
      // A buyer needs to know only that it's theirs to keep. After a whole account is deleted the artist's name is
      // "Former artist", so it isn't put in a sentence.
      status = look.removed_at
        ? { label: "No longer on sale", text: KEEP }
        : look.held_at || (look.hidden_at && !look.left_at)
          ? { label: "Off sale for now", text: KEEP }
          : look.left_at
            ? { label: "No longer on sale", text: `This artist no longer teaches on Blurbule. ${KEEP}` }
            : look.unpaid_at
              ? { label: "Off sale for now", text: KEEP }
              : { label: "No longer on sale", text: `${first} has stopped selling this look. ${KEEP}` };
    // Taken down by our team after a report (lib/moderation.ts), off sale until it's fixed (lib/look-hold.ts), or hidden
    // by our team (lib/admin-moderate.ts hideListing). Buyers keep it.
    else if (look.removed_at)
      status = { label: "Taken down", text: isOwner ? `By our team. ${ONLY}` : `By our team${look.removed_note ? `: ${look.removed_note}` : "."}` };
    else if (look.held_at) status = { label: "Off sale until fixed", text: isOwner ? ONLY : look.review_note };
    else if (look.hidden_at && !look.left_at) status = { label: "Hidden by our team", text: isOwner ? ONLY : look.hidden_note };
    else if (look.deleted_at) status = { label: "Deleted by its artist", text: "Only learners who bought it can see this look." };
    else if (look.unpaid_at && isOwner)
      // Hidden while a renewal of their look spots is owed (lib/look-spots.ts).
      status = {
        label: "Hidden until paid",
        text: (
          <>
            Your look spots aren’t paid for yet. {ONLY}{" "}
            <Link href="/studio/looks#spots" className="link font-semibold">
              Pay for them on your Looks page
            </Link>
          </>
        ),
      };
    else if (isOwner)
      status = {
        label: "Not published",
        text: stats.buyers > 0 ? "Only you, our team and learners who bought it can see this look until you publish it." : "Only you can see this look until you publish it.",
      };
    else status = { label: "Not published", text: "Only the artist and learners who bought it can see this look." };
  } else if (wait && (isOwner || staff || owned)) {
    // Published, but its artist's tax information or card isn't in, so learners can't find or buy it yet (queries.VISIBLE).
    status = isOwner
      ? {
          label: wait.card ? "Waiting for your card" : "Not on sale yet",
          text: (
            <>
              Learners can’t find or buy this look until you {waitYou(wait)}.{" "}
              <Link href={waitHref(wait)} className="link font-semibold">
                {waitCta(wait)}
              </Link>
            </>
          ),
        }
      : owned
        ? { label: "Off sale for now", text: KEEP }
        : { label: "Off sale", text: `Learners can’t find or buy this look until its artist ${waitThey(wait)}.` };
  } else if (!tutorialShown && !live && !hidden) {
    // Taught live only, and no session of it can be booked now (bookings.liveLook).
    status = isOwner
      ? {
          label: "No live sessions",
          text: (
            <>
              Learners can’t book this look right now.{" "}
              <Link href="/studio/live" className="link font-semibold">
                Check your live sessions
              </Link>
            </>
          ),
        }
      : { label: "No live sessions", text: `${first} isn’t taking bookings right now.` };
  }

  // Tries (lib/tries.ts; the user, 2026-12-30): members only, on a look anyone may open. Not in the iPhone app's pages,
  // which would need their own report, block and filter first. All of them with ?tries=all, or when a notice links to one.
  const triesOn = !!viewer && !openedInApp && look.status === "published" && !look.deleted_at && !hidden && !unlisted;
  // The Tries and whether they may post one are read side by side. At most TRIES_PER_LOOK of theirs on one look: then a
  // line in place of Post a Try.
  const [tryList, [mayPostTries, triesFull]] = await Promise.all([
    triesOn ? lookTries(look, viewer!, sp.tries === "all" || typeof sp.try === "string" ? undefined : TRIES_SHOWN) : null,
    triesOn
      ? canPostTry(viewer, look).then(async (may) => [may, may && (await myTryCount(viewer!.id, look.id)) >= TRIES_PER_LOOK] as const)
      : ([false, false] as const),
  ]);
  const postsTries = mayPostTries && !triesFull;

  // What unlocking gets you, in one sentence: "The full 32-minute video with a timestamp for every step, captions…"
  const inside = [
    `The full ${tutorial.video_seconds ? `${videoLengthWords(tutorial.video_seconds)} ` : ""}video${chapters.length ? " with a timestamp for every step" : ""}`,
    tutorial.transcript ? ", captions" : "",
    ", and every product with its shade and where to buy it.",
  ].join("");

  return (
    <div className="container-page pt-6 md:pt-10">
      {/* On a phone the header slides away while the page scrolls down, and back on the way up (the user, 2026-12-19); the
          Artist studio's bar stays, as on its other pages. */}
      {!inStudio && !openedInPortal(sp) && <HideHeaderOnScroll />}
      {/* A buyer of a hidden artist's look can't open the artist's page: back to their library instead. */}
      {inStudio ? (
        <BackLink href={`/studio/looks/${look.id}`}>{PUBLISH_WORDS.viewBack}</BackLink>
      ) : hidden && !isOwner && !staff ? (
        <BackLink href="/library">Library</BackLink>
      ) : (
        <BackLink href={`/experts/${look.expert_id}`}>{expert.name}</BackLink>
      )}
      {sp.purchased && owned && (
        <p className="notice notice-success mb-6 flex items-start gap-2.5" role="status">
          <CheckCircle className="mt-px size-5" />
          Payment complete, and it’s all yours. The full tutorial is below and saved in your library.
        </p>
      )}
      {(changedSinceBought || tutorial.older) && bought ? (
        <p className="notice notice-info mb-6">
          {tutorial.older
            ? `${look.left_at ? "A new video was put up for this look" : `${first} has put up a new video for this look`} since you bought it. You keep the one you bought, below, and your`
            : `${look.left_at ? "This look has changed" : `${first} has changed this look`} since you bought it. Your`}{" "}
          <Link href={`/payments/${bought.id}`} className="link font-semibold">
            receipt
          </Link>{" "}
          keeps {tutorial.older ? "the look" : "it"} as it was then.
        </p>
      ) : null}

      {/* On phones: title, photos, then the details. Side by side from 1024px, with the photos held in view. */}
      <div className="grid gap-7 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:gap-x-16 lg:gap-y-7">
        <header className="lg:col-start-2 lg:row-start-1">
          {/* Full or partial, first of all (the user, 2026-12-20): above the name, and again under each way to buy it. */}
          {/* The Share button sits across from the chip, away from the ways to buy (the user, 2026-12-31): only on a look
              anyone may open, and not in the iPhone app's pages. */}
          <div className="mb-3 flex items-center justify-between gap-3">
            <LookKindChip kind={look.kind} />
            {shareable && <ShareButton path={`/looks/${look.id}`} title={look.title} text={`${look.title} by ${first} on Blurbule`} />}
          </div>
          <h1 className="display display-2 text-ink">{look.title}</h1>
          <p className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-base text-ink-2">
            <span>
              by{" "}
              {hidden && !isOwner && !staff ? (
                expert.name
              ) : (
                <Link href={`/experts/${look.expert_id}`} className="link">
                  {expert.name}
                </Link>
              )}
            </span>
            {/* The badge is the video's, earned by a learner's checklist (lib/badge.ts): only on a tutorial on sale. */}
            {badge && look.status === "published" ? <VerifiedBadge /> : null}
          </p>
          {status && (
            <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-small text-ink-2">
              <span className="chip bg-danger-soft text-danger">{status.label}</span>
              {status.text && <span>{status.text}</span>}
            </p>
          )}
        </header>

        {/* Before buying, "What's inside" sits right under the photos from 1024px (the user, 2026-12-31: "'whats inside'
            should be under this photo directly"), the photos then not held in view, or they'd slide over it. On phones the
            column's parts join the page's own order, and it comes last, after the details and the ways to buy. */}
        <div className={peek ? "contents lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:block" : "lg:col-start-1 lg:row-span-2 lg:row-start-1"}>
          <figure className={peek ? "" : "lg:sticky lg:top-24"}>
            <AngleViewer
              name={first}
              // This look's own two photos, straight on: the artist bare-faced, then wearing it. (Their face profile
              // photo is private, for matching only.)
              pairs={[{ angle: "Front", before: mediaUrl(look.photo_before), after: mediaUrl(look.photo_front) }]}
            />
            {face && (
              <figcaption className="caption mt-4 px-1">
                {shadesName(toShades(face.skin_depth, face.skin_depth_2))} skin
                {knownUndertone(face.undertone) ? `, ${face.undertone} undertone` : ""}
                {face.skin_type ? `, ${face.skin_type} skin type` : ""}
                {lids ? `, ${lidPhrase(lids)}` : ""}.
              </figcaption>
            )}
          </figure>
          {peek && (
            <div className="order-last lg:order-none">
              <Preview chapters={chapters} products={products} unlockHref={canBuy ? "#buy-h" : null} />
            </div>
          )}
        </div>

        <div className="flex flex-col gap-6 lg:col-start-2 lg:row-start-2">
          <dl className="flex flex-wrap gap-x-10 gap-y-4 border-y border-line py-4">
            {facts.map(([k, v]) => (
              <div key={k}>
                <dt className="text-label text-ink-2">{k}</dt>
                <dd className="text-body font-semibold whitespace-nowrap text-ink">{v}</dd>
              </div>
            ))}
          </dl>

          {match ? (
            <p className="flex gap-3 rounded-[12px] bg-blush-100 px-4 py-3.5 text-small text-ink">
              <CheckCircle className="mt-0.5 size-5 text-rose-700" />
              <span>
                <strong className="font-semibold">{aPercent(match.score)} Blurbule match with your features.</strong>{" "}
                {match.reasons.length > 0 && <span className="text-ink-2">{listReasons(match.reasons.map((r) => r.label))}.</span>}
              </span>
            </p>
          ) : !viewer ? (
            <p className="text-small text-ink-2">
              <Link href="/start" className="link">
                See how well you match {first}
              </Link>
              . It’s free.
            </p>
          ) : null}

          {learnerFace && (
            <SkinNote artist={first} artistType={face?.skin_type ?? null} yourType={learnerFace.skin_type} />
          )}

          {!tutorialShown ? (
            isOwner || staff ? (
              <div className="card card-tint flex items-start gap-3 p-5">
                <CheckCircle className="mt-0.5 size-6 text-sage" />
                <div>
                  <p className="font-semibold text-ink">{isOwner ? "This is your look." : "You’re viewing this as an admin."}</p>
                  <p className="mt-1 text-small text-ink-2">
                    {isOwner ? "Taught live only. Learners get the products below once their session is completed." : "Taught live only. Learners get its products once their session is completed."}
                  </p>
                </div>
              </div>
            ) : null
          ) : paused ? (
            <div className="notice notice-warn" role="note">
              <p className="font-semibold">This tutorial is paused</p>
              <p className="mt-1">
                Your bank took back what you paid for it, so it’s paused until you pay what you owe. Once it’s paid, it’s yours again.
              </p>
              <Link href="/payments" className="btn btn-primary btn-sm mt-3">
                Pay what you owe
              </Link>
            </div>
          ) : unlocked ? (
            <div className="card card-tint flex items-start gap-3 p-5">
              <CheckCircle className="mt-0.5 size-6 text-sage" />
              <div>
                <p className="font-semibold text-ink">
                  {isOwner
                    ? "This is your look."
                    : viewer?.role === "admin"
                      ? "You’re viewing this as an admin."
                      : "This tutorial is yours."}
                </p>
                <p className="mt-1 text-small text-ink-2">
                  {isOwner
                    ? "Learners see the full tutorial below once they unlock it."
                    : viewer?.role === "admin"
                      ? "The full tutorial is below."
                      : "Rewatch it whenever you like. It’s saved in your library."}
                </p>
                <a href="#tutorial" className="btn btn-primary btn-sm mt-4">
                  {isOwner || viewer?.role === "admin" ? "Go to the tutorial" : "Start the tutorial"}
                </a>
              </div>
            </div>
          ) : (
            <section className="card p-5 md:p-6" aria-labelledby="buy-h">
              <h2 id="buy-h" className="display display-4 text-ink">
                Steal {first}’s tricks
              </h2>
              <p className="mt-2.5">
                <LookKindChip kind={look.kind} />
              </p>
              <p className="mt-2.5 text-small text-ink-2">{inside}</p>
              {/* The price the learner sees, the same as the app's: the card processing fee and any taxes
                  are added at checkout, each its own line (lib/money.ts, lib/sales-tax.ts). */}
              <div className="mt-5 border-t border-line pt-5">
                <p className="display text-[44px] leading-none text-ink tabular-nums">{formatUsd(fees.shownCents)}</p>
                <p className="mt-2 text-small text-ink-2">{PRICE_NOTE}</p>
              </div>
              {needsEmail ? (
                <div className="mt-5 flex flex-col items-start gap-4">
                  <p className="notice notice-info w-full">
                    Confirm your email to unlock this tutorial. Open the link we sent to <InlineEmail email={viewer!.email} after="." />
                  </p>
                  <ResendLinkForm />
                </div>
              ) : suspended ? (
                <p className="notice notice-info mt-5">{suspended}</p>
              ) : canBuy && inApp ? (
                <p className="notice notice-info mt-5">{IN_APP_BUY}</p>
              ) : canBuy ? (
                <form action={buyLook.bind(null, look.id)} className="mt-5">
                  {viewer && (
                    // Unlocking starts the tutorial straight away, which ends the right to cancel. The law in some
                    // places asks for that to be agreed to, so it's a box to tick rather than small print.
                    <label className="mb-4 flex cursor-pointer items-start gap-3">
                      <input type="checkbox" name="startNow" value="yes" required className="mt-0.5 size-5 shrink-0 accent-[var(--berry)]" aria-describedby={sp.agree ? "start-now-err" : undefined} />
                      <span className="text-small text-ink-2">I want to watch it straight away, and I understand I can’t cancel for a refund once it’s unlocked.</span>
                    </label>
                  )}
                  {sp.agree && viewer && (
                    <p id="start-now-err" className="mb-4 text-label font-semibold text-danger" role="alert">
                      Tick the box to unlock the tutorial.
                    </p>
                  )}
                  <button id="buy-cta" className="btn btn-primary btn-lg w-full">
                    {viewer ? `Unlock for ${formatUsd(fees.shownCents)}` : "Log in to unlock"}
                  </button>
                  <p className="mt-3 text-center text-label text-ink-2">
                    {viewer
                      ? "One payment, no subscription, no ads. It stays in your library to rewatch."
                      : "New here? You can create a free account on the next screen."}
                  </p>
                </form>
              ) : (
                // One account can learn and teach (the user, 2026-12-10): someone who only teaches starts learning with it.
                <p className="notice notice-info mt-5">
                  {viewer?.role === "admin" ? (
                    "Team accounts can’t buy tutorials."
                  ) : (
                    <>
                      To unlock it,{" "}
                      <Link href={`/learn?next=${encodeURIComponent(`/looks/${look.id}`)}`} className="link font-semibold">
                        start learning with this account
                      </Link>
                      .
                    </>
                  )}
                </p>
              )}
              {stats.buyers > 0 && (
                <p className="mt-4 border-t border-line pt-4 text-center text-label text-ink-2">
                  {stats.buyers} {stats.buyers === 1 ? "person has" : "people have"} unlocked this look
                </p>
              )}
            </section>
          )}

          {/* Below the tutorial, when it's taught both ways (the user's choice, 2026-12-12: two cards, tutorial first). */}
          {live && !isOwner && (
            <section className="card p-5 md:p-6" aria-labelledby="live-h">
              <h2 id="live-h" className="display display-4 text-ink">
                Learn it live with {first}
              </h2>
              <p className="mt-2.5">
                <LookKindChip kind={look.kind} />
              </p>
              <p className="mt-2.5 text-small text-ink-2">
                {lengthWords(live.live_minutes)}, one to one: just you and {first} on a video call. Watch this look done on {first}’s face
                and ask questions as it happens.
              </p>
              <TickList items={LIVE_GIVES} className="mt-4 gap-4 rounded-[16px] bg-paper-2 p-4" />
              <div className="mt-5 border-t border-line pt-5">
                <p className="display text-[44px] leading-none text-ink tabular-nums">{formatUsd(splitFees(live.live_price_cents).shownCents)}</p>
                <p className="mt-2 text-small text-ink-2">Live session, {lengthWords(live.live_minutes)}</p>
                <p className="mt-1 text-small text-ink-2">{PRICE_NOTE}</p>
              </div>
              {suspended && viewer ? (
                <p className="notice notice-info mt-5">{suspended}</p>
              ) : canBook ? (
                <Link id="live-cta" href={`/experts/${look.expert_id}/book?look=${look.id}`} className={`btn btn-lg mt-5 w-full ${tutorialOn && canBuy ? "btn-secondary" : "btn-primary"}`}>
                  {viewer ? "Choose a time" : "Log in to book"}
                </Link>
              ) : (
                <p className="notice notice-info mt-5">
                  {viewer?.role === "admin" ? (
                    "Team accounts can’t book sessions."
                  ) : (
                    <>
                      To book it,{" "}
                      <Link href={`/learn?next=${encodeURIComponent(`/looks/${look.id}`)}`} className="link font-semibold">
                        start learning with this account
                      </Link>
                      .
                    </>
                  )}
                </p>
              )}
            </section>
          )}
        </div>
      </div>

      {!tutorialShown ? (
        // Taught live only: its products are given once a session is over (the owner's notes, 2026-12-16), so here only
        // the artist and learners whose session of it is over see them; not our team's accounts either, which can book
        // too and check products in the admin pages (the user, 2026-12-31: "for live sessions, shopping list again
        // shouldnt show until after the live session is done").
        isOwner ? (
          <LiveProducts products={products} />
        ) : sessionProducts ? (
          <LiveProducts products={sessionProducts} note={`From your live session with ${first}, as you booked it.`} />
        ) : null
      ) : unlocked ? (
        <Tutorial
          lookId={look.id}
          video={tutorialVideo}
          poster={mediaUrl(look.photo_front)}
          duration={tutorial.video_seconds}
          chapters={chapters}
          lines={transcript}
          products={products}
          check={due ? { by: formatWhen(due.until, viewer!.timezone) } : null}
          track={owned && !isOwner}
          owner={isOwner}
        />
      ) : (
        <>
          {/* "What's inside" is under the photos, above. Not bought as a tutorial, but learnt live: the products from their session. */}
          {sessionProducts && <LiveProducts products={sessionProducts} note={`From your live session with ${first}, as you booked it.`} />}
        </>
      )}

      {tutorialShown && bought && <LearnerCheckSection payment={bought} userId={viewer!.id} timezone={viewer!.timezone} where="tutorial" />}

      {tryList && (
        <TriesSection
          look={{ id: look.id, title: look.title, artist: first }}
          tries={tryList.tries}
          total={tryList.total}
          all={sp.tries === "all" || typeof sp.try === "string"}
          canPost={postsTries}
          full={triesFull}
          isArtist={isOwner}
          staff={staff}
          viewerId={viewer!.id}
          unlockHref={tutorialShown && !paused && !unlocked ? "#buy-h" : canBook ? `/experts/${look.expert_id}/book?look=${look.id}` : null}
        />
      )}

      {!isOwner && !staff && !look.removed_at && (look.status === "published" || owned) && (
        <p className="mt-16 border-t border-line pt-6 text-small text-ink-2 md:mt-20">
          Something wrong with this look?{" "}
          <Link href={`/report?look=${look.id}`} className="link font-semibold">
            Report it
          </Link>
        </p>
      )}

      {!tutorialShown && canBook && (
        <StickyAction watch="live-cta">
          <p className="text-[20px] leading-tight font-semibold text-ink tabular-nums">{formatUsd(splitFees(live!.live_price_cents).shownCents)}</p>
          <Link href={`/experts/${look.expert_id}/book?look=${look.id}`} className="btn btn-primary">
            {viewer ? "Choose a time" : "Log in to book"}
          </Link>
        </StickyAction>
      )}

      {canBuy && !needsEmail && !inApp && (
        <StickyAction watch="buy-cta">
          <p className="text-[20px] leading-tight font-semibold text-ink tabular-nums">{formatUsd(fees.shownCents)}</p>
          {viewer ? (
            // Slides to the buy card, where the box about starting straight away is ticked before paying.
            <a href="#buy-h" className="btn btn-primary">
              Unlock tutorial
            </a>
          ) : (
            <form action={buyLook.bind(null, look.id)}>
              <button className="btn btn-primary">Log in to unlock</button>
            </form>
          )}
        </StickyAction>
      )}
    </div>
  );
}

/**
 * How this look's products may behave on the learner's skin: the same type as the artist's, or else a tip for theirs,
 * offered as a suggestion, not a rule. Tips follow the AAD's skin types (lib/skin-types.ts).
 */
function SkinNote({ artist, artistType, yourType }: { artist: string; artistType: SkinType | null; yourType: SkinType | null }) {
  if (!yourType) {
    if (!artistType) return null;
    return (
      <div className="flex gap-3 rounded-[12px] border border-line px-4 py-3.5 text-small text-ink-2">
        <Drop className="mt-0.5 size-5 shrink-0 text-rose-700" />
        <p>
          {artist} has {artistType} skin.{" "}
          <Link href="/profile#details-h" className="link font-semibold">
            Add your skin type
          </Link>{" "}
          and we’ll share a tip for yours.
        </p>
      </div>
    );
  }
  const same = artistType === yourType;
  const tip = skinTypeInfo(yourType).tip;
  return (
    <section aria-labelledby="skin-note-h" className="flex gap-3 rounded-[12px] border border-line px-4 py-3.5 text-small">
      <Drop className="mt-0.5 size-5 shrink-0 text-rose-700" />
      <div className="flex flex-col gap-2">
        <h2 id="skin-note-h" className="font-semibold text-ink">
          {same ? `Made on ${yourType} skin, like yours` : `A tip for your ${yourType} skin`}
        </h2>
        <p className="text-ink-2">
          {same
            ? `The products in this look should behave on you much as they do on ${artist}.`
            : artistType
              ? `${artist} has ${artistType} skin, so this look may wear a little differently on you. ${tip}`
              : tip}
        </p>
      </div>
    </section>
  );
}

/**
 * Before buying: the shape of the tutorial (its chapters, and a sneak peek at its shopping list), with the video and
 * products held back (the user, 2026-12-31: the products "should only be for people that unlocked the look"). The shades
 * beside it ("The shades … wears") were removed the same day ("remove this").
 */
function Preview({ chapters, products, unlockHref }: { chapters: LookChapter[]; products: LookProduct[]; unlockHref: string | null }) {
  if (!chapters.length && !products.length) return null;
  return (
    <section className="mt-6 max-w-[40rem] lg:mt-12" aria-labelledby="inside-h">
      <div>
        <h2 id="inside-h" className="display display-3 text-ink">
          What’s inside
        </h2>
        {chapters.length > 0 && (
          <ol role="list" className="mt-6 border-t border-line" aria-label="Steps in this video">
            {chapters.map((c) => (
              <li key={c.id} className="flex items-baseline gap-4 border-b border-line py-4">
                <span className="w-14 shrink-0 text-small font-semibold text-rose-700 tabular-nums">{videoTime(c.start_sec)}</span>
                <span className="min-w-0 flex-1 text-body font-semibold leading-snug text-ink">{c.title}</span>
              </li>
            ))}
          </ol>
        )}
        {products.length > 0 && <ShoppingPeek products={products} unlockHref={unlockHref} />}
        <p className="mt-4 flex items-center gap-2 text-small text-ink-2">
          <Lock className="size-4 text-rose-700" />
          The video and every product unlock with the tutorial.
        </p>
      </div>
    </section>
  );
}

/**
 * Before buying, a sneak peek at the shopping list (the user, 2026-12-31: "give a sneak peek to what the artist used but
 * blur out the rest so its obvious you have to pay to access the full list"): the first product in full, the rest as
 * blurred rows. The blurred rows are plain bars, not the products' words, so nothing held back reaches the browser
 * (products are for buyers: the user, 2026-12-31), and the count is the real one. With fewer than three products, one
 * shown would be most of the list, so then every row is blurred.
 */
function ShoppingPeek({ products, unlockHref }: { products: LookProduct[]; unlockHref: string | null }) {
  const shown = products.length >= 3 ? products[0] : null;
  const held = shown ? products.slice(1) : products;
  const rows = held.slice(0, 3);
  return (
    <div className="card mt-8 p-5 md:p-6">
      <h3 className="text-title font-semibold text-ink">Shopping list ({products.length})</h3>
      {shown && (
        <div className="flex items-center gap-4 border-b border-line py-3.5">
          <Swatch hex={shown.shade_hex} glossy={shown.category === "Lipstick"} className="h-7 w-14" />
          <div className="min-w-0 flex-1">
            <p className="text-tag text-ink-3">{shown.category}</p>
            <p className="text-small leading-snug text-ink">
              <span className="font-semibold">{shown.brand}</span> {shown.name}
            </p>
            {shown.shade && <p className="text-label text-ink-2">{shown.shade}</p>}
          </div>
        </div>
      )}
      <div className="relative">
        <ul role="list" aria-hidden="true" inert className="peek-rows divide-y divide-line">
          {rows.map((p, i) => (
            <li key={p.id} className="flex items-center gap-4 py-3.5">
              <Swatch hex={p.shade_hex} glossy={p.category === "Lipstick"} className="h-7 w-14" />
              <div className="flex-1 space-y-2">
                <span className="block h-2.5 w-16 rounded-full bg-ink/20" />
                <span className={`block h-3 rounded-full bg-ink/35 ${["w-48", "w-40", "w-52"][i]}`} />
              </div>
            </li>
          ))}
        </ul>
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center">
          <p className="flex items-center gap-2 text-small font-semibold text-ink">
            <Lock className="size-4 text-rose-700" />
            {held.length} more {held.length === 1 ? "product" : "products"}{shown ? "" : " inside"}
          </p>
          {unlockHref && (
            <a href={unlockHref} className="btn btn-primary btn-sm">
              Unlock
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * A look's products as taught live: for its artist and our team, the list learners get once their session is over; for
 * a learner whose session is over, theirs (`note` says so).
 */
function LiveProducts({ products, note }: { products: LookProduct[]; note?: string }) {
  // With no video beside it, a longer list takes the width in two columns (design review, 2026-12-19: half the page
  // stood empty beside it); a short one keeps the tutorial list's width.
  const wide = products.length >= 4;
  return (
    <section className={`mt-16 md:mt-24 ${wide ? "" : "max-w-[40rem]"}`} aria-labelledby="products-h">
      <div className="card p-5 md:p-6">
        <h2 id="products-h" className="display display-4 text-ink">
          Shopping list ({products.length})
        </h2>
        {note && <p className="mt-1 text-small text-ink-2">{note}</p>}
        <ul role="list" className={`mt-2 divide-y divide-line ${wide ? "md:columns-2 md:gap-x-12 [&>li]:break-inside-avoid" : ""}`}>
          {products.map((p) => (
            <ProductRow key={p.id} p={p} />
          ))}
        </ul>
      </div>
    </section>
  );
}

function Tutorial({
  lookId,
  video,
  poster,
  duration,
  chapters,
  lines,
  products,
  check,
  track,
  owner,
}: {
  /** A buyer watching: how far they got is kept for their purchase's record (api/looks/[id]/watched). */
  track: boolean;
  /** The artist looking at their own tutorial: no "tell us it won't play" link for them. */
  owner: boolean;
  /** The buyer's checklist for it, while they can tick it: by when (lib/learner-checks.ts). It follows the tutorial. */
  check: { by: string } | null;
  lookId: string;
  video: VideoSource | null;
  poster: string | null;
  duration: number | null;
  chapters: LookChapter[];
  lines: { start: number; end: number; text: string }[] | null;
  products: LookProduct[];
}) {
  // Under each chapter, the products used in it, by name: the buying is done from the list beside.
  const used = (id: string) =>
    products.filter((p) => p.chapter_id === id).map((p) => `${p.brand} ${p.name}${p.shade ? ` in ${p.shade}` : ""}`);

  return (
    <div id="tutorial" className="mt-16 grid scroll-mt-24 gap-12 md:mt-24 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] lg:gap-16">
      <TutorialPlayer
        videoUrl={video?.url ?? null}
        hls={!!video?.hls}
        watchedUrl={track ? `/api/looks/${lookId}/watched` : null}
        poster={poster}
        captionsUrl={lines ? `/api/looks/${lookId}/captions` : null}
        duration={duration}
        chapters={chapters.map((c) => ({ id: c.id, start: c.start_sec, title: c.title, products: used(c.id) }))}
      />
      <aside className="self-start lg:sticky lg:top-24" aria-labelledby="products-h">
        <div className="card p-5 md:p-6">
          <h2 id="products-h" className="display display-4 text-ink">
            Shopping list ({products.length})
          </h2>
          <ul role="list" className="mt-2 divide-y divide-line">
            {products.map((p) => (
              <ProductRow key={p.id} p={p} />
            ))}
          </ul>
          <p className="mt-4 border-t border-line pt-4 text-tag leading-relaxed text-ink-3">
            Links marked “Link verified” have been checked to make sure they go to the product named.
          </p>
        </div>
        {check ? (
          // Beside the video on a computer, pointing down to the checklist; on a phone the checklist comes straight after.
          <div className="card mt-4 hidden p-5 lg:block">
            <p className="text-small text-ink">
              <span className="font-semibold">Check your tutorial.</span> Once you’ve watched it, tick its checklist below by {check.by}, so
              we know it had everything.
            </p>
            <a href="#check" className="btn btn-secondary btn-sm mt-3">
              Go to the checklist
            </a>
          </div>
        ) : owner ? null : (
          <p className="mt-4 px-1 text-small text-ink-2">
            Video won’t play, or something’s missing?{" "}
            <Link href={`/contact?topic=tutorial&from=/looks/${lookId}`} className="link font-semibold">
              Tell us
            </Link>
          </p>
        )}
      </aside>
    </div>
  );
}

