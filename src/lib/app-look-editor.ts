import "server-only";
import { APP_EDITOR } from "@/lib/app-artist-words";
import type { User } from "@/lib/auth";
import { parseJson } from "@/lib/db";
import { STYLE_TAGS, PRODUCT_CATEGORIES } from "@/lib/queries";
import { LOOK_KINDS, LIVE_LENGTHS } from "@/lib/look-kinds";
import { LOOK_TAGS_MAX, LOOK_TITLE_MAX } from "@/lib/profile-limits";
import { lengthWords } from "@/lib/booking-rules";
import { CHAPTERS_PROBLEM, CHECKLIST_PROBLEM, tutorialChecklist } from "@/lib/checklist-items";
import { AFFILIATE_NOTE_MARK, AFFILIATE_REMOVED_NOTE, toDoubleCheck } from "@/lib/affiliate";
import { mediaUrl } from "@/lib/media";
import { CHAPTER_TITLE_MAX, MIN_CHAPTER_GAP, TRANSCRIPT_LINE_MAX, videoTime } from "@/lib/video";
import { LENGTH_GRACE_SECONDS, VIDEO_LIMITS } from "@/lib/video-limits";
import { lookEditorOf, lookStanding } from "@/lib/look-editor";
import { STALE_SAVE } from "@/lib/studio";
import { verifiedBoxOf, type VerifiedBox } from "@/lib/look-verified";
import { showsCard, showsPaying, type FeesShown } from "@/lib/studio-overview";
import { appCardWords } from "@/lib/card-words";
import { formatWhen } from "@/components/ui";
import {
  DELETE_WORDS,
  DETAILS_WORDS,
  EDIT_CHECKLIST_WORDS,
  FIX_WORDS,
  LOOK_PHOTOS,
  PHOTO_STATE_WORDS,
  PRICE_WORDS,
  PRODUCT_DOUBLE_CHECK,
  PRODUCT_STATUS,
  PRODUCT_WORDS,
  PUBLISH_WORDS,
  STEP_WORDS,
  UNPUBLISH_WORDS,
  CHAPTER_WORDS,
  CAPTION_WORDS,
  FIX_READY_WORDS,
  VIDEO_CHECK_WORDS,
  VIDEO_WORDS,
  lookNotices,
  pickUpToWords,
  problemTarget,
  stopWords,
} from "@/lib/look-editor-words";

// A look's editor for the iPhone app (api/app/studio/looks/[id]): what the site's editor shows (app/studio/looks/[id]),
// worked out from the same data (lib/look-editor.ts) in the same words (lib/look-editor-words.ts), so the two never
// drift apart. Look spots and our team's check are bought in the app through Apple (lib/app-spots.ts, lib/app-checks.ts);
// the card on file stays on the site: an app in the US or Canada says so with the way there, and one anywhere else says
// nothing of it (lib/app-studio.ts appFees). Only the US app says what's paid on the site; elsewhere, as the Looks tab
// does, a look hidden until paid is just "Hidden". The guidance under its steps and fields is the app's own, shorter
// (lib/app-artist-words.ts APP_EDITOR, the user, 2026-12-26).

/** What the app says instead of a line about paying our fees: outside the US (in Canada, of any line but the card's). */
export const NO_FEES = {
  publish: "This look can’t be published from the app right now.",
  /** All it needs is room, which the app sells on its Looks tab, in every App Store (the user approved, 2026-12-30). */
  room: "No room for this one yet. Add room on the Looks tab.",
  both: "Taught both ways, a look counts as 2 of your looks, and there’s no room for another right now. Teach it one way for now.",
  bothNote: "Taught both ways, this look counts as 2 of your looks.",
  card: "This look can’t be sold as a video tutorial from the app right now.",
  checkPending: "Our team has it. We’ll let you know when it’s done.",
} as const;

/** Whether a line asks for one of our fees to be paid, or a card for them: look spots, money owed, a card on file. */
const aboutFees = (text: string) => /look spots?|Pay what you owe|Save a (new )?card|card on file|Save a new one on the Payouts page/.test(text);

/**
 * Whether a line, as the app says it (lib/card-words.ts), only asks for the card on file, which pays what's owed: the
 * lines the app in Canada may show, with the way to the Payouts page (to publish, or to sell a look as a video tutorial
 * again; a card saved or a new one for an expired card). Only these, word for word: never one about paying for
 * something with it (look spots, our team's check, what's owed now).
 */
const onlyCard = (said: string) =>
  /^(Save a card on the Payouts page|Your card on file has expired\. Save a new one on the Payouts page)( to publish\.| to sell it as a video tutorial again\.|\. It’s charged for anything you owe Blurbule\.)$/.test(said);

/**
 * A line from the site's editor, as the app says it: in the US, the card for what's owed only, as look spots and team
 * checks are bought through Apple there (lib/card-words.ts); in Canada, that too, and nothing else about paying; anywhere
 * else, nothing about fees; on the site, unchanged.
 */
export function appLine(text: string, fees: FeesShown, instead: string = NO_FEES.publish) {
  // Only room is missing (lib/look-spots.ts noRoomToPublish): the app sells room, so it says where, in the US too.
  if (fees !== "site" && instead === NO_FEES.publish && /^Buy a look spot/.test(text)) return NO_FEES.room;
  if (fees === "app-none") return aboutFees(text) ? instead : text;
  if (fees === "app-card") return aboutFees(text) ? (onlyCard(appCardWords(text)) ? appCardWords(text) : instead) : text;
  return fees === "app-link" ? appCardWords(text) : text;
}

/** Saving's answer, as the app says it (see appLine): its error and each field's. */
export function appAnswer(state: { error?: string; fieldErrors?: Record<string, string>; ok?: string } | undefined, fees: FeesShown) {
  if (!state) return {};
  // Changed elsewhere since the app's screen opened it: the answer carries the editor as it is now, which the app shows.
  if (state.error === STALE_SAVE) return { error: APP_EDITOR.stale, stale: true };
  const fieldErrors = state.fieldErrors
    ? Object.fromEntries(
        Object.entries(state.fieldErrors).map(([k, v]) => [k, appLine(v, fees, k === "teach" ? (/^Taught both ways/.test(v) ? NO_FEES.both : NO_FEES.card) : NO_FEES.publish)]),
      )
    : undefined;
  return { ok: state.ok, error: state.error ? appLine(state.error, fees) : undefined, fieldErrors };
}

/**
 * The Verified box as the app shows it. Our team's check is bought in the app through Apple, in every App Store (the user,
 * 2026-12-25: "Sell it through Apple"; lib/app-checks.ts), so the offer carries none of the website's card checkout, only
 * that the app sells it (`apple`). A check paid for on the website whose card payment is still waiting says so without
 * the card where the app mustn't mention paying elsewhere.
 */
function appVerified(box: VerifiedBox, fees: FeesShown) {
  if (box.state === "waiting" && !showsPaying(fees) && /payment/.test(box.text)) return { ...box, text: NO_FEES.checkPending };
  if (box.state !== "not" || !box.offer) return box;
  return { ...box, offer: { title: box.offer.title, text: box.offer.text, open: box.offer.open, apple: true } };
}

export async function appLookEditor(user: Pick<User, "id" | "timezone">, id: string, fees: FeesShown, asked?: string | null) {
  const e = await lookEditorOf(user, id, asked ?? undefined);
  if (!e) return null;
  const { look, published, tutorial, draft } = e;
  const tz = user.timezone || "UTC";
  const paying = showsPaying(fees);
  const standing = lookStanding(e);
  // Waiting for their card (lib/artist-wait.ts), where the app mustn't mention the card (studio-overview.showsCard): that
  // it isn't on sale yet, without why.
  const noCard = !showsCard(fees) && !!e.wait?.card && !look.removed_at && !look.held_at && !look.hidden_at && !look.unpaid_at;
  const chip = !paying && look.unpaid_at && !look.removed_at && !look.held_at && !look.hidden_at ? "Hidden" : noCard ? "Not on sale yet" : standing.chip;
  const line = !paying && look.unpaid_at && standing.line.includes("paid for")
    ? "Learners can’t find or buy this look."
    : noCard
      ? "Learners can’t find or buy this look yet."
      : standing.line;
  const notices = lookNotices(look, e).filter((n) => paying || n.id !== "unpaid");
  const hints: Record<string, string> = Object.fromEntries(LOOK_KINDS.map((k) => [k.value, k.value === "full" ? DETAILS_WORDS.kind.full : APP_EDITOR.otherKind(k.hint)]));
  const both = DETAILS_WORDS.both(published);
  const verified = published && tutorial && e.badge !== "removed" ? appVerified(await verifiedBoxOf(look, e.badge === "awarded", user.id, tz), fees) : null;

  return {
    id,
    title: look.title,
    standing: { chip, line, tone: standing.trouble ? "trouble" : standing.strong ? "strong" : "plain" },
    view: published && !look.removed_at ? { label: PUBLISH_WORDS.view, path: `/looks/${id}` } : null,
    remove: { label: DELETE_WORDS.label(draft), keep: DELETE_WORDS.keep(draft), question: e.deleteQuestion, confirm: DELETE_WORDS.label(draft) },
    notices,
    fixes: e.fixes.length
      ? {
          title: FIX_WORDS.title(e.toFix),
          toFix: e.toFix,
          items: e.fixes.map((f) => ({
            id: f.id,
            why: FIX_WORDS.why(f),
            ready: f.ready_at ? FIX_WORDS.ready(formatWhen(f.ready_at, tz)) : null,
            due: f.ready_at ? null : { text: FIX_WORDS.due(formatWhen(f.due_at, tz)), at: f.due_at, label: FIX_WORDS.timeLeft },
            ifNot: f.ready_at ? null : FIX_WORDS.ifNot(f),
          })),
          how: e.toFix ? { upload: FIX_WORDS.upload, rest: FIX_WORDS.how } : null,
          // "It's fixed" (components/FixReadyForm.tsx), under what's asked.
          ready: e.toFix ? FIX_READY_WORDS : null,
        }
      : null,
    steps: e.steps.map((s) => ({
      ...s,
      title: STEP_WORDS[s.id as "details" | "photos" | "video" | "captions" | "products" | "publish"].title,
      hint:
        s.id === "details"
          ? APP_EDITOR.details
          : s.id === "photos"
            ? APP_EDITOR.photos
            : s.id === "video"
              ? APP_EDITOR.video(e.span)
              : s.id === "captions"
                ? STEP_WORDS.captions.hint
                : s.id === "products"
                  ? APP_EDITOR.products(tutorial, !!look.sell_live)
                  : null,
    })),
    firstStep: e.firstStep,
    // What each part is as the editor opens it, sent back with its save (lib/studio.ts detailsBase): a save from a
    // screen opened before a change made on the website or another device is refused, not put over it unseen.
    bases: e.bases,
    // On sale as a tutorial, each change asks for the checklist first (components/EditChecklist.tsx): the details only
    // when they'd leave it sold as a tutorial.
    checklist: published ? { tutorial, ...EDIT_CHECKLIST_WORDS, items: tutorialChecklist(look.kind) } : null,
    details: {
      taken: e.taken && !look.removed_at ? APP_EDITOR.taken(e.bookedLive) : null,
      published,
      values: {
        title: look.title === "Untitled look" ? "" : look.title,
        kind: look.kind,
        difficulty: look.difficulty,
        price: look.price_cents ? (look.price_cents / 100).toFixed(2) : "",
        tags: parseJson<string[]>(look.style_tags, []),
        sellTutorial: tutorial,
        sellLive: !!look.sell_live,
        liveMinutes: look.live_minutes,
        livePrice: look.live_price_cents ? (look.live_price_cents / 100).toFixed(2) : "",
      },
      title: { ...DETAILS_WORDS.title, max: LOOK_TITLE_MAX },
      kind: { label: DETAILS_WORDS.kind.label, options: LOOK_KINDS.map((k) => ({ value: k.value, label: k.label, hint: hints[k.value] })) },
      difficulty: DETAILS_WORDS.difficulty,
      // The line under the chips for each number ticked, from none to every one.
      tags: { legend: DETAILS_WORDS.tags.legend, options: STYLE_TAGS, max: LOOK_TAGS_MAX, counts: STYLE_TAGS.map((_, n) => pickUpToWords(n, LOOK_TAGS_MAX)).concat(pickUpToWords(STYLE_TAGS.length, LOOK_TAGS_MAX)) },
      teach: DETAILS_WORDS.teach,
      tutorial: DETAILS_WORDS.tutorial,
      live: {
        title: DETAILS_WORDS.live.title,
        hint: DETAILS_WORDS.live.hint,
        length: {
          label: DETAILS_WORDS.live.length.label,
          hint: DETAILS_WORDS.live.length.hint,
          options: LIVE_LENGTHS.map((m) => ({ value: m, label: lengthWords(m) })),
          gone: look.live_minutes && !(LIVE_LENGTHS as readonly number[]).includes(look.live_minutes) ? { value: look.live_minutes, label: DETAILS_WORDS.live.length.gone(lengthWords(look.live_minutes)) } : null,
        },
        price: DETAILS_WORDS.live.price,
        // Live sessions off: a look taught live can be booked once they're on (the Availability page).
        off: e.liveOn ? null : DETAILS_WORDS.live.off,
      },
      price: PRICE_WORDS,
      both: paying ? both : { text: NO_FEES.bothNote, link: null, href: null },
      // Taught live with requests waiting: unticking live declines them, said before it's saved.
      stop: published && look.sell_live && e.waiting ? stopWords(e.waiting) : null,
      save: DETAILS_WORDS.save,
    },
    photos: {
      before: { url: mediaUrl(look.photo_before), ...LOOK_PHOTOS.before },
      front: { url: mediaUrl(look.photo_front), ...LOOK_PHOTOS.front },
      words: {
        added: PHOTO_STATE_WORDS.added,
        none: PHOTO_STATE_WORDS.none,
        preparing: PHOTO_STATE_WORDS.preparing,
        waitingChecklist: PHOTO_STATE_WORDS.waitingChecklist,
        uploading: PHOTO_STATE_WORDS.uploading,
        notSaved: PHOTO_STATE_WORDS.notSaved,
        failed: PHOTO_STATE_WORDS.failed,
        cantOpen: PHOTO_STATE_WORDS.cantOpen,
        save: PHOTO_STATE_WORDS.save,
        take: PHOTO_STATE_WORDS.take(false),
        retake: PHOTO_STATE_WORDS.take(true),
        upload: PHOTO_STATE_WORDS.upload(false),
        uploadNew: PHOTO_STATE_WORDS.upload(true),
      },
    },
    products: {
      items: e.products.map((p) => {
        const chapter = p.chapter_id ? e.chapters.find((c) => c.id === p.chapter_id) : undefined;
        // A link the checker couldn't match is to double-check, as on the site (the user, 2027-01-01; affiliate.ts).
        const status = toDoubleCheck(p) ? PRODUCT_DOUBLE_CHECK : PRODUCT_STATUS[p.verify_status];
        return {
          id: p.id,
          about: `${p.category}${chapter ? `, at ${videoTime(chapter.start_sec)} (${chapter.title})` : ""}`,
          brand: p.brand,
          name: p.name,
          shade: p.shade,
          shadeHex: p.shade_hex,
          status: { label: status.label, tone: status.tone },
          detail:
            p.verify_status === "verified"
              ? p.verify_detail?.includes(AFFILIATE_NOTE_MARK) ? AFFILIATE_REMOVED_NOTE.trim() : null
              : p.verify_status === "pending"
                ? null
                : p.verify_detail,
          check: p.verify_status === "verified" ? null : p.verify_status === "pending" ? PRODUCT_WORDS.checkNow : PRODUCT_WORDS.checkAgain,
          remove: { label: PRODUCT_WORDS.remove, a11y: PRODUCT_WORDS.removeLabel(p.brand, p.name) },
        };
      }),
      form: {
        heading: PRODUCT_WORDS.heading,
        category: { ...PRODUCT_WORDS.category, options: PRODUCT_CATEGORIES },
        brand: PRODUCT_WORDS.brand,
        shade: PRODUCT_WORDS.shade,
        name: PRODUCT_WORDS.name,
        step: { ...PRODUCT_WORDS.step, options: e.chapters.map((c) => ({ id: c.id, label: `${videoTime(c.start_sec)} ${c.title}` })) },
        url: { ...PRODUCT_WORDS.url, hint: APP_EDITOR.productLink },
        add: PRODUCT_WORDS.add,
        adding: PRODUCT_WORDS.adding,
        removeAct: "Remove product",
      },
    },
    publish: {
      state: published ? "published" : look.removed_at ? "removed" : "unpublished",
      heading: published ? PUBLISH_WORDS.published : look.removed_at ? PUBLISH_WORDS.removed.title : e.problems.length ? PUBLISH_WORDS.before : PUBLISH_WORDS.ready,
      removed: look.removed_at && !published ? PUBLISH_WORDS.removed.body : null,
      problems: published || look.removed_at ? [] : e.problems.map((p) => {
        const text = appLine(p, fees);
        // The card's line keeps its way to the Payouts page (from the app in the US and Canada: on blurbule.com, logged
        // in); a line said without fees has nowhere to go.
        // The room line keeps its way to the Looks tab, where the app sells room (/studio/looks?spot=1).
        return { text, to: text === NO_FEES.publish ? null : problemTarget(p, CHECKLIST_PROBLEM, CHAPTERS_PROBLEM) };
      }),
      // The site's warning for links the checker couldn't match: it doesn't stop publishing (the user, 2027-01-01).
      doubleCheck: published || look.removed_at || !e.doubleCheck.length ? null : { ...PUBLISH_WORDS.doubleCheck(e.doubleCheck), to: { step: "products" } },
      button: PUBLISH_WORDS.publish,
      busy: PUBLISH_WORDS.publishing,
      verified,
      otherDraft: published && e.otherDraft ? { id: e.otherDraft.id, title: e.otherDraft.title, ...PUBLISH_WORDS.otherDraft } : null,
      unpublish:
        published && !e.otherDraft
          ? {
              label: UNPUBLISH_WORDS.unpublish,
              keep: UNPUBLISH_WORDS.keep,
              // Requests waiting, or sessions confirmed: it says what happens to them first, and takes a second tap.
              ask: e.waiting || e.confirmed ? { text: UNPUBLISH_WORDS.requests(e.waiting) + UNPUBLISH_WORDS.sessions(e.confirmed), button: e.waiting ? UNPUBLISH_WORDS.andDecline : UNPUBLISH_WORDS.unpublish } : null,
            }
          : null,
    },
    // Where the tutorial's video stands (its upload, timestamps and captions are their own answers).
    video: tutorial ? appVideo(e) : null,
  };
}

/**
 * Words with something to fill in, sent as templates: the site's own words with "{name}" where the app puts the value
 * (a sentence made by a function in lib/look-editor-words.ts, called with the placeholder itself).
 */
const slot = (name: string) => `{${name}}` as unknown as number & string;

type Editor = NonNullable<Awaited<ReturnType<typeof lookEditorOf>>>;

/**
 * The video step, as the site's (StudioForms VideoUploader, ChapterEditor and the video's checklist): uploading a video
 * in pieces straight to storage (api/uploads), how far its making ready has got (api/looks/[id]/video), the checklist
 * asked before a new video of a look on sale or off sale until fixed, the checklist for the video as it is now, and its
 * timestamps. The video itself plays from a play pass (api/app/looks/[id]/play), as a buyer's does.
 */
function appVideo(e: Editor) {
  const { look } = e;
  const has = !!look.video_file;
  const fixing = !!look.held_at || e.fixes.length > 0;
  const W = VIDEO_WORDS;
  return {
    has,
    processing: e.video.processing,
    failed: e.video.failed,
    pick: W.pick,
    cancel: W.cancel,
    hint: APP_EDITOR.videoHint,
    // Who gets which video: shown once a new video is picked to replace the one there (LookVideoStep).
    replaced: has ? APP_EDITOR.videoReplaced(fixing) : null,
    ready: { plain: W.ready(null), percent: W.ready(slot("percent")) },
    readyHint: APP_EDITOR.videoReady(has),
    failedTitle: W.failedTitle,
    failedKept: has ? W.failedKept.trim() : null,
    unfinished: { stoppedAt: W.unfinished.stoppedAt(slot("name"), slot("percent")), startOver: W.unfinished.startOver },
    tickFirst: e.tickFirst
      ? {
          title: W.tickFirst.title,
          body: e.tickFirst === "held" ? W.tickFirst.held : W.tickFirst.published,
          legend: W.tickFirst.legend,
          choose: W.tickFirst.choose,
          notNow: W.tickFirst.notNow,
          tickEach: W.tickFirst.tickEach,
          items: tutorialChecklist(look.kind),
        }
      : null,
    progressLabel: W.progressLabel,
    offline: W.offline,
    errors: {
      tooLarge: W.tooLarge,
      tooLong: W.tooLong(slot("minutes")),
      couldntStart: W.couldntStart,
      stoppedAgain: W.stoppedAgain,
      stoppedConnection: W.stoppedConnection,
      stoppedCarryOn: W.stoppedCarryOn,
    },
    limits: { bytes: VIDEO_LIMITS.uploadBytes, seconds: VIDEO_LIMITS.seconds, graceSeconds: LENGTH_GRACE_SECONDS },
    // The video as it is now, ticked off: to publish it, or for a look on sale since before checklists began. A draft's
    // is also asked on the way from this step to a later one, and can be ticked while its video is still being made
    // ready, as on the site (components/VideoCheckFirst.tsx; the user, 2027-01-01: "should pop up before going to
    // number 4 on the steps"): beforeNext, with Not now to go on without ticking.
    check:
      e.askTick || e.tickBeforeNext
        ? {
            id: "video-checklist",
            title: VIDEO_CHECK_WORDS.title,
            body: VIDEO_CHECK_WORDS.body(e.published, e.onSale),
            legend: VIDEO_CHECK_WORDS.legend,
            confirm: VIDEO_CHECK_WORDS.confirm,
            saving: VIDEO_CHECK_WORDS.saving,
            items: tutorialChecklist(look.kind),
            beforeNext: e.tickBeforeNext,
            notNow: VIDEO_CHECK_WORDS.notNow,
            tickEach: VIDEO_CHECK_WORDS.tickEach,
          }
        : null,
    chapters:
      has && e.stored
        ? {
            rows: e.chapters.map((c) => ({ id: c.id, start: c.start_sec, title: c.title })),
            // The video they're for: a new one starts the timestamps editor afresh, as the site's does.
            video: look.video_file,
            seconds: look.video_seconds,
            toCheck: !!e.checkChapters,
            max: CHAPTER_TITLE_MAX,
            minGap: MIN_CHAPTER_GAP,
            words: {
              title: CHAPTER_WORDS.title,
              hint: APP_EDITOR.chapters,
              check: e.checkChapters ? { id: "chapters-check", ...CHAPTER_WORDS.check } : null,
              startsAt: CHAPTER_WORDS.startsAt,
              step: CHAPTER_WORDS.step(slot("n")),
              playing: CHAPTER_WORDS.playing,
              count: CHAPTER_WORDS.count(slot("n"), CHAPTER_TITLE_MAX),
              placeholder: { first: CHAPTER_WORDS.placeholder(true), other: CHAPTER_WORDS.placeholder(false) },
              first: CHAPTER_WORDS.first,
              playFrom: CHAPTER_WORDS.playFrom,
              playLabel: CHAPTER_WORDS.playLabel(slot("n"), slot("time")),
              startAt: CHAPTER_WORDS.startAt(slot("time")),
              startAtLabel: CHAPTER_WORDS.startAtLabel(slot("n"), slot("time")),
              remove: CHAPTER_WORDS.remove,
              removeLabel: CHAPTER_WORDS.removeLabel(slot("n")),
              add: { first: CHAPTER_WORDS.add(null), at: CHAPTER_WORDS.add(slot("time")) },
              save: CHAPTER_WORDS.save,
              saving: CHAPTER_WORDS.saving,
              undo: CHAPTER_WORDS.undo,
              errors: {
                name: CHAPTER_WORDS.errors.name,
                time: CHAPTER_WORDS.errors.time,
                pastEnd: CHAPTER_WORDS.errors.pastEnd(slot("end")),
                tooClose: CHAPTER_WORDS.errors.tooClose(MIN_CHAPTER_GAP),
              },
            },
          }
        : null,
    // The captions (components/TranscriptEditor.tsx). The app drafts them with the phone's own speech-to-text, from the
    // video's sound on its own (an MP3, only for its owner), which a video has once it's ready to watch: until then the
    // step shows how the video stands. Saved lines come as the site keeps them, with the video they were made from.
    captions: {
      sound: has && e.stored?.soundOnly ? e.stored.soundUrl : null,
      video: look.video_file,
      saved: e.transcript?.lines?.length ? e.transcript.lines.map((l) => ({ start: l.start, end: l.end, text: l.text })) : null,
      savedForOldVideo: !!e.transcript?.lines?.length && e.transcript.video !== look.video_file,
      max: TRANSCRIPT_LINE_MAX,
      words: {
        draft: CAPTION_WORDS.draft,
        hint: CAPTION_WORDS.app.hint,
        reading: CAPTION_WORDS.reading(slot("percent")),
        loading: CAPTION_WORDS.app.loading(slot("percent")),
        writing: CAPTION_WORDS.writing(slot("done"), slot("total")),
        progressLabel: CAPTION_WORDS.progressLabel,
        keepOpen: CAPTION_WORDS.app.keepOpen,
        stop: CAPTION_WORDS.stop,
        check: CAPTION_WORDS.check,
        linesLabel: CAPTION_WORDS.linesLabel,
        play: CAPTION_WORDS.play(slot("time")),
        stopPlaying: CAPTION_WORDS.stopPlaying,
        line: CAPTION_WORDS.line(slot("time")),
        remove: CAPTION_WORDS.remove,
        removeLabel: CAPTION_WORDS.removeLabel(slot("time")),
        save: CAPTION_WORDS.save,
        saving: CAPTION_WORDS.saving,
        undo: CAPTION_WORDS.undo,
        again: CAPTION_WORDS.again,
        againAsk: CAPTION_WORDS.againAsk,
        keep: CAPTION_WORDS.keep,
        delete: CAPTION_WORDS.delete,
        oldVideo: CAPTION_WORDS.oldVideo,
        restored: CAPTION_WORDS.restored,
        noVideo: CAPTION_WORDS.noVideo,
        needsNewer: CAPTION_WORDS.app.needsNewer(slot("system")),
        cannot: CAPTION_WORDS.app.cannot,
        errors: { noSound: CAPTION_WORDS.errors.noSound, unreadable: CAPTION_WORDS.errors.unreadable, failed: CAPTION_WORDS.errors.failed },
      },
    },
  };
}
