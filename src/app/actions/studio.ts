"use server";

import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { selfPromotionAt, withoutPromotion } from "@/lib/self-promotion";
import { inEnglish, notInEnglish } from "@/lib/english";
import { requireUser } from "@/lib/auth";
import { all, one, run, tx, newId, nowIso } from "@/lib/db";
import { parseUsd, MIN_PRICE_CENTS, MAX_PRICE_CENTS } from "@/lib/money";
import { cleanProductUrl, verifyStoredProduct } from "@/lib/affiliate";
import { STYLE_TAGS, PRODUCT_CATEGORIES, getLook } from "@/lib/queries";
import { isLookKind, LIVE_LENGTHS } from "@/lib/look-kinds";
import { CHAPTER_TITLE_MAX, MIN_CHAPTER_GAP, TRANSCRIPT_LINE_MAX, TRANSCRIPT_LINES_MAX, videoTime } from "@/lib/video";
import { checkAccount, makeRecipient, payoutAccount, accountWords } from "@/lib/payout-account";
import { askToConfirm, changeWords, CONFIRM_LINK_MINUTES } from "@/lib/confirmations";
import { CONTACT_EMAIL } from "@/lib/contact";
import { recentAttempts, noteAttempt } from "@/lib/limits";
import { checkSellerTax, saveSellerTax, taxReady } from "@/lib/tax";
import { clientIp } from "@/lib/site";
import { applyArtistFeeTaxes } from "@/lib/payments";
import { releaseDuePayouts } from "@/lib/payouts";
import { artistCard, cardSetupSecret, hasCard, saveTestCard } from "@/lib/artist-card";
import { deleteFile } from "@/lib/files";
import { publishProblems, reviewAgain, lookTaken, BIO_MIN } from "@/lib/studio";
import { allTicked, editAsksTicks, keepEditTicks, EDIT_TICKS_MISSING } from "@/lib/checklists";
import { BIO_MAX, LOOK_TAGS_MAX, STYLES_MAX } from "@/lib/profile-limits";
import { HOUR_STEP, clockLabel, hoursWindow, isRealDate, mergeBlocks, shortDate, toMinutes, type Block } from "@/lib/hours";
import { MIN_NOTICE_HOURS } from "@/lib/booking-rules";
import { after } from "next/server";
import { notifyNewMatch } from "@/lib/notifications";
import { closeTutorialCheckouts, declineWaitingRequests, lookLeftSale } from "@/lib/off-sale";
import { hasBookableHours, rewriteHoursInZone } from "@/lib/artist-hours";
import { forgetSnapshots } from "@/lib/snapshots";

export type FormState = { error?: string; fieldErrors?: Record<string, string>; ok?: string } | undefined;

/** The checklist items ticked for a change to a tutorial on sale (EditChecklist.tsx), sent as "checklist". */
const ticksSent = (formData?: FormData) => (formData?.getAll("checklist") ?? []).map(String);

function fieldErrors(err: z.ZodError) {
  const out: Record<string, string> = {};
  for (const i of err.issues) out[String(i.path[0])] ??= i.message;
  return { fieldErrors: out };
}

async function ownLook(lookId: string) {
  const user = await requireUser(["expert"]);
  const look = await getLook(lookId);
  if (!look || (look.expert_id !== user.id && user.role !== "admin")) throw new Error("Not your look");
  return { user, look };
}

// ---------- Profile ----------

const profileSchema = z.object({
  bio: z.string().trim().min(BIO_MIN, `Tell learners a bit more: at least ${BIO_MIN} characters.`)
    .max(BIO_MAX, `Keep it to ${BIO_MAX} characters or fewer.`)
    .refine(...withoutPromotion("about"))
    .refine(...inEnglish()),
  // Required, so the years on an artist's page are always their own answer (0 for under a year).
  years: z
    .string()
    .trim()
    .min(1, "Enter how many years you’ve been doing makeup.")
    .regex(/^\d+$/, "Enter a whole number of years.")
    .transform(Number)
    .pipe(z.number().max(70, "Enter 70 or fewer.")),
});

export async function saveExpertProfile(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser(["expert"]);
  const parsed = profileSchema.safeParse({
    bio: formData.get("bio"),
    years: formData.get("years") ?? "",
  });
  if (!parsed.success) return fieldErrors(parsed.error);
  const specialties = formData.getAll("specialties").map(String).filter((s) => STYLE_TAGS.includes(s));
  if (!specialties.length) return { fieldErrors: { specialties: "Pick at least one style you’re known for." } };
  if (specialties.length > STYLES_MAX) return { fieldErrors: { specialties: `Pick up to ${STYLES_MAX} styles.` } };
  await run(
    "UPDATE expert_profiles SET bio = ?, years_experience = ?, specialties = ? WHERE user_id = ?",
    parsed.data.bio, parsed.data.years, JSON.stringify(specialties), user.id,
  );
  refresh();
  return { ok: "Profile saved. Looking good." };
}

// ---------- Looks ----------

export async function createLook() {
  const user = await requireUser(["expert"]);
  const id = newId();
  await run("INSERT INTO looks (id, expert_id, title) VALUES (?, ?, 'Untitled look')", id, user.id);
  redirect(`/studio/looks/${id}`);
}

const titleSchema = z.string().trim().min(3, "Give the look a name.").max(80, "Keep the name to 80 characters.").refine(...withoutPromotion("content")).refine(...inEnglish());

/** A price field: empty is fine for a draft (null), or a price between the limits. */
function priceField(raw: FormDataEntryValue | null): number | null | "bad" {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  const cents = parseUsd(text);
  return cents === null || cents < MIN_PRICE_CENTS || cents > MAX_PRICE_CENTS ? "bad" : cents;
}

/**
 * Saves a look's details: its name, what it covers, its level and tags, and how it's taught, as a video tutorial, live,
 * or both, each with its own price (the user, 2026-12-12). A draft saves with whatever is filled in so far (the user,
 * 2026-12-12: "allow artists to save draft of their post before publishing"); what's missing is listed before
 * publishing. A published look must stay complete.
 */
export async function saveLookDetails(lookId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const { user, look } = await ownLook(lookId);
  const published = look.status === "published";
  const errors: Record<string, string> = {};
  const rawTitle = String(formData.get("title") ?? "").trim();
  let title = look.title;
  if (rawTitle) {
    const t = titleSchema.safeParse(rawTitle);
    if (t.success) title = t.data;
    else errors.title = t.error.issues[0].message;
  } else if (published) errors.title = "Give the look a name.";
  else title = "Untitled look";
  const kind = isLookKind(formData.get("kind")) ? String(formData.get("kind")) : "full";
  const difficulty = z.enum(["beginner", "intermediate", "advanced"]).catch("beginner").parse(formData.get("difficulty"));
  const tags = formData.getAll("tags").map(String).filter((t) => STYLE_TAGS.includes(t));
  if (tags.length > LOOK_TAGS_MAX) errors.tags = `Pick up to ${LOOK_TAGS_MAX} style tags.`;

  const sellTutorial = formData.get("sellTutorial") === "on";
  const sellLive = formData.get("sellLive") === "on";
  if (!sellTutorial && !sellLive) errors.teach = "Tick how you’ll teach it: as a video tutorial, live, or both.";
  // Turning a published look into a tutorial needs its video first, which is added while it's a draft.
  if (published && sellTutorial && !look.sell_tutorial && !look.video_file) {
    errors.teach = "To sell it as a video tutorial too, unpublish it first, upload the video, then publish it again.";
  }
  // A published look taught only live needs live sessions on, or there'd be nothing to book.
  if (published && sellLive && !sellTutorial && !errors.teach && !await one("SELECT 1 FROM expert_profiles WHERE user_id = ? AND live_enabled = 1", look.expert_id)) {
    errors.teach = "Turn on live sessions on your Availability page first, so learners can book it.";
  }
  const price = sellTutorial ? priceField(formData.get("price")) : null;
  if (price === "bad") errors.price = "Enter a price between $1 and $1,000.";
  else if (sellTutorial && price === null && published) errors.price = "Enter the tutorial’s price.";
  const minutes = Number(formData.get("liveMinutes"));
  const liveMinutes = (LIVE_LENGTHS as readonly number[]).includes(minutes) ? minutes : null;
  if (sellLive && !liveMinutes) errors.liveMinutes = "Choose how long the session is.";
  const livePrice = sellLive ? priceField(formData.get("livePrice")) : null;
  if (livePrice === "bad") errors.livePrice = "Enter a price between $1 and $1,000.";
  else if (sellLive && livePrice === null && published) errors.livePrice = "Enter the live session’s price.";
  if (Object.keys(errors).length) return { fieldErrors: errors };
  // On sale as a tutorial once it's saved: every item of the checklist ticked first (lib/checklists.ts).
  const asks = editAsksTicks(look, user.id, sellTutorial);
  if (asks && !allTicked(ticksSent(formData))) return { error: EDIT_TICKS_MISSING };
  // What changed, kept with the ticks for our team.
  const changed = [
    title !== look.title && "name",
    kind !== look.kind && "what it covers",
    difficulty !== look.difficulty && "difficulty",
    JSON.stringify(tags) !== (look.style_tags ?? "[]") && "style tags",
    sellTutorial !== !!look.sell_tutorial && (sellTutorial ? "sold as a tutorial" : "no longer sold as a tutorial"),
    sellLive !== !!look.sell_live && (sellLive ? "taught live" : "no longer taught live"),
    sellTutorial && price !== look.price_cents && "tutorial price",
    sellLive && liveMinutes !== look.live_minutes && "session length",
    sellLive && livePrice !== look.live_price_cents && "session price",
  ].filter((c): c is string => !!c);

  // Unticked, a way of teaching keeps its price for next time (and a buyer's tutorial stays theirs).
  await run(
    `UPDATE looks SET title = ?, kind = ?, difficulty = ?, style_tags = ?, sell_tutorial = ?, sell_live = ?,
            price_cents = CASE WHEN ? THEN ? ELSE price_cents END,
            live_minutes = CASE WHEN ? THEN ? ELSE live_minutes END,
            live_price_cents = CASE WHEN ? THEN ? ELSE live_price_cents END
      WHERE id = ?`,
    title, kind, difficulty, JSON.stringify(tags), sellTutorial ? 1 : 0, sellLive ? 1 : 0,
    sellTutorial ? 1 : 0, (price as number | null) ?? 0,
    sellLive ? 1 : 0, liveMinutes,
    sellLive ? 1 : 0, livePrice as number | null,
    lookId,
  );
  if (asks && changed.length) await keepEditTicks(look, user.id, `Details: ${changed.join(", ")}`);
  // A published look no longer taught one way (lib/off-sale.ts): live, its requests waiting for an answer are declined and
  // the learners told (sessions already confirmed go ahead); as a tutorial, checkouts not paid yet can't be finished.
  const declined = published && look.sell_live && !sellLive ? await declineWaitingRequests({ lookId }, "look", { actorId: look.expert_id }) : 0;
  if (published && look.sell_tutorial && !sellTutorial) await closeTutorialCheckouts({ lookId });
  // Made a full look while published: it's matched from now on (only full looks are), so when it's the artist's first,
  // the learners they match are told, as when it's published (publishLook).
  if (published && look.kind !== "full" && kind === "full") {
    const full = (await one<{ n: number }>("SELECT COUNT(*) AS n FROM looks WHERE expert_id = ? AND status = 'published' AND kind = 'full'", look.expert_id))!.n;
    if (Number(full) === 1) after(() => notifyNewMatch(look.expert_id));
  }
  refresh();
  if (!published) return { ok: "Draft saved. Only you can see it until you publish." };
  return { ok: declined ? `Saved. Learners see the changes now, and ${declinedWords(declined)}` : "Saved. Learners see the changes now." };
}

/** "the 2 requests waiting for your answer were declined." */
const declinedWords = (n: number) => `the ${n === 1 ? "request" : `${n} requests`} waiting for your answer ${n === 1 ? "was" : "were"} declined.`;

// ---------- Chapters and transcript ----------

/** A video length the artist's browser read: whole seconds, up to a day. */
const videoSeconds = z.coerce.number().int().positive().max(86_400);

const chaptersSchema = z
  .array(
    z.object({
      id: z.string().max(64).optional(),
      start: z.number().int().min(0).max(86_400),
      title: z.string().trim().min(1, "Give every step a name.").max(CHAPTER_TITLE_MAX, `Keep step names to ${CHAPTER_TITLE_MAX} characters.`),
    }),
  )
  .max(100, "Keep it to 100 steps.");

/** Remembers the video's length, read by the artist's browser, so learners see how long the tutorial is. */
export async function noteVideoLength(lookId: string, seconds: number) {
  const { look } = await ownLook(lookId);
  const parsed = videoSeconds.safeParse(Math.round(seconds));
  if (!look.video_file || !parsed.success || parsed.data === look.video_seconds) return;
  await run("UPDATE looks SET video_seconds = ? WHERE id = ?", parsed.data, lookId);
}

/**
 * Saves the whole list of chapters at once: where each step starts in the video. The first starts at 0:00, they're
 * at least MIN_CHAPTER_GAP seconds apart, and none starts after the video ends. Chapters keep their ids, so products
 * tied to a chapter stay tied to it when it's renamed or moved.
 */
export async function saveChapters(lookId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const { user, look } = await ownLook(lookId);
  if (!look.video_file) return { error: "Upload the video first, then add its timestamps." };
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("chapters") ?? "[]"));
  } catch {
    return { error: "The timestamps couldn’t be read. Reload the page and try again." };
  }
  const parsed = chaptersSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const length = videoSeconds.safeParse(formData.get("seconds"));
  const duration = length.success ? length.data : look.video_seconds;
  const chapters = [...parsed.data].sort((a, b) => a.start - b.start);
  for (const c of chapters) {
    const promo = selfPromotionAt(`the step “${c.title}”`, c.title, "content");
    if (promo) return { error: promo };
    if (notInEnglish(c.title)) return { error: `Write the step “${c.title}” in English.` };
  }
  if (chapters.length && chapters[0].start !== 0) return { error: "The first step starts at 0:00." };
  for (let i = 1; i < chapters.length; i++) {
    if (chapters[i].start - chapters[i - 1].start < MIN_CHAPTER_GAP) {
      return { error: `“${chapters[i].title}” starts less than ${MIN_CHAPTER_GAP} seconds after “${chapters[i - 1].title}”. Steps need to be at least ${MIN_CHAPTER_GAP} seconds apart.` };
    }
  }
  const late = duration ? chapters.find((c) => c.start >= duration) : undefined;
  if (late) return { error: `“${late.title}” starts at ${videoTime(late.start)}, after the video ends (${videoTime(duration!)}).` };
  const asks = editAsksTicks(look, user.id);
  if (asks && !allTicked(ticksSent(formData))) return { error: EDIT_TICKS_MISSING };

  await tx(async () => {
    const existing = new Set((await all<{ id: string }>("SELECT id FROM look_chapters WHERE look_id = ?", lookId)).map((c) => c.id));
    const kept = new Set<string>();
    for (const c of chapters) {
      if (c.id && existing.has(c.id) && !kept.has(c.id)) {
        await run("UPDATE look_chapters SET start_sec = ?, title = ? WHERE id = ?", c.start, c.title, c.id);
        kept.add(c.id);
      } else {
        await run("INSERT INTO look_chapters (id, look_id, start_sec, title) VALUES (?, ?, ?, ?)", newId(), lookId, c.start, c.title);
      }
    }
    for (const id of existing) if (!kept.has(id)) await run("DELETE FROM look_chapters WHERE id = ?", id);
    if (length.success) await run("UPDATE looks SET video_seconds = ? WHERE id = ?", length.data, lookId);
  });
  if (asks) await keepEditTicks(look, user.id, chapters.length ? "Timestamps" : "Timestamps removed");
  refresh();
  return { ok: chapters.length ? "Timestamps saved." : "Timestamps removed." };
}

const transcriptSchema = z
  .array(
    z.object({
      start: z.number().min(0).max(86_400),
      end: z.number().min(0).max(86_400),
      text: z.string().trim().max(TRANSCRIPT_LINE_MAX, `Keep each line to ${TRANSCRIPT_LINE_MAX} characters.`),
    }),
  )
  .max(TRANSCRIPT_LINES_MAX, "Those captions are too long to save.");

/** Saves the transcript the artist checked. Empty lines are dropped; it's tied to the video it was made from. */
export async function saveTranscript(lookId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const { user, look } = await ownLook(lookId);
  if (!look.video_file) return { error: "Upload the video first." };
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("lines") ?? "[]"));
  } catch {
    return { error: "The captions couldn’t be read. Reload the page and try again." };
  }
  const parsed = transcriptSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const round = (n: number) => Math.round(n * 100) / 100;
  const lines = parsed.data
    .filter((l) => l.text)
    .map((l) => ({ start: round(l.start), end: round(Math.max(l.end, l.start + 0.5)), text: l.text.replace(/\s+/g, " ") }))
    .sort((a, b) => a.start - b.start);
  if (!lines.length) return { error: "The captions are empty. Draft them again, or delete them." };
  for (const l of lines) {
    const promo = selfPromotionAt(`the line at ${videoTime(l.start)}`, l.text, "content");
    if (promo) return { error: promo };
    if (notInEnglish(l.text)) return { error: `Write the caption at ${videoTime(l.start)} in English.` };
  }
  const asks = editAsksTicks(look, user.id);
  if (asks && !allTicked(ticksSent(formData))) return { error: EDIT_TICKS_MISSING };
  await run("UPDATE looks SET transcript = ? WHERE id = ?", JSON.stringify({ video: look.video_file, lines }), lookId);
  if (asks) await keepEditTicks(look, user.id, "Captions");
  refresh();
  return { ok: "Captions saved. Learners can turn them on once they unlock this look." };
}

/** Deletes the captions; on a tutorial on sale, once the checklist is ticked (sent with the form). */
export async function deleteTranscript(lookId: string, formData?: FormData) {
  const { user, look } = await ownLook(lookId);
  const asks = editAsksTicks(look, user.id);
  if (asks && !allTicked(ticksSent(formData))) return;
  const { changes } = await run("UPDATE looks SET transcript = NULL WHERE id = ? AND transcript IS NOT NULL", lookId);
  if (asks && changes) await keepEditTicks(look, user.id, "Captions deleted");
  refresh();
}

const productSchema = z.object({
  category: z.string().refine((c) => PRODUCT_CATEGORIES.includes(c), "Choose a category."),
  brand: z.string().trim().min(1, "Enter the brand.").max(80).refine(...withoutPromotion("content")).refine(...inEnglish()),
  name: z.string().trim().min(2, "Enter the product name exactly as the store lists it.").max(160).refine(...withoutPromotion("content")).refine(...inEnglish()),
  shade: z.string().trim().max(80).refine(...withoutPromotion("content")).refine(...inEnglish()),
  url: z.string().trim().min(1, "Paste the store’s product page link."),
  chapterId: z.string().optional(),
});

/** A product as our team reads it in the checklist kept for a change: brand, name and shade. */
const productWords = (p: { brand: string; name: string; shade?: string | null }) => `${p.brand} ${p.name}${p.shade ? `, ${p.shade}` : ""}`;

export async function addProduct(lookId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const { user, look } = await ownLook(lookId);
  const parsed = productSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fieldErrors(parsed.error);
  const d = parsed.data;
  const cleaned = cleanProductUrl(d.url);
  if (!cleaned.ok) return { fieldErrors: { url: cleaned.error } };
  const asks = editAsksTicks(look, user.id);
  if (asks && !allTicked(ticksSent(formData))) return { error: EDIT_TICKS_MISSING };
  const chapterOk = d.chapterId && await one("SELECT 1 FROM look_chapters WHERE id = ? AND look_id = ?", d.chapterId, lookId);
  const id = newId();
  await run(
    `INSERT INTO look_products (id, look_id, chapter_id, category, brand, name, shade, submitted_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    id, lookId, chapterOk ? d.chapterId : null, d.category, d.brand, d.name, d.shade, d.url,
  );
  if (asks) await keepEditTicks(look, user.id, `Product added: ${productWords(d)}`);
  await reviewAgain(lookId);
  await verifyStoredProduct(id);
  refresh();
  const status = (await one<{ verify_status: string }>("SELECT verify_status FROM look_products WHERE id = ?", id))!.verify_status;
  return { ok: status === "verified" ? "Product added and its link verified." : "Product added. Check its link status below." };
}

export async function recheckProduct(lookId: string, productId: string) {
  await ownLook(lookId);
  await verifyStoredProduct(productId);
  refresh();
}

/** Takes a product off the look; on a tutorial on sale, once the checklist is ticked (sent with the form). */
export async function deleteProduct(lookId: string, productId: string, formData?: FormData) {
  const { user, look } = await ownLook(lookId);
  const asks = editAsksTicks(look, user.id);
  if (asks && !allTicked(ticksSent(formData))) return;
  const product = await one<{ brand: string; name: string; shade: string | null }>("SELECT brand, name, shade FROM look_products WHERE id = ? AND look_id = ?", productId, lookId);
  const gone = await run("DELETE FROM look_products WHERE id = ? AND look_id = ?", productId, lookId);
  if (gone.changes) {
    if (asks && product) await keepEditTicks(look, user.id, `Product removed: ${productWords(product)}`);
    await reviewAgain(lookId);
  }
  refresh();
}

export async function publishLook(lookId: string, _prev: FormState): Promise<FormState> {
  await ownLook(lookId);
  const problems = await publishProblems(lookId);
  if (problems.length) return { error: problems.join(" ") };
  await run("UPDATE looks SET status = 'published', published_at = COALESCE(published_at, ?) WHERE id = ?", nowIso(), lookId);
  // An artist's first published look is when they start appearing in matches: tell the learners they now match.
  // Only full looks are matched (the user, 2026-12-12), so it's their first full look that counts.
  const { expert_id, kind } = (await one<{ expert_id: string; kind: string }>("SELECT expert_id, kind FROM looks WHERE id = ?", lookId))!;
  const published = (await one<{ n: number }>("SELECT COUNT(*) AS n FROM looks WHERE expert_id = ? AND status = 'published' AND kind = 'full'", expert_id))!.n;
  if (kind === "full" && published === 1) after(() => notifyNewMatch(expert_id));
  refresh();
  return { ok: kind === "full" ? "Published. Matched learners can now find this look." : "Published. Learners can find it on your page." };
}

/**
 * Off sale (the user, 2026-12-15): requests waiting for the artist's answer are declined and the learners told, and
 * checkouts under way closed (lib/off-sale.ts). The look's page warned them first; confirmed sessions go ahead.
 */
export async function unpublishLook(lookId: string) {
  const { look } = await ownLook(lookId);
  await run("UPDATE looks SET status = 'draft' WHERE id = ?", lookId);
  await lookLeftSale(lookId, { actorId: look.expert_id });
  refresh();
}

export async function deleteLook(lookId: string) {
  const { look } = await ownLook(lookId);
  if (await lookTaken(lookId)) {
    // Bought or booked (lib/studio): buyers keep access forever, and the look stays as learners paid for it, so it can
    // only be unpublished.
    await run("UPDATE looks SET status = 'draft' WHERE id = ?", lookId);
    await lookLeftSale(lookId, { actorId: look.expert_id });
  } else {
    // Checkouts under way for it can't be finished once it's gone, and the versions kept for them go with it.
    await lookLeftSale(lookId, { actorId: look.expert_id });
    const photos = [look.photo_before, look.photo_front, look.photo_left, look.photo_right];
    await forgetSnapshots(lookId, photos);
    await run("DELETE FROM looks WHERE id = ?", lookId);
    for (const f of [...photos, look.video_file]) await deleteFile(f);
  }
  redirect("/studio/looks");
}

// ---------- Live sessions ----------

/**
 * Live sessions on or off. Each look taught live has its own length and price, set on the look (the user, 2026-12-12);
 * here the artist agrees to recordings, with a card saved and hours to book.
 */
export async function saveLiveSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser(["expert"]);
  const enabled = formData.get("enabled") === "on";
  // Off: the agreement is greyed out and not sent, so the saved one stays for next time.
  if (!enabled) {
    await run("UPDATE expert_profiles SET live_enabled = 0 WHERE user_id = ?", user.id);
    // Requests waiting for their answer are declined and the learners told (lib/off-sale.ts); the form warned them first.
    // Sessions they've confirmed still go ahead.
    const declined = await declineWaitingRequests({ artistId: user.id }, "artist", { actorId: user.id });
    refresh();
    return { ok: declined ? `Settings saved. Live sessions are off, and ${declinedWords(declined)}` : "Settings saved. Live sessions are off." };
  }
  // Suspended accounts can't sell (the user, 2026-12-12).
  if (await one("SELECT 1 FROM users WHERE id = ? AND suspended_at IS NOT NULL", user.id)) {
    return { error: "Your account is suspended, so you can’t turn on live sessions for now. Reply to our email if you’d like to tell us your side." };
  }
  if (formData.get("recordingConsent") !== "on") {
    return { fieldErrors: { recordingConsent: "Live sessions are always recorded so learners can rewatch them. Please agree to turn them on." } };
  }
  // A card for anything they may owe (the user, 2026-12-12: "artists must save a card"), and one that still works
  // (2026-12-15: expired or removed, new bookings wait for a new one).
  if (!await hasCard(user.id)) {
    return {
      error: await artistCard(user.id)
        ? "Your saved card has expired. Save a new one on the Payouts page first."
        : "Save a card on the Payouts page first. It’s only charged if you owe Blurbule something, like a fee for cancelling a session or not joining one: the Payouts page lists each case.",
    };
  }
  // Their tax information, which Canada's reporting rules ask for from anyone selling live sessions (the user,
  // 2026-12-15: "Before first payout and live sessions").
  if (!await taxReady(user.id)) {
    return { error: "Fill in your tax information on the Payouts page first. Canada’s rules for platforms like ours ask for it from everyone offering live sessions." };
  }
  const free = await hasBookableHours(user.id, user.timezone);
  if (!free) return { error: "Add the hours you’re free on at least one date in the calendar below, then turn on live sessions." };
  await run("UPDATE expert_profiles SET live_enabled = 1, recording_consent_at = COALESCE(recording_consent_at, ?) WHERE user_id = ?", nowIso(), user.id);
  refresh();
  const looks = (await one<{ n: number }>("SELECT COUNT(*) AS n FROM looks l WHERE l.expert_id = ? AND l.status = 'published' AND l.sell_live = 1", user.id))!.n;
  return {
    ok: looks
      ? "Live sessions are on. Learners can book your open times."
      : "Live sessions are on. Now open a look and tick Live session to set its length and price.",
  };
}

/**
 * The dates a calendar form sent, each once, within the dates the artist can set hours on (hoursWindow). A page left open
 * overnight can send one that's since come within MIN_NOTICE_HOURS: that's turned back, saying what to do.
 */
function calendarDates(formData: FormData, timezone: string): { dates: string[] } | { error: string } {
  const { first, last } = hoursWindow(timezone);
  const sent = [...new Set(formData.getAll("date").map(String))].filter(isRealDate).sort();
  const soon = sent.find((d) => d < first);
  if (soon) {
    return { error: `Learners book at least ${MIN_NOTICE_HOURS} hours ahead, so they can’t book ${shortDate(soon)} any more. Unselect it and save again.` };
  }
  return { dates: sent.filter((d) => d <= last) };
}

/**
 * Sets each chosen date's hours to exactly the times sent for it, so every date can have its own (the user, 2026-12-11:
 * "they should be able to select different time slots for different days"). A chosen date sent with no times is
 * cleared. Sessions already booked stay booked.
 */
export async function saveHours(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser(["expert"]);
  // Hours are kept in the artist's own time zone, so they confirm which it is before they can save any (the user,
  // 2026-12-12: "make sure someone cant save hours without noting their timezone"). The form sends the one it showed.
  const zone = await one<{ timezone: string; timezone_set_at: string | null }>("SELECT timezone, timezone_set_at FROM users WHERE id = ?", user.id);
  if (!zone?.timezone_set_at) return { error: "Confirm your time zone first, above the calendar, so learners see your hours at the right times." };
  if (formData.get("timezone") !== zone.timezone) return { error: "Your time zone changed after this page opened. Check your hours, then save them again." };
  const sent = calendarDates(formData, user.timezone);
  if ("error" in sent) return sent;
  const { dates } = sent;
  if (!dates.length) return { error: "Choose at least one date in the calendar." };
  const plan = new Map<string, Block[]>(dates.map((d) => [d, []]));
  for (const slot of formData.getAll("slot").map(String)) {
    const [date, from, to] = slot.split("|");
    const list = plan.get(date);
    if (!list) continue; // only the dates chosen, within the calendar
    const start = toMinutes(from ?? "");
    const end = toMinutes(to ?? "");
    if (!(start >= 0 && end > start && end <= 1440 && start % HOUR_STEP === 0 && end % HOUR_STEP === 0)) {
      return { error: `On ${shortDate(date)}, a time ends before it starts. Change it and save again.` };
    }
    list.push({ start_min: start, end_min: end });
  }
  if ([...plan.values()].some((list) => list.length > 24)) return { error: "That’s more times on one date than we can save. Join some together." };
  const saved = new Map<string, Block[]>();
  await tx(async () => {
    // Hours are kept with the zone they're set in (2026-12-15): any still to come that were set in another zone are
    // rewritten in this one first, as the calendar showed them, so a date's hours are all in one zone.
    await rewriteHoursInZone(user.id, zone.timezone);
    for (const [date, list] of plan) {
      await run("DELETE FROM available_hours WHERE expert_id = ? AND date = ?", user.id, date);
      const merged = mergeBlocks(list);
      for (const b of merged) {
        await run(
          "INSERT INTO available_hours (id, expert_id, date, start_min, end_min, timezone) VALUES (?, ?, ?, ?, ?, ?)",
          newId(), user.id, date, b.start_min, b.end_min, zone.timezone,
        );
      }
      saved.set(date, merged);
    }
  });
  refresh();
  return { ok: savedHoursMessage(saved) };
}

/** What was saved, in words: each date and its times when there are a few, a count when there are more. */
function savedHoursMessage(saved: Map<string, Block[]>) {
  if (saved.size > 3) return `Saved your hours on ${saved.size} dates.`;
  const times = (blocks: Block[]) => {
    const each = blocks.map((b) => `${clockLabel(b.start_min)} to ${clockLabel(b.end_min)}`);
    return each.length ? (each.length === 1 ? each[0] : `${each.slice(0, -1).join(", ")} and ${each.at(-1)}`) : "no hours";
  };
  return `Saved. ${[...saved].map(([date, blocks]) => `${shortDate(date)}: ${times(blocks)}.`).join(" ")}`;
}

// ---------- Payouts ----------

/** The site's own address, for Stripe's card form to come back to. */
async function siteOrigin() {
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
}

/**
 * Where an artist is paid (the user, 2026-12-12): US account details, a bank's or a Wise account's, which Wise sends
 * their share to. Checked here, then with Wise, which keeps the full account number. Saved once the artist confirms it
 * with the link we email them (lib/confirmations.ts; app/actions/confirm.ts saves it), and shares that were waiting for
 * an account go out straight after.
 */
export async function savePayoutDetails(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser(["expert"]);
  const field = (k: string) => String(formData.get(k) ?? "");
  const checked = checkAccount({
    method: field("method"),
    holderName: field("holderName"),
    routingNumber: field("routingNumber"),
    accountNumber: field("accountNumber"),
    accountNumberAgain: field("accountNumberAgain"),
    accountType: field("accountType"),
    country: field("country"),
    state: field("state"),
    city: field("city"),
    street: field("street"),
    postCode: field("postCode"),
  });
  if ("errors" in checked) return { fieldErrors: checked.errors as Record<string, string> };
  const key = `confirm-send:payout:${user.id}`;
  if ((await recentAttempts(key, 60)) >= 3) return { error: "We’ve sent you three links in the last hour. Check your spam folder, or try again later." };
  const made = await makeRecipient(user.id, checked.account, checked.method);
  if ("error" in made) return { error: made.error };
  await noteAttempt(key);
  const current = await payoutAccount(user.id);
  const details = { kind: "payout" as const, account: made.account, replacing: current ? accountWords(current) : null };
  if (!(await askToConfirm(user, details, await siteOrigin()))) return { error: `The email didn’t go through just now, so nothing has changed. Try again in a few minutes, or write to us at ${CONTACT_EMAIL} if it keeps happening.` };
  const w = changeWords(details, user.email);
  return { ok: `Almost done: open the link we sent to ${user.email} within ${CONFIRM_LINK_MINUTES} minutes and press “${w.button}”. ${w.until}` };
}

/**
 * The artist gives their tax information on the Payouts page (the user, 2026-12-15: the Seller Tax Information form, in
 * place of the W-9 and W-8BEN): before their first payout and before offering live sessions. Payouts waiting for it go
 * out then.
 */
export async function saveTaxDetails(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser(["expert"]);
  const input = Object.fromEntries([...formData.entries()].map(([k, v]) => [k, String(v)]));
  const checked = checkSellerTax(input);
  if ("errors" in checked) return { fieldErrors: checked.errors };
  await saveSellerTax(user.id, checked.ok, await clientIp());
  // Sales made before it get their GST/HST on our fees now (none for an artist living outside Canada).
  await applyArtistFeeTaxes(user.id).catch((err) => console.error(`[payments] Couldn't work out the GST/HST on the fees of ${user.id}'s sales.`, err));
  refresh();
  after(() => releaseDuePayouts(user.id).catch((err) => console.error("[payouts] Sending waiting shares failed.", err)));
  return { ok: "Saved. Thank you: your tax information is in." };
}

/** Stripe's card form for an artist's card: the secret it opens with, or null in test mode (the test form is used). */
export async function startCardSetup(): Promise<string | null> {
  const user = await requireUser(["expert"]);
  try {
    return await cardSetupSecret(user.id, await siteOrigin());
  } catch (err) {
    console.error("[artist card] Couldn't start Stripe's card form.", err);
    return null;
  }
}

/** Test mode: an artist saves one of Stripe's test cards, agreeing to what it can be charged for. */
export async function saveCardTestMode(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser(["expert"]);
  if (formData.get("agree") !== "on") return { fieldErrors: { agree: "Please agree to how the card is used to save it." } };
  const saved = await saveTestCard(user.id, {
    number: String(formData.get("number") ?? ""),
    exp: String(formData.get("exp") ?? ""),
    cvc: String(formData.get("cvc") ?? ""),
  });
  if ("error" in saved) return { error: saved.error };
  refresh();
  return { ok: "Card saved. It’s charged only if you owe Blurbule something." };
}
