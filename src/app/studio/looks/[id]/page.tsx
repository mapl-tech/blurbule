import Link from "next/link";
import { Suspense } from "react";
import { after } from "next/server";
import { notFound } from "next/navigation";
import { requireArtist } from "@/lib/artist-gate";
import { one, parseJson } from "@/lib/db";
import { awaitingTaxInfo, getLook, getChapters, getProducts, STYLE_TAGS, PRODUCT_CATEGORIES, type Look, type LookProduct, type TranscriptLine } from "@/lib/queries";
import { LOOK_KINDS, lookSpan } from "@/lib/look-kinds";
import { publishProblems, lookTaken } from "@/lib/studio";
import { draftOf, noRoomToPublish } from "@/lib/look-spots";
import { chaptersToCheck } from "@/lib/snapshots";
import { videoJobState } from "@/lib/video-jobs";
import { tutorialChecked } from "@/lib/checklists";
import { verifiedBadgeState } from "@/lib/admin-checklists";
import { hasBadge } from "@/lib/badge";
import { cantCheck, checkQuote, checkedItems, lookCheckOf } from "@/lib/look-checks";
import { artistCard, usableCard } from "@/lib/payments";
import { taxLabel } from "@/lib/sales-tax";
import { formatInZone } from "@/lib/zones";
import { CheckAgainForm, CheckOfferForm } from "@/components/LookCheckForms";
import { verifyStoredProduct, staleProductIds, AFFILIATE_NOTE_MARK, AFFILIATE_REMOVED_NOTE } from "@/lib/affiliate";
import { mediaUrl } from "@/lib/media";
import { videoSource } from "@/lib/files";
import { deleteProduct, recheckProduct, deleteLook } from "@/app/actions/studio";
import { LookDetailsForm, LookPhotos, VideoUploader, ProductForm, PublishForm } from "@/components/StudioForms";
import { ChapterEditor } from "@/components/ChapterEditor";
import { TranscriptEditor } from "@/components/TranscriptEditor";
import { TutorialChecklistForm } from "@/components/Checklists";
import { CheckedForm, EditChecklist } from "@/components/EditChecklist";
import { UnpublishLook } from "@/components/UnpublishLook";
import { confirmedSessions, waitingRequests } from "@/lib/off-sale";
import { videoTime } from "@/lib/video";
import { CheckCircle } from "@/components/icons";
import { BackLink, PageSkeleton, Swatch, VerifiedBadge, formatWhen } from "@/components/ui";
import { Countdown } from "@/components/Countdown";
import { FixReadyForm } from "@/components/FixReadyForm";
import { LookSteps, type LookStep } from "@/components/LookSteps";
import { ConfirmDelete } from "@/components/ConfirmDelete";
import { openFixesForLook } from "@/lib/fixes";

export const metadata = { title: "Edit look" };

// A link that's through has a green tick (the user, 2026-12-15), and learners see the same tick by it. One the store
// wouldn't let us open, and whose words didn't name the product, waits for our team (lib/affiliate.ts); the look can be
// published meanwhile, and learners see the product and its link (the user, 2026-12-17: "Keep unverified products
// visible").
const STATUS: Record<LookProduct["verify_status"], { label: string; cls: string }> = {
  verified: { label: "Verified", cls: "bg-sage-soft text-sage" },
  pending: { label: "Not checked yet", cls: "" },
  unreachable: { label: "Our team will check it", cls: "bg-amber-soft text-amber" },
  mismatch: { label: "Doesn’t match", cls: "bg-danger-soft text-danger" },
  not_found: { label: "Page not found", cls: "bg-danger-soft text-danger" },
  rejected: { label: "Link not allowed", cls: "bg-danger-soft text-danger" },
};

/** One step of making a look, inside its tab (LookSteps): what it's for, then what to do. */
function Step({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <h2 className="display display-4 text-ink">{title}</h2>
      {hint && <p className="mt-2 max-w-[40rem] text-small text-ink-2">{hint}</p>}
      <div className="mt-6">{children}</div>
    </div>
  );
}

/**
 * Where the Verified badge stands for a published tutorial, in its publishing card: awarded, and by whom; or not yet,
 * with our team's check offered (the user, 2026-12-17: the look verification, now $1.99, and "Sleekly let artists know that
 * the verification badge puts more confidence in learners to purchase their look"; lib/look-checks.ts): its price line
 * by line, waiting for our team, or what to change and a free check again.
 */
async function VerifiedBox({ look, awarded, userId, tz, offer }: { look: Look; awarded: boolean; userId: string; tz: string; offer?: boolean }) {
  const check = await lookCheckOf(look.id);
  const day = (iso: string | null) => (iso ? formatInZone(iso, tz, { month: "long", day: "numeric" }) : "");
  if (awarded) {
    const byTeam = check?.status === "passed" && check.video_file === look.video_file;
    return (
      <>
        <VerifiedBadge />
        <p className="mt-2 text-small text-ink-2">
          {byTeam
            ? "Our team checked it and found it complete, so it comes first on your page."
            : "A learner who bought it ticked every item on their checklist, with no problem reported, so it comes first on your page."}
        </p>
      </>
    );
  }
  if (check?.status === "waiting" || check?.status === "pending") {
    return (
      <p className="text-small text-ink-2">
        <span className="font-semibold text-ink">With our team.</span>{" "}
        {check.status === "pending"
          ? "Your payment for its check is going through. Refresh the page in a minute."
          : `${check.checks ? "You asked us to check it again" : "You had it checked"} on ${day(check.asked_at)}. We’ll let you know when it’s done.`}
      </p>
    );
  }
  if (check?.status === "changes") {
    const missed = checkedItems(check).filter((i) => !i.ticked && i.id !== "else");
    return (
      <>
        <p className="text-small font-semibold text-ink">What to change for the Verified badge</p>
        <p className="mt-1 text-small text-ink-2">Our team checked it on {day(check.checked_at)}.{missed.length ? " Not met yet:" : ""}</p>
        {missed.length > 0 && (
          <ul role="list" className="mt-2 flex list-disc flex-col gap-1 pl-5 text-small text-ink">
            {missed.map((i) => (
              <li key={i.id}>{i.text}</li>
            ))}
          </ul>
        )}
        {check.note && <p className="mt-2 text-small text-ink">Our team says: {check.note}</p>}
        <p className="mt-3 mb-3 text-small text-ink-2">Once you’ve made the changes, ask us to check it again. It’s free.</p>
        <CheckAgainForm lookId={look.id} />
      </>
    );
  }
  const why = await cantCheck(look);
  const card = why ? null : await usableCard(userId);
  const saved = why || card ? null : await artistCard(userId);
  const q = why ? null : await checkQuote(userId);
  const earlier = check?.status === "passed";
  return (
    <>
      <p className="text-small text-ink-2">
        <span className="font-semibold text-ink">Not Verified yet.</span> It gets the Verified badge once a learner who buys it
        ticks every item on their checklist, with no problem reported. Verified tutorials come first on your page.
      </p>
      {q && (
        <details className="group mt-4 rounded-[16px] bg-paper-2 px-4 py-3" open={earlier || offer || undefined}>
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-small font-semibold text-ink [&::-webkit-details-marker]:hidden">
            Or have our team check it now
            <span aria-hidden="true" className="text-ink-3 transition-transform group-open:rotate-180">
              ▾
            </span>
          </summary>
          <div className="pt-1 pb-2">
            <p className="text-small text-ink-2">
              A Verified badge gives learners more confidence to buy your look.
              {earlier ? " Our team’s check was for your earlier video, so this one needs its own." : ""} Our team watches your tutorial
              and ticks the same checklist learners do. If something needs changing, we’ll tell you what, and check it again for free.
              Once you’ve paid, only our check can give this video the badge, not learners’ checklists.
            </p>
            <div className="mt-4">
              {card ? (
                <CheckOfferForm
                  lookId={look.id}
                  quote={{ cents: q.cents, taxLabel: q.tax ? taxLabel(q.tax.province) : null, taxCents: q.tax?.cents ?? 0, cardFee: q.cardFee, total: q.total }}
                  last4={card.card_last4!}
                />
              ) : (
                <>
                  <p className="text-small text-ink-2">
                    {saved ? "Your card on file has expired. Save a new one on your Payouts page to have it checked." : "The check is charged to the card you save on your Payouts page."}
                  </p>
                  <Link href="/studio/payouts?tab=card" className="btn btn-secondary mt-3 w-full">
                    {saved ? "Save a new card" : "Save a card"}
                  </Link>
                </>
              )}
            </div>
          </div>
        </details>
      )}
    </>
  );
}

async function Editor({ params, searchParams }: { params: PageProps<"/studio/looks/[id]">["params"]; searchParams: PageProps<"/studio/looks/[id]">["searchParams"] }) {
  const { id } = await params;
  const asked = (await searchParams).step;
  // From the offer on the overview (?check=1#verified): our team's check opens, its price line by line.
  const offer = (await searchParams).check === "1";
  const user = await requireArtist(`/studio/looks/${id}`);
  const look = await getLook(id);
  // A look its artist deleted after learners bought or booked it stays for those learners only (lib/look-spots.ts).
  if (!look || look.expert_id !== user.id || look.deleted_at) notFound();
  const chapters = await getChapters(id);
  const products = await getProducts(id);
  const transcript = parseJson<{ video?: string; lines?: TranscriptLine[] } | null>(look.transcript, null);
  const stored = await videoSource(look.video_file);
  // Drafts are free (the user, 2026-12-19), so publishing is when it takes a free look or a look spot: last on the list.
  const noRoom = look.status === "published" ? null : await noRoomToPublish(id);
  const problems = [...(await publishProblems(id)), ...(noRoom ? [noRoom] : [])];
  const video = await videoJobState(id);
  // Bought or booked: each of those learners keeps the look as it was when they paid (lib/snapshots.ts; the user,
  // 2026-12-15, after Etsy), so the artist hears that changes are for new ones, and keeps it if the artist deletes it.
  const taken = await lookTaken(id);
  const bookedLive = taken && !!await one("SELECT 1 FROM bookings WHERE look_id = ? AND status NOT IN ('pending_payment','expired') LIMIT 1", id);
  const published = look.status === "published";
  // A draft (lib/look-spots.ts isDraft): free, and one at a time (the user, 2026-12-19), so deleting it is how a new look
  // starts. Delete draft sits at the top, on every step (the user, 2026-12-19: "theres no option to delete draft"), as well
  // as at the end of the steps; so does any other look's Delete look (the user, 2026-12-20: "the delete button should be
  // obvious on this page. shouldn have to get to step 6").
  const draft = !published && !look.removed_at && !look.held_at && !look.hidden_at && !look.unpaid_at;
  // On sale only once their tax information is in (the user, 2026-12-15: "tutorials stop selling").
  const noTax = published && (await awaitingTaxInfo(user.id));
  // Learners can find and buy it: published, and not off sale for any reason above.
  const onSale = published && !look.removed_at && !look.held_at && !look.hidden_at && !noTax;
  // How it's taught (the user, 2026-12-12): the video, its checklist and captions are only for a tutorial.
  const tutorial = !!look.sell_tutorial;
  // A new video can go up at any time: learners who bought the tutorial keep the one they bought (the user, 2026-12-17;
  // lib/snapshots.ts). Its timestamps wait to be saved again for it before learners see them.
  const checkChapters = tutorial && (await chaptersToCheck(id));
  // What the video covers, in its guidance: "the look … from bare to finished", whatever its kind (lib/look-kinds.ts).
  const span = lookSpan(look.kind);
  // The Verified badge, worked out from learners' checklists exactly as on the look's own page (lib/badge.ts).
  const badge = !published || !tutorial ? "not" : (await hasBadge(id)) ? "awarded" : (await verifiedBadgeState(look)).state === "removed" ? "removed" : "not";
  const liveOn = !!await one("SELECT 1 FROM expert_profiles WHERE user_id = ? AND live_enabled = 1", user.id);
  // Requests waiting for an answer, and sessions confirmed: what unpublishing, or no longer teaching it live, does to them.
  const [waiting, confirmed] = published || taken ? [await waitingRequests({ lookId: id }), await confirmedSessions({ lookId: id })] : [0, 0];
  // What deleting it does (Delete draft or Delete look, at the top and at the end of the steps).
  const deleteQuestion = taken
    ? `It goes from your studio and your page, and stops counting towards your looks. Learners who ${bookedLive ? "bought or booked" : "bought"} it keep it, ${
        confirmed ? "sessions already confirmed go ahead, " : ""
      }${waiting ? "requests waiting for your answer are declined, " : ""}and this can’t be undone.`
    : "This deletes its photos, video, timestamps, captions and products too, and can’t be undone.";
  // Unpublished, it would be a draft, and an artist has one at a time (the user, 2026-12-19): another draft goes first.
  const otherDraft = published ? await draftOf(user.id, id) : undefined;
  // The checklist for the video as it is now: to publish the look, or for a look on sale since before checklists began.
  // A look on sale, or off sale until it's fixed, ticks it before each new video instead (VideoUploader).
  // What our team asked the artist to fix, after a learner's report or their bank's dispute (lib/fixes.ts), and when by.
  const fixes = await openFixesForLook(id, user.id);
  const toFix = fixes.some((f) => !f.ready_at);
  const askTick = !!look.video_file && !video.processing && !look.held_at && !look.removed_at && !await tutorialChecked(id, look.video_file);
  const tickFirst = look.removed_at ? null : look.held_at ? "held" : published ? "published" : null;

  // Links the store blocked earlier are re-checked in the background (at most every 6 hours).
  const stale = await staleProductIds(id);
  if (stale.length) after(async () => { for (const pid of stale) await verifyStoredProduct(pid); });

  // The steps, as tabs (the user, 2026-12-18: "follow a tab style so each number is one tab with a progress bar"), each
  // ticked once it's done as publishing needs it (lib/studio.ts publishProblems). Captions are optional.
  const steps: LookStep[] = [
    {
      id: "details",
      label: "Details",
      done:
        look.title !== "Untitled look" &&
        (tutorial || !!look.sell_live) &&
        (!tutorial || look.price_cents > 0) &&
        (!look.sell_live || (!!look.live_minutes && !!look.live_price_cents)),
    },
    { id: "photos", label: "Photos", done: !!look.photo_before && !!look.photo_front },
    ...(tutorial
      ? [
          { id: "video", label: "Video", done: !!look.video_file && !video.processing && !askTick && !checkChapters },
          { id: "captions", label: "Captions", optional: true, done: !!transcript?.lines?.length && transcript.video === look.video_file },
        ]
      : []),
    { id: "products", label: "Products", done: products.length > 0 },
    { id: "publish", label: "Publish", done: published },
  ];
  // The step asked for, or the one that needs them: a published look's video when it waits on them, a draft's first
  // step not done yet.
  const firstStep =
    typeof asked === "string" && steps.some((s) => s.id === asked)
      ? asked
      : published
        ? tutorial && (askTick || checkChapters || toFix)
          ? "video"
          : "details"
        : (steps.find((s) => !s.done && !s.optional)?.id ?? "publish");

  return (
    <div className="container-page max-w-[60rem] pt-6 pb-16 md:pt-10">
      <div className="min-w-0">
        {/* On sale as a tutorial: each change asks for the checklist before it's saved (the user, 2026-12-15). */}
        <EditChecklist on={published} tutorial={tutorial} kind={look.kind}>
        <header className="pb-8">
          <BackLink href="/studio/looks">All looks</BackLink>
          <h1 className="display display-2 text-ink">{look.title}</h1>
          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-ink-2">
            <span className={look.removed_at || look.held_at || look.hidden_at || look.unpaid_at ? "chip bg-danger-soft text-danger" : published ? "chip chip-strong" : "chip"}>
              {look.removed_at
                ? "Taken down"
                : look.held_at
                  ? "Off sale until fixed"
                  : look.hidden_at
                    ? "Hidden by our team"
                    : look.unpaid_at
                      ? "Hidden until paid"
                      : published
                        ? "Published"
                        : "Draft"}
            </span>
            {look.removed_at || look.held_at
              ? "Learners can’t find or buy this look."
              : look.hidden_at
                ? "Learners can’t find or buy this look until our team shows it again."
                : look.unpaid_at
                  ? "Learners can’t find or buy this look until your look spots are paid for."
                : noTax
                  ? "Learners can’t find or buy this look until you add your tax information."
                : published
                ? "Learners can find and buy this look."
                : "Only you can see this look until you publish it."}
            {published && !look.removed_at && (
              // A finger-sized target on a phone (44px), as the dashboard's links (design review, 2026-12-19).
              <Link href={`/looks/${id}`} className="link inline-flex min-h-11 items-center font-semibold">
                View as learners see it
              </Link>
            )}
            <ConfirmDelete
              action={deleteLook.bind(null, id)}
              label={draft ? "Delete draft" : "Delete look"}
              keep={draft ? "Keep this draft" : "Keep this look"}
              question={deleteQuestion}
              confirm={draft ? "Delete draft" : "Delete look"}
            />
          </div>
          {look.removed_at && (
            <div className="notice notice-error mt-5" role="note">
              <p className="font-semibold">Our team took this look down</p>
              {look.removed_note && <p className="mt-1">{look.removed_note}</p>}
              <p className="mt-2 text-small">
                It can’t be published again, and learners who bought it can still watch it. If you think we got this wrong,{" "}
                <Link href={`/contact?topic=artist&from=/studio/looks/${id}`} className="link font-semibold">
                  tell us
                </Link>{" "}
                and we’ll look again.
              </p>
            </div>
          )}
          {look.held_at && !look.removed_at && (
            <div className="notice notice-error mt-5" role="note">
              <p className="font-semibold">Our team took this look off sale until it’s fixed</p>
              {look.review_note && <p className="mt-1">{look.review_note}</p>}
              <p className="mt-2 text-small">
                {look.review_status === "waiting"
                  ? "Thanks for the new video. Our team is checking it, and the look goes back on sale once they have."
                  : "Upload a better video below: spoken in English, with clear sound and a sharp picture. The look goes back on sale once our team has checked it. Learners who bought it can still watch it."}
              </p>
            </div>
          )}
          {look.hidden_at && !look.removed_at && (
            <div className="notice notice-error mt-5" role="note">
              <p className="font-semibold">Our team has hidden this look for now</p>
              {look.hidden_note && <p className="mt-1">{look.hidden_note}</p>}
              <p className="mt-2 text-small">
                It goes back on sale once our team shows it again, and learners who bought it can still watch it. Questions?{" "}
                <Link href={`/contact?topic=artist&from=/studio/looks/${id}`} className="link font-semibold">
                  Ask us
                </Link>
              </p>
            </div>
          )}
          {/* Hidden while a renewal of their look spots is owed (lib/look-spots.ts): back once it's paid. */}
          {look.unpaid_at && !look.removed_at && (
            <div className="notice notice-error mt-5" role="note">
              <p className="font-semibold">Hidden until your look spots are paid for</p>
              <p className="mt-1">
                We couldn’t charge your card when your look spots renewed. {look.unpaid_published ? "It goes back on sale" : "You can publish it again"} as soon as
                what you owe is paid.{" "}
                <Link href="/studio/looks#spots" className="link font-semibold">
                  Pay it on your Looks page
                </Link>
              </p>
            </div>
          )}
          {/* A fix our team asked for: what's wrong, the time left, and the way to say it's done (the user, 2026-12-12). */}
          {fixes.length > 0 && (
            <section aria-labelledby="fix-h" className="mt-5 scroll-mt-24 rounded-[20px] border-2 border-amber bg-white p-5 md:p-6">
              <h2 id="fix-h" className="text-title font-semibold text-ink">
                {toFix ? "Please fix this tutorial" : "Our team is checking your fix"}
              </h2>
              <ul role="list" className="mt-3 flex flex-col gap-4">
                {fixes.map((f) => (
                  <li key={f.id} className="max-w-[44rem] text-ink-2">
                    <p>
                      {f.dispute ? `${f.learner}’s bank disputed their payment for it.` : `We looked into ${f.learner}’s report about it.`} {f.note}
                    </p>
                    {f.ready_at ? (
                      <p className="mt-1 text-small">You told us it was ready on {formatWhen(f.ready_at, user.timezone)}. We’ll let you know once we’ve checked it.</p>
                    ) : (
                      <>
                        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-small font-semibold text-ink">
                          Fix it by {formatWhen(f.due_at, user.timezone)}
                          <Countdown until={f.due_at} label="Time left to fix it" />
                        </p>
                        <p className="mt-1 text-small">
                          {f.dispute
                            ? "If it isn’t fixed in time and the bank takes the money back, you owe what Blurbule loses: what you were paid for the sale, the card processing fee and the bank’s fees."
                            : `If it isn’t fixed in time, our team decides what happens. If ${f.learner} is refunded, you aren’t paid for this sale, and you owe the card processing fee.`}
                        </p>
                      </>
                    )}
                  </li>
                ))}
              </ul>
              {toFix && (
                <>
                  <p className="mt-5 max-w-[44rem] text-small text-ink-2">
                    {tutorial ? (
                      <a href="#video" className="link font-semibold">
                        Upload a new video
                      </a>
                    ) : (
                      "Upload a new video"
                    )}{" "}
                    below, and everyone who bought the video being fixed gets the new one. Once it’s ready, tell us here. If it didn’t need a new
                    video, tell us why instead.
                  </p>
                  <FixReadyForm lookId={id} />
                </>
              )}
            </section>
          )}
          {published && askTick && (
            <div className="notice notice-info mt-5" role="note">
              <p className="font-semibold">Tick the checklist for your video</p>
              <p className="mt-1">
                {onSale ? "Your look stays on sale. " : ""}To confirm it meets our standards,{" "}
                <a href="#video-checklist" className="link font-semibold">
                  tick each item under your video
                </a>
                .
              </p>
            </div>
          )}
          {published && checkChapters && (
            <div className="notice notice-info mt-5" role="note">
              <p className="font-semibold">Check your timestamps against your new video</p>
              <p className="mt-1">
                Learners don’t see them until you’ve{" "}
                <a href="#chapters-check" className="link font-semibold">
                  checked and saved them
                </a>
                .
              </p>
            </div>
          )}
          {published && look.review_status === "changes" && (
            <div className="notice notice-warn mt-5" role="note">
              <p className="font-semibold">Our team asked for a change</p>
              <p className="mt-1">{look.review_note}</p>
              <p className="mt-2 text-small">Once you change the video or the products, it goes back to our team for another look.</p>
            </div>
          )}
        </header>

        <LookSteps steps={steps} initial={firstStep} published={published}>
        <Step title="Details and how you teach it" hint="Write everything for your look in English: its name, steps and products.">
          {/* Only here, on the step whose changes it's about, in one line (design review 2026-12-19, #38; the user: "yes"). */}
          {taken && !look.removed_at ? (
            <p className="notice notice-info mb-5 text-small" role="note">
              Learners have bought or booked this look: they keep it as it was when they paid, so your changes are for learners from now on.
              {bookedLive ? " Teach a session booked before a change as its page shows." : ""}
            </p>
          ) : null}
          <LookDetailsForm
            inSteps
            lookId={id}
            tags={STYLE_TAGS}
            kinds={LOOK_KINDS}
            liveOn={liveOn}
            published={published}
            waiting={waiting}
            look={{
              title: look.title,
              kind: look.kind,
              difficulty: look.difficulty,
              price: look.price_cents ? (look.price_cents / 100).toFixed(2) : "",
              tags: parseJson(look.style_tags, []),
              sellTutorial: tutorial,
              sellLive: !!look.sell_live,
              liveMinutes: look.live_minutes,
              livePrice: look.live_price_cents ? (look.live_price_cents / 100).toFixed(2) : "",
            }}
          />
        </Step>

        <Step
          title="Before and after photos"
          // Your whole face in both, for every kind of look (the user, 2026-12-20: "full face for everything as it has to be
          // seen in context").
          hint="Show your whole face in both, whatever the look covers, so learners see it in context. Take both in the same spot and light, looking straight at the camera: learners see them side by side. The photo from your face profile is never shown."
        >
          <LookPhotos
            lookId={id}
            before={mediaUrl(look.photo_before)}
            after={mediaUrl(look.photo_front)}
          />
        </Step>

        {tutorial && (
        <Step
          title="Video tutorial"
          hint={`The full application of the ${span.noun} on your face, from ${span.bare} to finished, spoken in English. You can apply the makeup yourself, or have someone else apply it on you. Film it with a good camera so the picture is sharp, and make sure your voice is clear and easy to hear. This is what learners pay to unlock.`}
        >
          {stored ? (
            <ChapterEditor
              key={look.video_file}
              lookId={id}
              videoUrl={stored.url}
              hls={stored.hls}
              chapters={chapters}
              videoSeconds={look.video_seconds}
              toCheck={checkChapters}
            >
              <VideoUploader lookId={id} kind={look.kind} hasVideo tickFirst={tickFirst} fixing={!!look.held_at || fixes.length > 0} {...video} />
            </ChapterEditor>
          ) : (
            <VideoUploader lookId={id} kind={look.kind} hasVideo={false} tickFirst={tickFirst} {...video} />
          )}
          {askTick && (
            <div id="video-checklist" className="mt-10 scroll-mt-24 rounded-[20px] border border-line p-5 md:p-6">
              <h3 className="text-title font-semibold text-ink">Check your video</h3>
              <p className="mt-1 mb-5 max-w-[36rem] text-small text-ink-2">
                {published
                  ? `${onSale ? "Your look stays on sale. " : ""}Tick each one to confirm it’s true of your video.`
                  : "Tick each one before you publish: each has to be true of your video."}
              </p>
              <TutorialChecklistForm lookId={id} kind={look.kind} />
            </div>
          )}
        </Step>
        )}

        {tutorial && (
        <Step
          title="Captions"
          hint="Optional. Learners can turn these on in the video. Draft them from your video’s sound, then fix anything it heard wrong before you save."
        >
          <TranscriptEditor
            key={look.video_file ?? "none"}
            lookId={id}
            videoId={look.video_file}
            soundUrl={stored?.soundUrl ?? null}
            soundOnly={!!stored?.soundOnly}
            saved={transcript?.lines?.length ? transcript.lines : null}
            savedForOldVideo={!!transcript?.lines?.length && transcript.video !== look.video_file}
          />
        </Step>
        )}

        <Step
          title="Every product you used"
          hint={`${
            tutorial
              ? look.sell_live
                ? "Learners see these after unlocking the tutorial, or once their live session is over."
                : "Learners see these after unlocking."
              : "Needed before you publish. Learners who book a session get this list once it’s over."
          } Learners see “Link verified” by each product whose link we’ve checked.`}
        >
          {products.length > 0 && (
            <ul role="list" className="mb-10 border-t border-line">
              {products.map((p) => {
                const chapter = p.chapter_id ? chapters.find((c) => c.id === p.chapter_id) : undefined;
                // Verified: the green tick says it all (the user, 2026-12-15: the note and the link under it were
                // cumbersome), but for telling them a code was taken out of their link. Otherwise, what's wrong.
                const detail =
                  p.verify_status === "verified"
                    ? p.verify_detail?.includes(AFFILIATE_NOTE_MARK) ? AFFILIATE_REMOVED_NOTE.trim() : null
                    : p.verify_status === "pending"
                      ? null
                      : p.verify_detail;
                return (
                  <li key={p.id} className="grid grid-cols-[36px_minmax(0,1fr)] gap-x-4 border-b border-line py-5">
                    {/* The shade's colour sits in its own column, so names line up whether or not a product has one. */}
                    <span className="pt-6">{p.shade_hex && <Swatch hex={p.shade_hex} className="h-5 w-9" />}</span>
                    <div className="flex min-w-0 flex-col gap-2">
                      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                        <p className="min-w-0">
                          <span className="block text-label text-ink-2">
                            {p.category}
                            {chapter && `, at ${videoTime(chapter.start_sec)} (${chapter.title})`}
                          </span>
                          <span className="font-semibold text-ink">{p.brand}</span> {p.name}
                          {p.shade && <span className="text-ink-2">, {p.shade}</span>}
                        </p>
                        <span className={`chip shrink-0 ${STATUS[p.verify_status].cls}`}>
                          {p.verify_status === "verified" && <CheckCircle className="size-4 shrink-0" />}
                          {STATUS[p.verify_status].label}
                        </span>
                      </div>
                      {detail && <p className="text-label text-ink-2">{detail}</p>}
                      <div className="-ml-3.5 flex flex-wrap gap-1">
                        {p.verify_status !== "verified" && (
                          <form action={recheckProduct.bind(null, id, p.id)}>
                            <button className="btn btn-ghost btn-sm">{p.verify_status === "pending" ? "Check now" : "Check again"}</button>
                          </form>
                        )}
                        <CheckedForm action={deleteProduct.bind(null, id, p.id)} act="Remove product">
                          <button className="btn btn-ghost btn-sm text-danger" aria-label={`Remove ${p.brand} ${p.name}`}>
                            Remove
                          </button>
                        </CheckedForm>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <h3 className="mb-4 text-title font-semibold text-ink">Add a product</h3>
          <ProductForm
            lookId={id}
            categories={PRODUCT_CATEGORIES}
            chapters={chapters.map((c) => ({ id: c.id, label: `${videoTime(c.start_sec)} ${c.title}` }))}
          />
        </Step>

        {/* Publishing, and deleting: once the steps before it are done (the user, 2026-12-18). */}
        <Step title="Publish">
        <div className="card max-w-[36rem] p-6">
          {published ? (
            <div className="flex flex-col gap-4">
              {/* Just the state: sales and how it's taught are on the studio's other pages (the user, 2026-12-15). */}
              <p className="flex items-center gap-2 font-semibold text-sage">
                <CheckCircle className="size-5" />
                Published
              </p>
              {/* The Verified badge (the user, 2026-12-15: video tutorials only, earned by a completed checklist; lib/badge.ts),
                  or by our team's check, which the artist can pay for (2026-12-17). Nothing is said when our team has
                  taken it off this video. */}
              {tutorial && badge !== "removed" && (
                <div id="verified" className="scroll-mt-28 border-t border-line pt-4">
                  <VerifiedBox look={look} awarded={badge === "awarded"} userId={user.id} tz={user.timezone} offer={offer} />
                </div>
              )}
              <Link href={`/looks/${id}`} className="btn btn-secondary">
                View as learners see it
              </Link>
              {otherDraft ? (
                <p className="text-small text-ink-2">
                  To unpublish it, publish or delete your draft{" "}
                  <Link href={`/studio/looks/${otherDraft.id}`} className="link">
                    “{otherDraft.title}”
                  </Link>{" "}
                  first: you can have one draft at a time.
                </p>
              ) : (
                <UnpublishLook lookId={id} waiting={waiting} confirmed={confirmed} />
              )}
            </div>
          ) : look.removed_at ? (
            <>
              <h3 className="text-title mb-3 font-semibold text-ink">Taken down</h3>
              <p className="text-small text-ink-2">Our team took this look down after a report, so it can’t be published again. The reason is at the top of this page.</p>
            </>
          ) : (
            <>
              <h3 className="text-title mb-4 font-semibold text-ink">{problems.length ? "Before you publish" : "Ready when you are"}</h3>
              <PublishForm lookId={id} problems={problems} />
            </>
          )}
        </div>
        {/* Any look can be deleted (the user, 2026-12-15: "they can delete it but people that already bought it keep it
            (records of it remains)"): one bought or booked stays for those learners, and stops counting towards the
            artist's looks (lib/look-spots.ts). */}
        <div className="mt-8 border-t border-line pt-6">
          <ConfirmDelete
            action={deleteLook.bind(null, id)}
            label={draft ? "Delete draft" : "Delete look"}
            keep={draft ? "Keep this draft" : "Keep this look"}
            question={deleteQuestion}
            confirm={draft ? "Delete draft" : "Delete look"}
          />
        </div>
        </Step>
        </LookSteps>
        </EditChecklist>
      </div>
    </div>
  );
}

export default function EditorPage(props: PageProps<"/studio/looks/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Editor params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}
