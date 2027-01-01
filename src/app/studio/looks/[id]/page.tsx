import Link from "next/link";
import { waitCta, waitHref, waitYou } from "@/lib/artist-wait";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireArtist } from "@/lib/artist-gate";
import { IN_APP_BUY, openedByApp } from "@/lib/auth";
import { STYLE_TAGS, PRODUCT_CATEGORIES, type Look, type LookProduct } from "@/lib/queries";
import { parseJson } from "@/lib/db";
import { LOOK_KINDS } from "@/lib/look-kinds";
import { verifiedBoxOf } from "@/lib/look-verified";
import { CheckAgainForm, CheckOfferForm } from "@/components/LookCheckForms";
import { AFFILIATE_NOTE_MARK, AFFILIATE_REMOVED_NOTE, toDoubleCheck } from "@/lib/affiliate";
import { mediaUrl } from "@/lib/media";
import { deleteProduct, recheckProduct, deleteLook } from "@/app/actions/studio";
import { LookDetailsForm, LookPhotos, VideoUploader, ProductForm, PublishForm } from "@/components/StudioForms";
import { ProductActions } from "@/components/ProductActions";
import { ChapterEditor } from "@/components/ChapterEditor";
import { TranscriptEditor } from "@/components/TranscriptEditor";
import { TutorialChecklistForm } from "@/components/Checklists";
import { EditChecklist } from "@/components/EditChecklist";
import { UnpublishLook } from "@/components/UnpublishLook";
import { videoTime } from "@/lib/video";
import { CheckCircle } from "@/components/icons";
import { BackLink, PageSkeleton, Swatch, VerifiedBadge, formatWhen } from "@/components/ui";
import { Countdown } from "@/components/Countdown";
import { FixReadyForm } from "@/components/FixReadyForm";
import { LookSteps } from "@/components/LookSteps";
import { VideoCheckFirst } from "@/components/VideoCheckFirst";
import { ConfirmDelete } from "@/components/ConfirmDelete";
import { lookEditorOf, lookStanding } from "@/lib/look-editor";
import { DELETE_WORDS, FIX_WORDS, PRODUCT_DOUBLE_CHECK, PRODUCT_STATUS, PRODUCT_WORDS, PUBLISH_WORDS, STEP_WORDS, VIDEO_CHECK_WORDS, lookNotices, type LookNotice } from "@/lib/look-editor-words";

export const metadata = { title: "Edit look" };

// A link that's through has a green tick (the user, 2026-12-15), and learners see the same tick by it. One the store
// wouldn't let us open, and whose words didn't name the product, waits for our team (lib/affiliate.ts); the look can be
// published meanwhile, and learners see the product and its link (the user, 2026-12-17: "Keep unverified products
// visible").
const TONE_CLASS = { good: "bg-sage-soft text-sage", plain: "", wait: "bg-amber-soft text-amber", bad: "bg-danger-soft text-danger" } as const;
const STATUS = Object.fromEntries(
  Object.entries(PRODUCT_STATUS).map(([k, v]) => [k, { label: v.label, cls: TONE_CLASS[v.tone] }]),
) as Record<LookProduct["verify_status"], { label: string; cls: string }>;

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

const NOTICE_CLASS = { error: "notice notice-error", info: "notice notice-info", warn: "notice notice-warn" } as const;

/** A notice at the top of the editor (lib/look-editor-words.ts lookNotices), its links in place. */
function EditorNotice({ n }: { n: LookNotice }) {
  return (
    <div className={`${NOTICE_CLASS[n.tone]} mt-5`} role="note">
      <p className="font-semibold">{n.title}</p>
      {n.note && <p className="mt-1">{n.note}</p>}
      <p className={n.small ? "mt-2 text-small" : "mt-1"}>
        {n.body.map((part, i) =>
          "text" in part ? (
            part.text
          ) : part.href.startsWith("#") ? (
            <a key={i} href={part.href} className="link font-semibold">
              {part.link}
            </a>
          ) : (
            <Link key={i} href={part.href} className="link font-semibold">
              {part.link}
            </Link>
          ),
        )}
      </p>
    </div>
  );
}

/**
 * Where the Verified badge stands for a published tutorial, in its publishing card: awarded, and by whom; or not yet,
 * with our team's check offered (the user, 2026-12-17: the look verification, now $1.99, and "Sleekly let artists know that
 * the verification badge puts more confidence in learners to purchase their look"; lib/look-checks.ts): its price line
 * by line, waiting for our team, or what to change and a free check again.
 */
async function VerifiedBox({ look, awarded, userId, tz, offer, inApp }: { look: Look; awarded: boolean; userId: string; tz: string; offer?: boolean; inApp: boolean }) {
  const box = await verifiedBoxOf(look, awarded, userId, tz, offer);
  if (box.state === "awarded") {
    return (
      <>
        <VerifiedBadge />
        <p className="mt-2 text-small text-ink-2">{box.text}</p>
      </>
    );
  }
  if (box.state === "waiting") {
    return (
      <p className="text-small text-ink-2">
        <span className="font-semibold text-ink">{box.lead}</span> {box.text}
      </p>
    );
  }
  if (box.state === "changes") {
    return (
      <>
        <p className="text-small font-semibold text-ink">{box.title}</p>
        <p className="mt-1 text-small text-ink-2">{box.checked}</p>
        {box.missed.length > 0 && (
          <ul role="list" className="mt-2 flex list-disc flex-col gap-1 pl-5 text-small text-ink">
            {box.missed.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        )}
        {box.note && <p className="mt-2 text-small text-ink">{box.note}</p>}
        <p className="mt-3 mb-3 text-small text-ink-2">{box.again}</p>
        <CheckAgainForm lookId={look.id} />
      </>
    );
  }
  const o = box.offer;
  return (
    <>
      <p className="text-small text-ink-2">
        <span className="font-semibold text-ink">{box.lead}</span> {box.text}
      </p>
      {o && (
        <details className="group mt-4 rounded-[16px] bg-paper-2 px-4 py-3" open={o.open || undefined}>
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-small font-semibold text-ink [&::-webkit-details-marker]:hidden">
            {o.title}
            <span aria-hidden="true" className="text-ink-3 transition-transform group-open:rotate-180">
              ▾
            </span>
          </summary>
          <div className="pt-1 pb-2">
            <p className="text-small text-ink-2">{o.text}</p>
            <div className="mt-4">
              {inApp ? (
                // Opened inside the iPhone app: our team's check is bought there through Apple (auth.openedByApp).
                <p className="notice notice-info">{IN_APP_BUY}</p>
              ) : o.card.kind === "ready" ? (
                <CheckOfferForm lookId={look.id} quote={o.card.quote} last4={o.card.last4} agree={o.card.agree} />
              ) : (
                <>
                  <p className="text-small text-ink-2">{o.card.text}</p>
                  <Link href={o.card.href} className="btn btn-secondary mt-3 w-full">
                    {o.card.button}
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
  // Whether the page was opened inside the iPhone app is read here, with the rest of the request, and handed to the
  // Verified box: read in the box as it streamed in, it could come after the page was sent, where Next.js refuses it.
  const inApp = await openedByApp();
  const editor = await lookEditorOf(user, id, asked);
  if (!editor) notFound();
  const {
    look, chapters, products, transcript, stored, problems, doubleCheck, video, taken, bookedLive, published, draft, onSale, tutorial, wait,
    checkChapters, span, badge, liveOn, waiting, confirmed, deleteQuestion, otherDraft, fixes, toFix, askTick, tickFirst, tickBeforeNext, steps, firstStep,
    bases,
  } = editor;
  const standing = lookStanding(editor);
  const notices = lookNotices(look, { published, askTick, checkChapters, onSale });

  // The steps a product can be tied to, as the Products step's forms list them (adding one, and changing one).
  const productChapters = chapters.map((c) => ({ id: c.id, label: `${videoTime(c.start_sec)} ${c.title}` }));
  return (
    <div className="container-page max-w-[60rem] pt-6 pb-16 md:pt-10">
      <div className="min-w-0">
        {/* On sale as a tutorial: each change asks for the checklist before it's saved (the user, 2026-12-15). */}
        <EditChecklist on={published} tutorial={tutorial} kind={look.kind}>
        <header className="pb-8">
          <BackLink href="/studio/looks">All looks</BackLink>
          <h1 className="display display-2 text-ink">{look.title}</h1>
          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-ink-2">
            <span className={standing.trouble ? "chip bg-danger-soft text-danger" : standing.strong ? "chip chip-strong" : "chip"}>
              {standing.chip}
            </span>
            {standing.line}
            {published && !look.removed_at && (
              // A finger-sized target on a phone (44px), as the dashboard's links (design review, 2026-12-19).
              // The look as learners see it, inside the Artist studio, so its header stays (the user, 2027-01-01: "should
              // be consistent across the portal view"; studio/looks/[id]/view).
              <Link href={`/studio/looks/${id}/view`} className="link inline-flex min-h-11 items-center font-semibold">
                {PUBLISH_WORDS.view}
              </Link>
            )}
            <ConfirmDelete
              action={deleteLook.bind(null, id)}
              label={DELETE_WORDS.label(draft)}
              keep={DELETE_WORDS.keep(draft)}
              question={deleteQuestion}
              confirm={DELETE_WORDS.label(draft)}
            />
          </div>
          {notices.filter((n) => n.tone === "error").map((n) => (
            <EditorNotice key={n.id} n={n} />
          ))}
          {/* A fix our team asked for: what's wrong, the time left, and the way to say it's done (the user, 2026-12-12). */}
          {fixes.length > 0 && (
            <section aria-labelledby="fix-h" className="mt-5 scroll-mt-24 rounded-[20px] border-2 border-amber bg-white p-5 md:p-6">
              <h2 id="fix-h" className="text-title font-semibold text-ink">
                {FIX_WORDS.title(toFix)}
              </h2>
              <ul role="list" className="mt-3 flex flex-col gap-4">
                {fixes.map((f) => (
                  <li key={f.id} className="max-w-[44rem] text-ink-2">
                    <p>{FIX_WORDS.why(f)}</p>
                    {f.ready_at ? (
                      <p className="mt-1 text-small">{FIX_WORDS.ready(formatWhen(f.ready_at, user.timezone))}</p>
                    ) : (
                      <>
                        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-small font-semibold text-ink">
                          {FIX_WORDS.due(formatWhen(f.due_at, user.timezone))}
                          <Countdown until={f.due_at} label={FIX_WORDS.timeLeft} />
                        </p>
                        <p className="mt-1 text-small">{FIX_WORDS.ifNot(f)}</p>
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
                        {FIX_WORDS.upload}
                      </a>
                    ) : (
                      FIX_WORDS.upload
                    )}
                    {FIX_WORDS.how}
                  </p>
                  <FixReadyForm lookId={id} />
                </>
              )}
            </section>
          )}
          {notices.filter((n) => n.tone !== "error").map((n) => (
            <EditorNotice key={n.id} n={n} />
          ))}
        </header>

        <LookSteps steps={steps} initial={firstStep} published={published}>
        <Step title={STEP_WORDS.details.title} hint={STEP_WORDS.details.hint}>
          {/* Only here, on the step whose changes it's about, in one line (design review 2026-12-19, #38; the user: "yes"). */}
          {taken && !look.removed_at ? (
            <p className="notice notice-info mb-5 text-small" role="note">
              {STEP_WORDS.taken(bookedLive)}
            </p>
          ) : null}
          <LookDetailsForm
            inSteps
            lookId={id}
            base={bases.details}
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
          title={STEP_WORDS.photos.title}
          // Your whole face in both, for every kind of look (the user, 2026-12-20: "full face for everything as it has to be
          // seen in context").
          hint={STEP_WORDS.photos.hint}
        >
          <LookPhotos
            lookId={id}
            before={mediaUrl(look.photo_before)}
            after={mediaUrl(look.photo_front)}
          />
        </Step>

        {tutorial && (
        <Step
          title={STEP_WORDS.video.title}
          hint={STEP_WORDS.video.hint(span)}
        >
          {stored ? (
            <ChapterEditor
              key={look.video_file}
              lookId={id}
              base={bases.chapters}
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
          {/* A draft's video can be ticked off while it's made ready too (lib/checklists.ts tickTutorial). */}
          {(askTick || tickBeforeNext) && (
            <div id="video-checklist" className="mt-10 scroll-mt-24 rounded-[20px] border border-line p-5 md:p-6">
              <h3 className="text-title font-semibold text-ink">{VIDEO_CHECK_WORDS.title}</h3>
              <p className="mt-1 mb-5 max-w-[36rem] text-small text-ink-2">{VIDEO_CHECK_WORDS.body(published, onSale)}</p>
              <TutorialChecklistForm lookId={id} kind={look.kind} />
            </div>
          )}
          <VideoCheckFirst lookId={id} kind={look.kind} ask={tickBeforeNext} />
        </Step>
        )}

        {tutorial && (
        <Step
          title={STEP_WORDS.captions.title}
          hint={STEP_WORDS.captions.hint}
        >
          <TranscriptEditor
            key={look.video_file ?? "none"}
            lookId={id}
            base={bases.captions}
            videoId={look.video_file}
            soundUrl={stored?.soundUrl ?? null}
            soundOnly={!!stored?.soundOnly}
            saved={transcript?.lines?.length ? transcript.lines : null}
            savedForOldVideo={!!transcript?.lines?.length && transcript.video !== look.video_file}
          />
        </Step>
        )}

        <Step
          title={STEP_WORDS.products.title}
          hint={STEP_WORDS.products.hint(tutorial, !!look.sell_live)}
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
                        {/* A link the checker couldn't match is to double-check, in amber, not a fault in red (the user,
                            2027-01-01): it doesn't stop publishing, and learners see it. */}
                        <span className={`chip shrink-0 ${toDoubleCheck(p) ? TONE_CLASS[PRODUCT_DOUBLE_CHECK.tone] : STATUS[p.verify_status].cls}`}>
                          {p.verify_status === "verified" && <CheckCircle className="size-4 shrink-0" />}
                          {toDoubleCheck(p) ? PRODUCT_DOUBLE_CHECK.label : STATUS[p.verify_status].label}
                        </span>
                      </div>
                      {detail && <p className="text-label text-ink-2">{detail}</p>}
                      <ProductActions
                        lookId={id}
                        product={{ id: p.id, category: p.category, brand: p.brand, name: p.name, shade: p.shade ?? "", url: p.submitted_url, chapterId: p.chapter_id }}
                        chapters={productChapters}
                        categories={PRODUCT_CATEGORIES}
                        recheck={p.verify_status !== "verified" ? { action: recheckProduct.bind(null, id, p.id), label: p.verify_status === "pending" ? PRODUCT_WORDS.checkNow : PRODUCT_WORDS.checkAgain } : null}
                        remove={deleteProduct.bind(null, id, p.id)}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <h3 className="mb-4 text-title font-semibold text-ink">{PRODUCT_WORDS.heading}</h3>
          <ProductForm
            lookId={id}
            categories={PRODUCT_CATEGORIES}
            chapters={productChapters}
          />
        </Step>

        {/* Publishing, and deleting: once the steps before it are done (the user, 2026-12-18). */}
        <Step title={STEP_WORDS.publish.title}>
        <div className="card max-w-[36rem] p-6">
          {published ? (
            <div className="flex flex-col gap-4">
              {/* Just the state: sales and how it's taught are on the studio's other pages (the user, 2026-12-15). */}
              <p className="flex items-center gap-2 font-semibold text-sage">
                <CheckCircle className="size-5" />
                {PUBLISH_WORDS.published}
              </p>
              {/* Published while their card or tax information isn't in: it waits for it, and the way there (the user,
                  2026-12-31; lib/artist-wait.ts). In a page the iPhone app opened, the words only. */}
              {wait && (
                <>
                  <p className="-mt-2 text-small text-ink-2">Learners will see it once you {waitYou(wait)}.</p>
                  {!inApp && (
                    <Link href={waitHref(wait)} className="btn btn-primary">
                      {waitCta(wait)}
                    </Link>
                  )}
                </>
              )}
              {/* The Verified badge (the user, 2026-12-15: video tutorials only, earned by a completed checklist; lib/badge.ts),
                  or by our team's check, which the artist can pay for (2026-12-17). Nothing is said when our team has
                  taken it off this video. */}
              {tutorial && badge !== "removed" && (
                <div id="verified" className="scroll-mt-28 border-t border-line pt-4">
                  <VerifiedBox look={look} awarded={badge === "awarded"} userId={user.id} tz={user.timezone} offer={offer} inApp={inApp} />
                </div>
              )}
              <Link href={`/studio/looks/${id}/view`} className="btn btn-secondary">
                {PUBLISH_WORDS.view}
              </Link>
              {otherDraft ? (
                <p className="text-small text-ink-2">
                  {PUBLISH_WORDS.otherDraft.before}
                  <Link href={`/studio/looks/${otherDraft.id}`} className="link">
                    “{otherDraft.title}”
                  </Link>
                  {PUBLISH_WORDS.otherDraft.after}
                </p>
              ) : (
                <UnpublishLook lookId={id} waiting={waiting} confirmed={confirmed} />
              )}
            </div>
          ) : look.removed_at ? (
            <>
              <h3 className="text-title mb-3 font-semibold text-ink">{PUBLISH_WORDS.removed.title}</h3>
              <p className="text-small text-ink-2">{PUBLISH_WORDS.removed.body}</p>
            </>
          ) : (
            <>
              <h3 className="text-title mb-4 font-semibold text-ink">{problems.length ? PUBLISH_WORDS.before : PUBLISH_WORDS.ready}</h3>
              <PublishForm lookId={id} problems={problems} doubleCheck={doubleCheck} />
            </>
          )}
        </div>
        {/* Any look can be deleted (the user, 2026-12-15: "they can delete it but people that already bought it keep it
            (records of it remains)"): one bought or booked stays for those learners, and stops counting towards the
            artist's looks (lib/look-spots.ts). */}
        <div className="mt-8 border-t border-line pt-6">
          <ConfirmDelete
            action={deleteLook.bind(null, id)}
            label={DELETE_WORDS.label(draft)}
            keep={DELETE_WORDS.keep(draft)}
            question={deleteQuestion}
            confirm={DELETE_WORDS.label(draft)}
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
