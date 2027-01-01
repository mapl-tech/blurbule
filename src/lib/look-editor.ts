import "server-only";
import { after } from "next/server";
import { one, parseJson } from "@/lib/db";
import { artistWait, getLook, getChapters, getProducts, type Look, type TranscriptLine } from "@/lib/queries";
import { waitYou } from "@/lib/artist-wait";
import { lookSpan } from "@/lib/look-kinds";
import { captionsBase, chaptersBase, detailsBase, linksToDoubleCheck, publishProblems, lookTaken } from "@/lib/studio";
import { draftOf, noRoomToPublish } from "@/lib/look-spots";
import { chaptersToCheck } from "@/lib/snapshots";
import { videoJobState } from "@/lib/video-jobs";
import { processingVideoTicked, tutorialChecked } from "@/lib/checklists";
import { verifiedBadgeState } from "@/lib/admin-checklists";
import { hasBadge } from "@/lib/badge";
import { verifyStoredProduct, staleProductIds } from "@/lib/affiliate";
import { videoSource } from "@/lib/files";
import { confirmedSessions, waitingRequests } from "@/lib/off-sale";
import { openFixesForLook } from "@/lib/fixes";
import type { User } from "@/lib/auth";

// A look's editor, worked out once for the site's page (app/studio/looks/[id]) and the iPhone app (api/app/studio/looks/[id]):
// where the look stands, what each step needs, and what publishing, unpublishing and deleting would do.

/** One step of making a look, as a tab: ticked once it's done as publishing needs it (lib/studio.ts publishProblems). */
export type LookStep = { id: string; label: string; done: boolean; optional?: boolean };

/** The look's editor, or null when it isn't theirs to edit (not found, someone else's, or deleted). */
export async function lookEditorOf(user: Pick<User, "id">, id: string, asked?: string | string[]) {
  const look = await getLook(id);
  // A look its artist deleted after learners bought or booked it stays for those learners only (lib/look-spots.ts).
  if (!look || look.expert_id !== user.id || look.deleted_at) return null;
  const published = look.status === "published";
  // How it's taught (the user, 2026-12-12): the video, its checklist and captions are only for a tutorial.
  const tutorial = !!look.sell_tutorial;
  // Everything else is read at once rather than one after another (the user, 2026-12-31: "Things are really slow"): each
  // of these only reads, and what a step needs is worked out from them below, as before.
  const [chapters, products, stored, noRoom, publishing, video, taken, booked, wait, checkChapters, badge, liveRow, waitingAll, confirmedAll, otherDraft, fixes, checked, newTicked] =
    await Promise.all([
      getChapters(id),
      getProducts(id),
      videoSource(look.video_file),
      // Drafts are free (the user, 2026-12-19), so publishing is when it takes a free look or a look spot: last on the list.
      published ? null : noRoomToPublish(id),
      publishProblems(id),
      videoJobState(id),
      // Bought or booked: each of those learners keeps the look as it was when they paid (lib/snapshots.ts; the user,
      // 2026-12-15, after Etsy), so the artist hears that changes are for new ones, and keeps it if the artist deletes it.
      lookTaken(id),
      one("SELECT 1 FROM bookings WHERE look_id = ? AND status NOT IN ('pending_payment','expired') LIMIT 1", id),
      // On sale only once their tax information is in (the user, 2026-12-15: "tutorials stop selling") and their card
      // works (2026-12-31: published meanwhile, it waits for the card; lib/artist-wait.ts).
      published ? artistWait(user.id) : null,
      // A new video can go up at any time: learners who bought the tutorial keep the one they bought (the user,
      // 2026-12-17; lib/snapshots.ts). Its timestamps wait to be saved again for it before learners see them.
      tutorial ? chaptersToCheck(id) : false,
      // The Verified badge, worked out from learners' checklists exactly as on the look's own page (lib/badge.ts).
      !published || !tutorial
        ? ("not" as const)
        : (async () => ((await hasBadge(id)) ? ("awarded" as const) : (await verifiedBadgeState(look)).state === "removed" ? ("removed" as const) : ("not" as const)))(),
      one("SELECT 1 FROM expert_profiles WHERE user_id = ? AND live_enabled = 1", user.id),
      // Requests waiting for an answer, and sessions confirmed: what unpublishing, or no longer teaching it live, does to them.
      waitingRequests({ lookId: id }),
      confirmedSessions({ lookId: id }),
      // Unpublished, it would be a draft, and an artist has one at a time (the user, 2026-12-19): another draft goes first.
      published ? draftOf(user.id, id) : undefined,
      // What our team asked the artist to fix, after a learner's report or their bank's dispute (lib/fixes.ts), and when by.
      openFixesForLook(id, user.id),
      look.video_file ? tutorialChecked(id, look.video_file) : true,
      // A draft's new video can be ticked off while it's made ready (lib/checklists.ts tickTutorial).
      !published && tutorial ? processingVideoTicked(id) : null,
    ]);
  const transcript = parseJson<{ video?: string; lines?: TranscriptLine[] } | null>(look.transcript, null);
  const problems = [...publishing, ...(noRoom ? [noRoom] : [])];
  // Links the checker couldn't match: a warning in the Publish step, not a problem (the user, 2027-01-01).
  const doubleCheck = linksToDoubleCheck(products);
  const bookedLive = taken && !!booked;
  // A draft (lib/look-spots.ts isDraft): free, and one at a time (the user, 2026-12-19), so deleting it is how a new look
  // starts. Delete draft sits at the top, on every step (the user, 2026-12-19: "theres no option to delete draft"), as well
  // as at the end of the steps; so does any other look's Delete look (the user, 2026-12-20: "the delete button should be
  // obvious on this page. shouldn have to get to step 6").
  const draft = !published && !look.removed_at && !look.held_at && !look.hidden_at && !look.unpaid_at;
  // Learners can find and buy it: published, and not off sale for any reason above.
  const onSale = published && !look.removed_at && !look.held_at && !look.hidden_at && !wait;
  // What the video covers, in its guidance: "the look … from bare to finished", whatever its kind (lib/look-kinds.ts).
  const span = lookSpan(look.kind);
  const liveOn = !!liveRow;
  const [waiting, confirmed] = published || taken ? [waitingAll, confirmedAll] : [0, 0];
  // What deleting it does (Delete draft or Delete look, at the top and at the end of the steps).
  const deleteQuestion = taken
    ? `It goes from your studio and your page, and stops counting towards your looks. Learners who ${bookedLive ? "bought or booked" : "bought"} it keep it, ${
        confirmed ? "sessions already confirmed go ahead, " : ""
      }${waiting ? "requests waiting for your answer are declined, " : ""}and this can’t be undone.`
    : "This deletes its photos, video, timestamps, captions and products too, and can’t be undone.";
  // The checklist for the video as it is now: to publish the look, or for a look on sale since before checklists began.
  // A look on sale, or off sale until it's fixed, ticks it before each new video instead (VideoUploader).
  const toFix = fixes.some((f) => !f.ready_at);
  const askTick = !!look.video_file && !video.processing && !look.held_at && !look.removed_at && !checked;
  const tickFirst: "held" | "published" | null = look.removed_at ? null : look.held_at ? "held" : published ? "published" : null;
  // A draft's video not ticked off yet, ready or still being made ready: its checklist comes up on the way from the Video
  // step to the next ones (the user, 2027-01-01: "the checklist that pops up when publishing a look should pop up before
  // going to number 4 on the steps and the video is uploaded on step 3"; components/VideoCheckFirst.tsx).
  const tickBeforeNext = tutorial && !published && !look.held_at && !look.removed_at && (video.processing ? newTicked === false : askTick);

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

  return {
    look: look as Look, chapters, products, transcript, stored, problems, doubleCheck, video, taken, bookedLive, published, draft, wait, onSale, tutorial,
    checkChapters, span, badge, liveOn, waiting, confirmed, deleteQuestion, otherDraft, fixes, toFix, askTick, tickFirst, tickBeforeNext, steps, firstStep,
    // What each part is as this editor opens it, sent back with its save (lib/studio.ts detailsBase).
    bases: { details: detailsBase(look), chapters: chaptersBase(look.video_file, chapters), captions: captionsBase(look) },
  };
}

/** Where the look stands, in its chip and the line beside it, as at the top of its editor. */
export function lookStanding(e: Pick<NonNullable<Awaited<ReturnType<typeof lookEditorOf>>>, "look" | "published" | "wait">) {
  const { look, published, wait } = e;
  const trouble = !!(look.removed_at || look.held_at || look.hidden_at || look.unpaid_at);
  const chip = look.removed_at
    ? "Taken down"
    : look.held_at
      ? "Off sale until fixed"
      : look.hidden_at
        ? "Hidden by our team"
        : look.unpaid_at
          ? "Hidden until paid"
          : published
            ? wait?.card
              ? "Waiting for your card"
              : "Published"
            : "Draft";
  const line = look.removed_at || look.held_at
    ? "Learners can’t find or buy this look."
    : look.hidden_at
      ? "Learners can’t find or buy this look until our team shows it again."
      : look.unpaid_at
        ? "Learners can’t find or buy this look until your look spots are paid for."
        : wait
          ? `Learners can’t find or buy this look until you ${waitYou(wait)}.`
          : published
            ? "Learners can find and buy this look."
            : "Only you can see this look until you publish it.";
  return { chip, line, trouble, strong: !trouble && published && !wait };
}
