import Link from "next/link";
import { Suspense } from "react";
import { after } from "next/server";
import { notFound } from "next/navigation";
import { requireArtist } from "@/lib/artist-gate";
import { one, parseJson } from "@/lib/db";
import { getLook, getChapters, getProducts, STYLE_TAGS, PRODUCT_CATEGORIES, type LookProduct, type TranscriptLine } from "@/lib/queries";
import { LOOK_KINDS } from "@/lib/look-kinds";
import { publishProblems } from "@/lib/studio";
import { videoJobState } from "@/lib/video-jobs";
import { tutorialChecked } from "@/lib/checklists";
import { verifyStoredProduct, staleProductIds } from "@/lib/affiliate";
import { mediaUrl } from "@/lib/media";
import { videoSource } from "@/lib/files";
import { deleteProduct, recheckProduct, unpublishLook, deleteLook } from "@/app/actions/studio";
import { LookDetailsForm, LookPhotos, VideoUploader, ProductForm, PublishForm } from "@/components/StudioForms";
import { ChapterEditor } from "@/components/ChapterEditor";
import { TranscriptEditor } from "@/components/TranscriptEditor";
import { TutorialChecklistForm } from "@/components/Checklists";
import { videoTime } from "@/lib/video";
import { formatUsd } from "@/lib/money";
import { CheckCircle } from "@/components/icons";
import { BackLink, PageSkeleton, Swatch, VerifiedBadge } from "@/components/ui";

export const metadata = { title: "Edit look" };

const STATUS: Record<LookProduct["verify_status"], { label: string; cls: string }> = {
  verified: { label: "Verified", cls: "bg-sage-soft text-sage" },
  pending: { label: "Not checked yet", cls: "" },
  unreachable: { label: "Couldn't check yet", cls: "bg-amber-soft text-amber" },
  mismatch: { label: "Doesn't match", cls: "bg-danger-soft text-danger" },
  not_found: { label: "Page not found", cls: "bg-danger-soft text-danger" },
  rejected: { label: "Link not allowed", cls: "bg-danger-soft text-danger" },
};

/** One stage of making a look. The stages are done in order, so they are numbered, the same way as on the home page. */
function Section({ n, title, hint, children }: { n: number; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={`s${n}`} className="grid gap-x-8 gap-y-3 border-t border-line pt-8 pb-12 md:grid-cols-[48px_minmax(0,1fr)] md:pt-10 md:pb-14">
      <span aria-hidden className="display text-[40px] leading-none text-rose-700 tabular-nums md:text-[44px]">
        {n}
      </span>
      <div className="min-w-0">
        <h2 id={`s${n}`} className="display display-4 text-ink">
          <span className="sr-only">{n}. </span>
          {title}
        </h2>
        {hint && <p className="mt-2 max-w-[40rem] text-small text-ink-2">{hint}</p>}
        <div className="mt-6">{children}</div>
      </div>
    </section>
  );
}

/**
 * Deleting takes two taps and works without JavaScript: the first opens the question in place, the second deletes.
 * The first button turns into the way back, so changing your mind is one tap too.
 */
function ConfirmDelete({ action, label, keep, question, confirm }: { action: (formData: FormData) => void | Promise<void>; label: string; keep: string; question: string; confirm: string }) {
  return (
    <details className="group open:basis-full">
      <summary className="btn btn-ghost btn-sm list-none text-danger group-open:text-rose-700 [&::-webkit-details-marker]:hidden">
        <span className="group-open:hidden">{label}</span>
        <span className="hidden group-open:inline">{keep}</span>
      </summary>
      <div className="mt-2 ml-3.5 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-[16px] bg-danger-soft px-4 py-3">
        <p className="text-small text-ink">{question}</p>
        <form action={action}>
          <button className="btn btn-danger btn-sm">{confirm}</button>
        </form>
      </div>
    </details>
  );
}

async function Editor({ params }: { params: PageProps<"/studio/looks/[id]">["params"] }) {
  const { id } = await params;
  const user = await requireArtist(`/studio/looks/${id}`);
  const look = await getLook(id);
  if (!look || look.expert_id !== user.id) notFound();
  const chapters = await getChapters(id);
  const products = await getProducts(id);
  const transcript = parseJson<{ video?: string; lines?: TranscriptLine[] } | null>(look.transcript, null);
  const stored = await videoSource(look.video_file);
  const problems = await publishProblems(id);
  const video = await videoJobState(id);
  const sold = (await one<{ n: number }>("SELECT COUNT(*) AS n FROM purchases WHERE look_id = ?", id))!.n;
  const published = look.status === "published";
  // How it's taught (the user, 2026-12-12): the video, its checklist and captions are only for a tutorial.
  const tutorial = !!look.sell_tutorial;
  const liveOn = !!await one("SELECT 1 FROM expert_profiles WHERE user_id = ? AND live_enabled = 1", user.id);
  // The checklist for the video as it is now: to publish the look, or for a look on sale since before checklists began.
  // A look on sale, or off sale until it's fixed, ticks it before each new video instead (VideoUploader).
  const askTick = !!look.video_file && !video.processing && !look.held_at && !look.removed_at && !await tutorialChecked(id, look.video_file);
  const tickFirst = look.removed_at ? null : look.held_at ? "held" : published ? "published" : null;

  // Links the store blocked earlier are re-checked in the background (at most every 6 hours).
  const stale = await staleProductIds(id);
  if (stale.length) after(async () => { for (const pid of stale) await verifyStoredProduct(pid); });

  return (
    <div className="container-page grid gap-10 pt-6 md:pt-10 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-16">
      <div className="min-w-0">
        <header className="pb-10">
          <BackLink href="/studio/looks">All looks</BackLink>
          <h1 className="display display-2 text-ink">{look.title}</h1>
          <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-ink-2">
            <span className={look.removed_at || look.held_at ? "chip bg-danger-soft text-danger" : published ? "chip chip-strong" : "chip"}>
              {look.removed_at ? "Taken down" : look.held_at ? "Off sale until fixed" : published ? "Published" : "Draft"}
            </span>
            {look.removed_at || look.held_at
              ? "Learners can’t find or buy this look."
              : published
                ? "Matched learners can find and buy this look."
                : "Only you can see this look until you publish it."}
          </p>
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
                  ? "Thanks for the new video. Our team is checking it, and the look goes back on sale once it’s Verified."
                  : "Upload a better video below: spoken in English, with clear sound and a sharp picture. The look goes back on sale once our team has checked it. Learners who bought it can still watch it."}
              </p>
            </div>
          )}
          {published && askTick && (
            <div className="notice notice-info mt-5" role="note">
              <p className="font-semibold">Tick the checklist for your video</p>
              <p className="mt-1">
                Your look stays on sale. To confirm it meets our standards,{" "}
                <a href="#video-checklist" className="link font-semibold">
                  tick each item under your video
                </a>
                .
              </p>
            </div>
          )}
          {published && look.review_status === "changes" && (
            <div className="notice notice-warn mt-5" role="note">
              <p className="font-semibold">Our team asked for a change before it can be Verified</p>
              <p className="mt-1">{look.review_note}</p>
              <p className="mt-2 text-small">Once you change the video or the products, it goes back to our team for another look.</p>
            </div>
          )}
        </header>

        <Section n={1} title="Details and how you teach it" hint="Write everything for your look in English: its name, steps and products.">
          <LookDetailsForm
            lookId={id}
            tags={STYLE_TAGS}
            kinds={LOOK_KINDS}
            liveOn={liveOn}
            published={published}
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
        </Section>

        <Section
          n={2}
          title="Before and after photos"
          hint="Learners see these two side by side, so take both in the same spot and light, looking straight at the camera. The photo from your face profile is never shown."
        >
          <LookPhotos lookId={id} before={mediaUrl(look.photo_before)} after={mediaUrl(look.photo_front)} />
        </Section>

        {tutorial && (
          <>
        <Section
          n={3}
          title="Video tutorial"
          hint="The full application, from bare skin to the finished look, spoken in English. Film it with a good camera so the picture is sharp, and make sure your voice is clear and easy to hear. This is what learners pay to unlock."
        >
          {stored ? (
            <ChapterEditor key={look.video_file} lookId={id} videoUrl={stored.url} hls={stored.hls} chapters={chapters} videoSeconds={look.video_seconds}>
              <VideoUploader lookId={id} hasVideo tickFirst={tickFirst} {...video} />
            </ChapterEditor>
          ) : (
            <VideoUploader lookId={id} hasVideo={false} tickFirst={tickFirst} {...video} />
          )}
          {askTick && (
            <div id="video-checklist" className="mt-10 scroll-mt-24 rounded-[20px] border border-line p-5 md:p-6">
              <h3 className="text-title font-semibold text-ink">Check your video</h3>
              <p className="mt-1 mb-5 max-w-[36rem] text-small text-ink-2">
                {published
                  ? "Your look stays on sale. Tick each one to confirm it’s true of your video."
                  : "Tick each one before you publish: each has to be true of your video."}
              </p>
              <TutorialChecklistForm lookId={id} />
            </div>
          )}
        </Section>

        <Section
          n={4}
          title="Captions"
          hint="Optional. Learners can turn these on in the video. Draft them from your video's sound, then fix anything it heard wrong before you save."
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
        </Section>

          </>
        )}

        <Section
          n={tutorial ? 5 : 3}
          title="Every product you used"
          hint={`${
            tutorial
              ? look.sell_live
                ? "Learners see these after unlocking the tutorial, or once their live session is confirmed."
                : "Learners see these after unlocking."
              : "Needed before you publish. Learners who book a session get this list once it’s confirmed."
          } They only see links we've verified: the page exists and it's the right product.`}
        >
          {products.length > 0 && (
            <ul role="list" className="mb-10 border-t border-line">
              {products.map((p) => {
                const chapter = p.chapter_id ? chapters.find((c) => c.id === p.chapter_id) : undefined;
                const detail = p.verify_status === "pending" ? "Learners won't see this link until it's verified." : p.verify_detail;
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
                        <span className={`chip shrink-0 ${STATUS[p.verify_status].cls}`}>{STATUS[p.verify_status].label}</span>
                      </div>
                      {detail && <p className="text-label text-ink-2">{detail}</p>}
                      {p.clean_url && (
                        <p className="break-all text-tag text-ink-3">
                          {p.retailer}: {p.clean_url}
                        </p>
                      )}
                      <div className="-ml-3.5 flex flex-wrap gap-1">
                        {p.verify_status !== "verified" && (
                          <form action={recheckProduct.bind(null, id, p.id)}>
                            <button className="btn btn-ghost btn-sm">{p.verify_status === "pending" ? "Check now" : "Check again"}</button>
                          </form>
                        )}
                        <form action={deleteProduct.bind(null, id, p.id)}>
                          <button className="btn btn-ghost btn-sm text-danger" aria-label={`Remove ${p.brand} ${p.name}`}>
                            Remove
                          </button>
                        </form>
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
        </Section>
      </div>

      <aside className="flex flex-col gap-4 self-start pb-10 lg:sticky lg:top-24" aria-label="Publishing">
        <div className="card p-6">
          {published ? (
            <div className="flex flex-col gap-4">
              <div>
                <p className="flex items-center gap-2 font-semibold text-sage">
                  <CheckCircle className="size-5" />
                  Published
                </p>
                <p className="mt-1 text-small text-ink-2">
                  {tutorial ? (sold > 0 ? `${sold} learner${sold === 1 ? " has" : "s have"} bought the tutorial so far.` : "No tutorial sales yet.") : ""}
                  {look.sell_live && look.live_minutes && look.live_price_cents
                    ? ` Taught live: ${look.live_minutes} minutes, ${formatUsd(look.live_price_cents)}.${liveOn ? "" : " Learners can book it once live sessions are on."}`
                    : ""}
                </p>
              </div>
              {tutorial && (
              <div className="border-t border-line pt-4">
                {look.review_status === "verified" ? (
                  <>
                    <VerifiedBadge />
                    <p className="mt-2 text-small text-ink-2">
                      Our team checked it shows the complete look with every product listed, so it comes first on your page.
                    </p>
                  </>
                ) : look.review_status === "changes" ? (
                  <p className="text-small text-ink-2">
                    <span className="font-semibold text-ink">Needs a change.</span> Our team&apos;s note is at the top of this page.
                  </p>
                ) : (
                  <p className="text-small text-ink-2">
                    <span className="font-semibold text-ink">Waiting for our team.</span> We check that the video shows the complete
                    look, start to finish, with every product listed. Verified videos come first on your page.
                  </p>
                )}
              </div>
              )}
              <Link href={`/looks/${id}`} className="btn btn-secondary">
                View as learners see it
              </Link>
              <form action={unpublishLook.bind(null, id)}>
                <button className="btn btn-ghost w-full">Unpublish</button>
              </form>
            </div>
          ) : look.removed_at ? (
            <>
              <h2 className="display display-4 mb-3 text-ink">Taken down</h2>
              <p className="text-small text-ink-2">Our team took this look down after a report, so it can’t be published again. The reason is at the top of this page.</p>
            </>
          ) : (
            <>
              <h2 className="display display-4 mb-4 text-ink">{problems.length ? "Before you publish" : "Ready when you are"}</h2>
              <PublishForm lookId={id} problems={problems} />
            </>
          )}
        </div>
        {sold > 0 ? (
          <p className="px-2 text-label text-ink-2">
            {look.removed_at ? "People who bought this look keep it, so it can’t be deleted." : "People who bought this look keep it, so you can unpublish it but not delete it."}
          </p>
        ) : (
          <div className="px-2">
            <ConfirmDelete
              action={deleteLook.bind(null, id)}
              label="Delete look"
              keep="Keep this look"
              question="This deletes its photos, video, timestamps, captions and products too, and can't be undone."
              confirm="Delete look"
            />
          </div>
        )}
      </aside>
    </div>
  );
}

export default function EditorPage(props: PageProps<"/studio/looks/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Editor params={props.params} />
    </Suspense>
  );
}
