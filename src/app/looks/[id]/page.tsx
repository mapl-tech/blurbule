import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { canSeeLookPage } from "@/lib/face-gate";
import { FaceGate } from "@/components/FaceGate";
import { one, run, nowIso, parseJson } from "@/lib/db";
import {
  getLook,
  getChapters,
  getProducts,
  getFaceProfile,
  hasPurchased,
  lookStats,
  lookTranscript,
  toMatchProfile,
  type LookChapter,
  type LookProduct,
} from "@/lib/queries";
import { knownUndertone, lidPhrase, matchScore, shadesName, toShades, type PartialFeatureSet } from "@/lib/face";
import { mediaUrl } from "@/lib/media";
import { videoSource, type VideoSource } from "@/lib/files";
import { aPercent, cap } from "@/lib/text";
import { formatUsd, splitFees } from "@/lib/money";
import { chargesGstHst } from "@/lib/sales-tax";
import { buyLook } from "@/app/actions/commerce";
import { staleProductIds, verifyStoredProduct } from "@/lib/affiliate";
import { AngleViewer } from "@/components/AngleViewer";
import { TutorialPlayer } from "@/components/TutorialPlayer";
import { videoLength, videoLengthWords, videoTime } from "@/lib/video";
import { StickyAction } from "@/components/StickyAction";
import { ResendLinkForm } from "@/components/AccountForms";
import { CheckCircle, Drop, Lock } from "@/components/icons";
import { skinTypeInfo, type SkinType } from "@/lib/skin-types";
import { BackLink, PageSkeleton, Swatch, VerifiedBadge, formatWhen } from "@/components/ui";
import { checkDue } from "@/lib/learner-checks";
import { getPayment } from "@/lib/payments";
import { LearnerCheckSection } from "@/components/LearnerCheckSection";
import { suspendedNote } from "@/lib/admin-moderate";
import { liveLook } from "@/lib/bookings";
import { hasBadge } from "@/lib/badge";
import { ProductRow } from "@/components/ProductList";
import { isFullLook, lookKindLabel } from "@/lib/look-kinds";
import { lengthShort, lengthWords } from "@/lib/booking-rules";
import { changedSince, getSnapshot } from "@/lib/snapshots";

/**
 * The tab says which look this is. Drafts are private, so their names never reach the title. Search engines and link
 * previews never have a face photo, so they get what the gate shows (lib/face-gate.ts): the title, and nothing about
 * the look. The page is kept out of search results and the sitemap.
 */
export async function generateMetadata({ params }: PageProps<"/looks/[id]">) {
  const { id } = await params;
  const look = await one<{ title: string; status: string; hidden_at: string | null }>(
    "SELECT l.title, l.status, e.hidden_at FROM looks l LEFT JOIN expert_profiles e ON e.user_id = l.expert_id WHERE l.id = ?",
    id,
  );
  return { title: look?.status === "published" && !look.hidden_at ? look.title : "Look", robots: { index: false } };
}

/** "Same skin tone (Deep), warm undertone and hooded eyes": match reasons as one readable phrase. */
function listReasons(labels: string[]) {
  const parts = labels.map((l, i) => (i === 0 ? l : l.charAt(0).toLowerCase() + l.slice(1)));
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "");
}

async function LookDetail({
  params,
  searchParams,
}: {
  params: PageProps<"/looks/[id]">["params"];
  searchParams: PageProps<"/looks/[id]">["searchParams"];
}) {
  const { id } = await params;
  const sp = await searchParams;
  const viewer = await getCurrentUser();
  // Suspended by our team (lib/admin-moderate.ts): they can watch what they bought, not buy more.
  const suspended = viewer ? await suspendedNote(viewer.id) : null;
  const look = await getLook(id);
  const isOwner = !!viewer && look?.expert_id === viewer.id;
  // A look the artist stopped selling stays open to everyone who bought it: they keep what they paid for.
  const owned = !!look && await hasPurchased(viewer?.id, look.id);
  // So does every look of an artist who's hidden after missing a session (bookings.hideArtist): not on show or for sale.
  const hidden = !!look && !!await one("SELECT 1 FROM expert_profiles WHERE user_id = ? AND hidden_at IS NOT NULL", look.expert_id);
  const staff = viewer?.role === "admin";
  if (!look || ((look.status !== "published" || hidden) && !isOwner && !owned && !staff)) notFound();
  // Photo-first (lib/face-gate.ts): without a face photo, only the look's title and the way to add one. Its artist, our
  // team, and learners who bought it or booked it live get straight in.
  if (!(await canSeeLookPage(viewer, look))) return <FaceGate kind="look" heading={look.title} path={`/looks/${look.id}`} signedIn={!!viewer} />;

  const expert = (await one<{ name: string }>(
    "SELECT u.display_name AS name FROM users u JOIN expert_profiles e ON e.user_id = u.id WHERE u.id = ?",
    look.expert_id,
  ))!;
  const first = expert.name;
  const face = await getFaceProfile(look.expert_id, "artist");
  const lids = face ? parseJson<PartialFeatureSet>(face.features, {}).lidType : undefined;
  const stats = await lookStats(look.id);
  const unlocked = owned || isOwner || viewer?.role === "admin";
  if (owned) await run("UPDATE purchases SET last_viewed_at = ? WHERE user_id = ? AND look_id = ?", nowIso(), viewer!.id, look.id);
  // The tutorial's checklist (lib/learner-checks.ts): REPORT_HOURS after buying it, to say whether it had everything. It
  // follows the tutorial (components/LearnerCheckSection.tsx), and the card beside the video points down to it.
  const boughtWith =
    owned && viewer ? ((await one<{ payment_id: string | null }>("SELECT payment_id FROM purchases WHERE user_id = ? AND look_id = ?", viewer.id, look.id))?.payment_id ?? null) : null;
  const due = boughtWith ? await checkDue(boughtWith, viewer!.id) : null;
  const bought = boughtWith && !isOwner ? await getPayment(boughtWith) : null;
  // Changed by its artist since this learner bought it: their receipt keeps the look as they bought it (lib/snapshots.ts;
  // the user, 2026-12-15, after Etsy).
  const boughtVersion = bought ? await getSnapshot(bought.snapshot_id) : undefined;
  const changedSinceBought = !!boughtVersion && (await changedSince(boughtVersion));

  const learnerFace = viewer?.learns && !isOwner ? await getFaceProfile(viewer.id, "learner") : undefined;
  const match = learnerFace && face ? matchScore(toMatchProfile(learnerFace), toMatchProfile(face)) : null;

  const chapters = await getChapters(look.id);
  const products = await getProducts(look.id);
  const transcript = unlocked ? lookTranscript(look) : null;

  // Store links that couldn't be checked yet are tried again in the background, at most every 6 hours, so they appear
  // here once they're confirmed even if the artist doesn't come back to the studio.
  const stale = look.status === "published" ? await staleProductIds(look.id) : [];
  if (stale.length) after(async () => { for (const pid of stale) await verifyStoredProduct(pid); });
  const fees = splitFees(look.price_cents);
  // Taught as a video tutorial, live, or both (the user, 2026-12-12). A tutorial needs its video to be sold.
  const tutorialOn = !!look.sell_tutorial && !!look.video_file;
  // Shown as a tutorial: on sale as one, or bought. Buyers keep the video and their checklist even if the artist stops
  // selling it as a video tutorial.
  const tutorialShown = !!look.video_file && (tutorialOn || owned);
  const tutorialVideo = tutorialShown && unlocked ? await videoSource(look.video_file) : null;
  // The Verified badge, earned by a learner's checklist (lib/badge.ts).
  const badge = tutorialOn && (await hasBadge(look.id));
  // Bookable live now: on sale live, with its artist taking live sessions (bookings.liveLook).
  const live = look.status === "published" && !hidden ? await liveLook(look.id) : undefined;
  const canBook = !!live && !isOwner && (!viewer || viewer.learns);
  // Learners and visitors buy; an artist who doesn't learn can't (their own looks are already open to them).
  const canBuy = tutorialOn && !unlocked && !hidden && (!viewer || viewer.learns);
  // A learner pays once their email is confirmed; until then the card says so and offers the link again.
  const needsEmail = canBuy && !!viewer && !viewer.email_verified_at;

  const facts = [
    ["Covers", isFullLook(look.kind) ? null : lookKindLabel(look.kind)],
    ["Level", cap(look.difficulty)],
    ["Video", tutorialShown && look.video_seconds ? videoLength(look.video_seconds) : null],
    ["Steps", tutorialShown && stats.chapters ? String(stats.chapters) : null],
    ["Live", live ? lengthShort(live.live_minutes) : null],
    ["Products", String(stats.products)],
  ].filter((f): f is [string, string] => !!f[1]);
  // What unlocking gets you, in one sentence: "The full 32-minute video with a timestamp for every step, captions…"
  const inside = [
    `The full ${look.video_seconds ? `${videoLengthWords(look.video_seconds)} ` : ""}video${stats.chapters ? " with a timestamp for every step" : ""}`,
    lookTranscript(look) ? ", captions" : "",
    ", and every product with its shade and where to buy it.",
  ].join("");

  return (
    <div className="container-page pt-6 md:pt-10">
      {/* A buyer of a hidden artist's look can't open the artist's page: back to their library instead. */}
      {hidden && !isOwner && !staff ? <BackLink href="/library">Library</BackLink> : <BackLink href={`/experts/${look.expert_id}`}>{expert.name}</BackLink>}
      {sp.purchased && owned && (
        <p className="notice notice-success mb-6 flex items-start gap-2.5" role="status">
          <CheckCircle className="mt-px size-5" />
          Payment complete, and it&apos;s all yours. The full tutorial is below and saved in your library.
        </p>
      )}
      {look.status !== "published" &&
        (look.removed_at ? (
          // Taken down by our team after a report (lib/moderation.ts). Buyers keep it.
          <p className={`notice mb-6 ${owned && !isOwner ? "notice-info" : "notice-warn"}`}>
            {isOwner
              ? "Our team took this look down. Only you, our team and learners who bought it can see it."
              : owned
                ? "This look is no longer for sale. You bought it, so it’s still yours to rewatch."
                : `Taken down by our team${look.removed_note ? `: ${look.removed_note}` : "."}`}
          </p>
        ) : look.held_at ? (
          // Off sale until it's fixed (lib/look-hold.ts). Buyers keep it.
          <p className={`notice mb-6 ${owned && !isOwner ? "notice-info" : "notice-warn"}`}>
            {isOwner
              ? "Off sale until it’s fixed. Only you, our team and learners who bought it can see it."
              : owned
                ? "This look is off sale for now. You bought it, so it’s still yours to rewatch."
                : `Off sale until it’s fixed${look.review_note ? `: ${look.review_note}` : "."}`}
          </p>
        ) : look.hidden_at && !look.left_at ? (
          // Hidden by our team (lib/admin-moderate.ts hideListing) until it shows it again. Buyers keep it.
          <p className={`notice mb-6 ${owned && !isOwner ? "notice-info" : "notice-warn"}`}>
            {isOwner
              ? "Our team has hidden this look for now. Only you, our team and learners who bought it can see it."
              : owned
                ? "This look is off sale for now. You bought it, so it’s still yours to rewatch."
                : `Hidden by our team${look.hidden_note ? `: ${look.hidden_note}` : "."}`}
          </p>
        ) : isOwner ? (
          <p className="notice notice-warn mb-6">
            {stats.buyers > 0
              ? "Draft: only you, our team and learners who bought it can see this look until you publish it."
              : "Draft: only you can see this look until you publish it."}
          </p>
        ) : owned ? (
          <p className="notice notice-info mb-6">
            {/* After a whole account is deleted the name is "Former artist", so it isn't put in this sentence. */}
            {look.left_at
              ? "This artist no longer teaches on Blurbule. You bought this look, so it’s still yours to rewatch."
              : `${first} has stopped selling this look. You bought it, so it’s still yours to rewatch.`}
          </p>
        ) : (
          <p className="notice notice-warn mb-6">Not published: only the artist and learners who bought it can see this look.</p>
        ))}

      {changedSinceBought && bought ? (
        <p className="notice notice-info mb-6">
          {look.left_at ? "This look has changed" : `${first} has changed this look`} since you bought it. Your{" "}
          <Link href={`/payments/${bought.id}`} className="link font-semibold">
            receipt
          </Link>{" "}
          keeps it as it was then.
        </p>
      ) : null}

      {/* On phones: title, photos, then the details. Side by side from 1024px, with the photos held in view. */}
      <div className="grid gap-7 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:gap-x-16 lg:gap-y-7">
        <header className="lg:col-start-2 lg:row-start-1">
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
        </header>

        <div className="lg:col-start-1 lg:row-span-2 lg:row-start-1">
          <figure className="lg:sticky lg:top-24">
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
              . It&apos;s free.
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
                  <p className="mt-1 text-small text-ink-2">Taught live only. Learners get the products below once their session is confirmed.</p>
                </div>
              </div>
            ) : null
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
                Steal {first}&apos;s tricks
              </h2>
              <p className="mt-1 text-small text-ink-2">{inside}</p>
              {/* The all-in price: what the learner pays, with only GST/HST added later, for someone in Canada (lib/sales-tax.ts). */}
              <div className="mt-5 border-t border-line pt-5">
                <p className="display text-[44px] leading-none text-ink tabular-nums">{formatUsd(fees.totalCents)}</p>
                {chargesGstHst() && <p className="mt-2 text-small text-ink-2">Plus GST/HST if you live in Canada</p>}
              </div>
              {needsEmail ? (
                <div className="mt-5 flex flex-col items-start gap-4">
                  <p className="notice notice-info w-full">
                    Confirm your email to unlock this tutorial. Open the link we sent to <span className="break-all font-semibold">{viewer!.email}</span>.
                  </p>
                  <ResendLinkForm />
                </div>
              ) : suspended ? (
                <p className="notice notice-info mt-5">{suspended}</p>
              ) : canBuy ? (
                <form action={buyLook.bind(null, look.id)} className="mt-5">
                  {viewer && (
                    // Unlocking starts the tutorial straight away, which ends the right to cancel. The law in some
                    // places asks for that to be agreed to, so it's a box to tick rather than small print.
                    <label className="mb-4 flex cursor-pointer items-start gap-3">
                      <input type="checkbox" name="startNow" value="yes" required className="mt-0.5 size-5 shrink-0 accent-[var(--berry)]" aria-describedby={sp.agree ? "start-now-err" : undefined} />
                      <span className="text-small text-ink-2">I want to watch it straight away, and I understand I can&apos;t cancel for a refund once it&apos;s unlocked.</span>
                    </label>
                  )}
                  {sp.agree && viewer && (
                    <p id="start-now-err" className="mb-4 text-label font-semibold text-danger" role="alert">
                      Tick the box to unlock the tutorial.
                    </p>
                  )}
                  <button id="buy-cta" className="btn btn-primary btn-lg w-full">
                    {viewer ? `Unlock for ${formatUsd(fees.totalCents)}` : "Log in to unlock"}
                  </button>
                  <p className="mt-3 text-center text-label text-ink-2">
                    {viewer
                      ? "One payment, no subscription. It stays in your library to rewatch."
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
              <p className="mt-1 text-small text-ink-2">
                {lengthWords(live.live_minutes)}, one to one on video. Watch this look done on {first}’s own face and ask questions as it
                happens. You get every product once the session is confirmed, and the replay stays in your library.
              </p>
              <div className="mt-5 border-t border-line pt-5">
                <p className="display text-[44px] leading-none text-ink tabular-nums">{formatUsd(splitFees(live.live_price_cents).totalCents)}</p>
                <p className="mt-2 text-small text-ink-2">
                  Live session, {lengthWords(live.live_minutes)}
                  {chargesGstHst() ? ". Plus GST/HST if you live in Canada" : ""}
                </p>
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
          {!tutorialShown && !live && !isOwner && !staff && look.status === "published" && (
            <p className="notice notice-info">{first} isn’t taking live sessions right now.</p>
          )}
        </div>
      </div>

      {!tutorialShown ? (
        // Taught live only: its products are given once a session is confirmed (the user, 2026-12-12), so only the
        // artist and our team see them here.
        unlocked ? <LiveProducts products={products} /> : null
      ) : unlocked ? (
        <Tutorial
          lookId={look.id}
          video={tutorialVideo}
          poster={mediaUrl(look.photo_front)}
          duration={look.video_seconds}
          chapters={chapters}
          lines={transcript}
          products={products}
          check={due ? { by: formatWhen(due.until, viewer!.timezone) } : null}
          track={owned && !isOwner}
          owner={isOwner}
        />
      ) : (
        <Preview first={first} chapters={chapters} products={products} />
      )}

      {tutorialShown && bought && <LearnerCheckSection payment={bought} userId={viewer!.id} timezone={viewer!.timezone} where="tutorial" />}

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
          <p className="text-[20px] leading-tight font-semibold text-ink tabular-nums">{formatUsd(splitFees(live!.live_price_cents).totalCents)}</p>
          <Link href={`/experts/${look.expert_id}/book?look=${look.id}`} className="btn btn-primary">
            {viewer ? "Choose a time" : "Log in to book"}
          </Link>
        </StickyAction>
      )}

      {canBuy && !needsEmail && (
        <StickyAction watch="buy-cta">
          <p className="text-[20px] leading-tight font-semibold text-ink tabular-nums">{formatUsd(fees.totalCents)}</p>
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

/** Before buying: the shape of the tutorial (its chapters and shades), with the video and products held back. */
function Preview({ first, chapters, products }: { first: string; chapters: LookChapter[]; products: LookProduct[] }) {
  const shades = products.filter((p) => p.shade_hex);
  if (!chapters.length && !shades.length) return null;
  return (
    <section className="mt-16 grid gap-10 md:mt-24 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] lg:gap-16" aria-labelledby="inside-h">
      <div>
        <h2 id="inside-h" className="display display-3 text-ink">
          What&apos;s inside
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
        <p className="mt-4 flex items-center gap-2 text-small text-ink-2">
          <Lock className="size-4 text-rose-700" />
          The video and every product unlock with the tutorial.
        </p>
      </div>
      {shades.length > 0 && (
        <div>
          <h3 className="text-title font-semibold text-ink">The shades {first} wears</h3>
          <ul role="list" className="mt-5 grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3">
            {shades.map((p) => (
              <li key={p.id} className="flex flex-col gap-2">
                <Swatch hex={p.shade_hex} glossy={p.category === "Lipstick"} className="h-9 w-full max-w-[120px]" />
                <span className="text-label leading-snug text-ink-2">
                  <span className="block font-semibold text-ink">{p.category}</span>
                  {p.shade}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** A look taught live only, for its artist and our team: the product list learners get once a session is confirmed. */
function LiveProducts({ products }: { products: LookProduct[] }) {
  return (
    <section className="mt-16 max-w-[40rem] md:mt-24" aria-labelledby="products-h">
      <div className="card p-5 md:p-6">
        <h2 id="products-h" className="display display-4 text-ink">
          Shopping list ({products.length})
        </h2>
        <ul role="list" className="mt-2 divide-y divide-line">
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
            Each link is checked to make sure it goes to the product named.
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
            Video won&apos;t play, or something&apos;s missing?{" "}
            <Link href={`/contact?topic=tutorial&from=/looks/${lookId}`} className="link font-semibold">
              Tell us
            </Link>
          </p>
        )}
      </aside>
    </div>
  );
}

export default function LookPage(props: PageProps<"/looks/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <LookDetail params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}
