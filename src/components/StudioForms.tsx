"use client";

import Link from "next/link";
import { useActionForm } from "./useActionForm";
import { useMemo, useRef, useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  saveExpertProfile,
  saveLookDetails,
  addProduct,
  updateProduct,
  publishLook,
  saveLiveSettings,
  type FormState,
} from "@/app/actions/studio";
import { prepareImage } from "./PhotoSlot";
import { PhotoSource } from "./PhotoSource";
import { cap } from "@/lib/text";
import { BIO_MAX, LOOK_TAGS_MAX, LOOK_TITLE_MAX, STYLES_MAX } from "@/lib/profile-limits";
import { DEFAULT_LIVE_LENGTH, LIVE_LENGTHS } from "@/lib/look-kinds";
import { lengthWords } from "@/lib/booking-rules";
import { DETAILS_WORDS as DW, PRICE_WORDS, learnersSeeWords, PRODUCT_WORDS as PW, PUBLISH_WORDS, LOOK_PHOTOS, PHOTO_STATE_WORDS as PSW, pickUpToWords, problemTarget, stopWords, VIDEO_WORDS as VW } from "@/lib/look-editor-words";
import { LENGTH_GRACE_SECONDS, VIDEO_LIMITS } from "@/lib/video-limits";
import { CHAPTERS_PROBLEM, CHECKLIST_PROBLEM, tutorialChecklist } from "@/lib/checklist-items";
import { CARD_PAGE, LIVE_SETTINGS_WORDS as LSW } from "@/lib/availability-words";
import { ChecklistBoxes, useTicks } from "./Checklists";
import { AlertCircle } from "./icons";
import { useEditChecklist } from "./EditChecklist";

function Status({ state }: { state: FormState }) {
  if (state?.error) return <p className="notice notice-error" role="alert">{state.error}</p>;
  if (state?.ok) return <p className="notice notice-success" role="status">{state.ok}</p>;
  return null;
}

function Err({ msg, id }: { msg?: string; id: string }) {
  return msg ? (
    <p id={id} className="mt-1.5 text-label text-danger" role="alert">
      {msg}
    </p>
  ) : null;
}

/**
 * A price an artist sets, with what's taken from it: the platform fee (20% since 2026-12-24; it was 10%) and any applicable taxes on it (their share of card processing until 2026-12-31; the user,
 * 2026-12-12: "artists should know that we deduct 10% service fee and processing fees from how much they charge"; renamed
 * the platform fee on 2026-12-18: "change service fee everywhere to say platform fee").
 * Still no take-home amount (2026-12-11: "dont specify ANYWHERE how much they receive").
 */
/**
 * A price, with what comes off it behind an ⓘ beside its label (the user, 2026-12-15: "B: behind an ⓘ icon"): shown on
 * a tap, and read out with the field by screen readers either way.
 */
function PriceField({ id, name = "price", kind, label, defaultValue, placeholder, error }: { id: string; name?: string; kind: "tutorial" | "live"; label: string; defaultValue: string; placeholder: string; error?: string }) {
  const [why, setWhy] = useState(false);
  // What learners see for the price typed, said after what we deduct (look-editor-words.learnersSeeWords).
  const [typed, setTyped] = useState(defaultValue);
  const sees = learnersSeeWords(typed, kind);
  return (
    <div>
      {/* The ⓘ follows the label's last word, even when a narrow column wraps the label onto two lines. */}
      <div className="mb-1.5">
        <label htmlFor={id} className="field-label mb-0 inline">{label}</label>
        <button
          type="button"
          onClick={() => setWhy((open) => !open)}
          aria-label={PRICE_WORDS.why}
          aria-expanded={why}
          aria-controls={`${id}-hint`}
          // Drawn at 24px beside the label; the ::after makes it a 44px target for a finger (design review, 2026-12-19).
          className="relative -my-1 ml-1 inline-flex size-6 items-center justify-center rounded-full align-middle text-ink-3 after:absolute after:-inset-2.5 hover:text-ink"
        >
          <span aria-hidden="true" className="flex size-[18px] items-center justify-center rounded-full border-[1.5px] border-current text-[11px] font-bold leading-none">
            i
          </span>
        </button>
      </div>
      <input
        id={id}
        name={name}
        defaultValue={defaultValue}
        onChange={(e) => setTyped(e.currentTarget.value)}
        className="input tabular-nums"
        inputMode="decimal"
        placeholder={placeholder}
        aria-describedby={`${id}-hint ${id}-err`}
        aria-invalid={error ? true : undefined}
      />
      <p id={`${id}-hint`} className="field-hint" hidden={!why}>
        {PRICE_WORDS.deducted}
        {sees && ` ${sees}`}
      </p>
      <Err id={`${id}-err`} msg={error} />
    </div>
  );
}

// ---------- Profile ----------

export function ExpertProfileForm({
  firstName,
  bio,
  years,
  specialties,
  tags,
}: {
  firstName: string;
  bio: string;
  /** Null until the artist has saved their profile, so the field starts empty rather than claiming 0. */
  years: number | null;
  specialties: string[];
  tags: string[];
}) {
  const [state, action, pending] = useActionForm<FormState, FormData>(saveExpertProfile, undefined);
  const fe = state?.fieldErrors ?? {};
  const [bioLength, setBioLength] = useState(bio.length);
  return (
    <form onSubmit={action} className="flex flex-col gap-6">
      <p className="text-small text-ink-2">
        Learners see your first name, <span className="font-semibold text-ink">{firstName}</span>. Your last name stays private.{" "}
        <Link href="/account#names" className="link font-semibold">
          Change your name
        </Link>
      </p>
      <div>
        <label htmlFor="bio" className="field-label">About you</label>
        <textarea
          id="bio"
          name="bio"
          defaultValue={bio}
          maxLength={BIO_MAX}
          onChange={(e) => setBioLength(e.target.value.length)}
          className="input"
          rows={3}
          aria-describedby="bio-hint bio-count bio-err"
          aria-invalid={!!fe.bio}
        />
        <div className="flex items-start justify-between gap-4">
          <p id="bio-hint" className="field-hint">Whatever you’d like learners to know about you, in English.</p>
          {/* The count, out of the most it takes: read with the field, and bolder once it's full. */}
          <p id="bio-count" className={`field-hint shrink-0 tabular-nums ${bioLength >= BIO_MAX ? "font-semibold text-rose-800" : ""}`}>
            {bioLength} of {BIO_MAX}
          </p>
        </div>
        <Err id="bio-err" msg={fe.bio} />
      </div>
      <div className="max-w-[200px]">
        <label htmlFor="years" className="field-label">Years doing makeup</label>
        <input
          id="years"
          name="years"
          type="number"
          min={0}
          max={70}
          defaultValue={years ?? ""}
          className="input"
          inputMode="numeric"
          aria-describedby="years-hint years-err"
          aria-invalid={!!fe.years}
        />
        <p id="years-hint" className="field-hint">Under a year? Enter 0.</p>
        <Err id="years-err" msg={fe.years} />
      </div>
      <PickUpTo id="spec" name="specialties" legend="Styles you’re known for" options={tags} initial={specialties} max={STYLES_MAX} error={fe.specialties} />
      <Status state={state} />
      <button className="btn btn-primary self-start" disabled={pending}>{pending ? "Saving…" : "Save profile"}</button>
    </form>
  );
}

/**
 * Chips to tick, up to a limit: once it's reached, the rest wait until one is unticked, and the line under the label
 * says where you are as it changes. The artist's styles and a look's style tags both use it.
 */
function PickUpTo({ id, name, legend, options, initial, max, error }: { id: string; name: string; legend: string; options: string[]; initial: string[]; max: number; error?: string }) {
  // Only choices still on offer count: one taken off the list has no chip to untick.
  const [picked, setPicked] = useState(() => initial.filter((t) => options.includes(t)));
  const full = picked.length >= max;
  return (
    <fieldset aria-describedby={`${id}-hint ${id}-err`}>
      <legend className="field-label">{legend}</legend>
      <p id={`${id}-hint`} className="field-hint !mt-0 mb-3" aria-live="polite">
        {pickUpToWords(picked.length, max)}
      </p>
      <div className="flex flex-wrap gap-2">
        {options.map((t) => {
          const on = picked.includes(t);
          return (
            <label key={t} className="option-pill">
              <input
                type="checkbox"
                name={name}
                value={t}
                checked={on}
                disabled={!on && full}
                onChange={(e) => setPicked((p) => (e.target.checked ? [...p, t] : p.filter((x) => x !== t)))}
                className="sr-only"
              />
              {cap(t)}
            </label>
          );
        })}
      </div>
      <Err id={`${id}-err`} msg={error} />
    </fieldset>
  );
}

// ---------- Look details ----------

/** One way of teaching a look: a tick with what it means, and its own fields once ticked. */
function TeachOption({ name, checked, onChange, title, hint, children }: { name: string; checked: boolean; onChange: (v: boolean) => void; title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className={`@container rounded-[18px] border p-4 transition-colors md:p-5 ${checked ? "border-rose-400 bg-blush-100/50" : "border-line"}`}>
      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" name={name} checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-[var(--berry)]" />
        <span>
          <span className="block font-semibold text-ink">{title}</span>
          <span className="mt-0.5 block text-small text-ink-2">{hint}</span>
        </span>
      </label>
      {checked && <div className="mt-4 grid gap-5 @lg:grid-cols-2 @lg:pl-8">{children}</div>}
    </div>
  );
}


export function LookDetailsForm({
  lookId,
  base,
  look,
  tags,
  kinds,
  liveOn,
  published,
  waiting = 0,
  inSteps = false,
}: {
  lookId: string;
  /** The details as this form opened them, as a code (lib/studio.ts detailsBase): a save is refused once they've changed elsewhere. */
  base: string;
  look: { title: string; kind: string; difficulty: string; price: string; tags: string[]; sellTutorial: boolean; sellLive: boolean; liveMinutes: number | null; livePrice: string };
  /** In the step-by-step editor (LookSteps): its Save draft and Next buttons save the form, so it has none of its own. */
  inSteps?: boolean;
  tags: string[];
  kinds: readonly { value: string; label: string; hint: string }[];
  /** Whether live sessions are on (Availability page): a look taught live can only be booked then. */
  liveOn: boolean;
  /** A published look saves only when complete; a draft saves whatever is filled in. */
  published: boolean;
  /** Requests waiting for the artist's answer: declined if they stop teaching it live (lib/off-sale.ts). */
  waiting?: number;
}) {
  const action = useMemo(() => saveLookDetails.bind(null, lookId), [lookId]);
  const [tutorial, setTutorial] = useState(look.sellTutorial);
  // On sale as a tutorial once it's saved: the checklist comes first (EditChecklist.tsx).
  const ask = useEditChecklist(tutorial);
  const [state, formAction, pending] = useActionForm<FormState, FormData>(action, undefined, ask && (() => ask("Save changes")));
  const fe = state?.fieldErrors ?? {};
  const [live, setLive] = useState(look.sellLive);
  const [kind, setKind] = useState(look.kind);
  const [titleLength, setTitleLength] = useState((look.title === "Untitled look" ? "" : look.title).length);
  // Changed since it was last saved (LookSteps saves it before moving on, and asks before the page is left): saved
  // again once an answer says so.
  const [dirty, setDirty] = useState(false);
  const [answer, setAnswer] = useState(state);
  // The fields keep what was typed, so the code is the one they opened with, then each save's (not the page's newest).
  const [shownBase, setShownBase] = useState(base);
  if (state !== answer) {
    setAnswer(state);
    if (state?.ok) setDirty(false);
    if (state?.ok && state.base) setShownBase(state.base);
  }
  return (
    <form
      onSubmit={formAction}
      onInput={() => setDirty(true)}
      onChange={() => setDirty(true)}
      data-draft=""
      data-dirty={dirty ? "" : undefined}
      className="@container flex flex-col gap-6"
    >
      <input type="hidden" name="base" value={shownBase} />
      <div>
        <label htmlFor="title" className="field-label">{DW.title.label}</label>
        <input
          id="title"
          name="title"
          defaultValue={look.title === "Untitled look" ? "" : look.title}
          maxLength={LOOK_TITLE_MAX}
          onChange={(e) => setTitleLength(e.target.value.length)}
          placeholder={DW.title.placeholder}
          className="input"
          aria-describedby="title-count title-err"
          aria-invalid={!!fe.title}
        />
        {/* The count, out of the most it takes, as for the bio: bolder once it's full. */}
        <p id="title-count" className={`field-hint text-right tabular-nums ${titleLength >= LOOK_TITLE_MAX ? "font-semibold text-rose-800" : ""}`}>
          {titleLength} of {LOOK_TITLE_MAX}
        </p>
        <Err id="title-err" msg={fe.title} />
      </div>
      <div className="grid gap-5 @md:grid-cols-2">
        <div>
          <label htmlFor="kind" className="field-label">{DW.kind.label}</label>
          <select id="kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value)} className="input" aria-describedby="kind-hint">
            {kinds.map((k) => (
              <option key={k.value} value={k.value}>{k.label}</option>
            ))}
          </select>
          <p id="kind-hint" className="field-hint">
            {kind === "full" ? DW.kind.full : DW.kind.other(kinds.find((k) => k.value === kind)?.hint ?? "")}
          </p>
        </div>
        <div>
          <label htmlFor="difficulty" className="field-label">{DW.difficulty.label}</label>
          <select id="difficulty" name="difficulty" defaultValue={look.difficulty} className="input">
            {DW.difficulty.options.map((d) => (
              <option key={d.value} value={d.value}>{d.label}</option>
            ))}
          </select>
        </div>
      </div>
      <PickUpTo id="tags" name="tags" legend={DW.tags.legend} options={tags} initial={look.tags} max={LOOK_TAGS_MAX} error={fe.tags} />
      <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0" aria-describedby="teach-err">
        <legend className="field-label mb-1">{DW.teach.legend}</legend>
        <TeachOption
          name="sellTutorial"
          checked={tutorial}
          onChange={setTutorial}
          title={DW.tutorial.title}
          hint={DW.tutorial.hint}
        >
          <PriceField id="price" kind="tutorial" label={DW.tutorial.price.label} defaultValue={look.price} placeholder={DW.tutorial.price.placeholder} error={fe.price} />
        </TeachOption>
        <TeachOption
          name="sellLive"
          checked={live}
          onChange={setLive}
          title={DW.live.title}
          hint={DW.live.hint}
        >
          <div>
            <label htmlFor="liveMinutes" className="field-label">{DW.live.length.label}</label>
            <select id="liveMinutes" name="liveMinutes" defaultValue={look.liveMinutes ?? DEFAULT_LIVE_LENGTH} className="input" aria-describedby="liveMinutes-hint liveMinutes-err">
              {/* A length set before the lengths changed (the user, 2026-12-15) shows, but can't be saved again. */}
              {look.liveMinutes && !(LIVE_LENGTHS as readonly number[]).includes(look.liveMinutes) && (
                <option value={look.liveMinutes} disabled>{DW.live.length.gone(lengthWords(look.liveMinutes))}</option>
              )}
              {LIVE_LENGTHS.map((m) => <option key={m} value={m}>{lengthWords(m)}</option>)}
            </select>
            <p id="liveMinutes-hint" className="field-hint">
              {DW.live.length.hint}
            </p>
            <Err id="liveMinutes-err" msg={fe.liveMinutes} />
          </div>
          <PriceField id="livePrice" name="livePrice" kind="live" label={DW.live.price.label} defaultValue={look.livePrice} placeholder={DW.live.price.placeholder} error={fe.livePrice} />
          {!liveOn && (
            <p className="notice notice-info text-small @lg:col-span-2">
              {DW.live.off.before}{" "}
              <Link href={DW.live.off.href} className="link font-semibold">{DW.live.off.link}</Link>
            </p>
          )}
        </TeachOption>
        {published && look.sellLive && !live && waiting > 0 && (
          <p className="notice notice-warn text-small" role="status">
            {stopWords(waiting)}
          </p>
        )}
        {/* Taught both ways, a look counts as 2 of the artist's looks (the user, 2026-12-18: "it should count twice"), once
            it's published: a draft is free (the user, 2026-12-19). */}
        {tutorial && live && (
          <p className="field-hint" role="status">
            {DW.both(published).text}{" "}
            <Link href={DW.both(published).href} className="link font-semibold">{DW.both(published).link}</Link>
          </p>
        )}
        <Err id="teach-err" msg={fe.teach} />
      </fieldset>
      <Status state={state} />
      {!inSteps && (
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn btn-primary" disabled={pending}>{pending ? DW.save.saving : published ? DW.save.published : DW.save.draft}</button>
          {!published && <p className="text-small text-ink-2">{DW.save.anyTime}</p>}
        </div>
      )}
    </form>
  );
}

// ---------- Media ----------

function upload(url: string, body: Blob, onProgress: (p: number) => void): Promise<{ ok: boolean; status: number; error?: string }> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("Content-Type", body.type);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let body: { error?: string } = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {}
      resolve({ ok: xhr.status < 300, status: xhr.status, error: body.error });
    };
    xhr.onerror = () => resolve({ ok: false, status: 0, error: "Upload failed. Check your connection and try again." });
    xhr.send(body);
  });
}

type LookPhotoSlot = keyof typeof LOOK_PHOTOS;
type SlotState = { preview: string | null; msg: string; busy: boolean };

/**
 * A look's before and after photos, straight on: the artist bare-faced, then wearing the look. Learners see the two
 * side by side, so they show here the way learners will see them, with a row under the pair to take or upload each.
 * They're taken for this look: the photo from making a face profile is never shown. Each saves as soon as it's ready.
 * They can change at any time: learners who bought or booked the look keep the photos they saw (lib/snapshots.ts).
 */
export function LookPhotos({ lookId, before, after }: { lookId: string; before: string | null; after: string | null }) {
  const router = useRouter();
  const start = (url: string | null): SlotState => ({ preview: url, msg: url ? PSW.added : PSW.none, busy: false });
  const [slots, setSlots] = useState<Record<LookPhotoSlot, SlotState>>({ before: start(before), front: start(after) });
  const update = (slot: LookPhotoSlot, next: Partial<SlotState>) => setSlots((s) => ({ ...s, [slot]: { ...s[slot], ...next } }));
  // On a tutorial on sale, a new photo is saved only once the checklist is ticked (EditChecklist.tsx).
  const ask = useEditChecklist();

  async function onFile(slot: LookPhotoSlot, f: File) {
    const saved = slots[slot].preview;
    update(slot, { busy: true, msg: PSW.preparing });
    try {
      const img = await prepareImage(f);
      update(slot, { preview: img.url, msg: ask ? PSW.waitingChecklist : PSW.uploading });
      const ticked = ask ? await ask(PSW.save) : [];
      if (!ticked) {
        update(slot, { preview: saved, msg: PSW.notSaved, busy: false });
        return;
      }
      const checklist = ticked.length ? `&checklist=${encodeURIComponent(ticked.join(","))}` : "";
      const res = await upload(`/api/looks/${lookId}/media?slot=${slot}${checklist}`, img.blob, (p) => update(slot, { msg: PSW.uploadingPercent(p) }));
      // A photo that wasn't saved doesn't stay on show: the one learners see comes back.
      update(slot, res.ok ? { msg: PSW.added } : { preview: saved, msg: res.error ?? PSW.failed });
      if (res.ok) router.refresh();
    } catch {
      update(slot, { msg: PSW.cantOpen });
    }
    update(slot, { busy: false });
  }

  const order = ["before", "front"] as const;
  // One bold button at a time: taking the first photo still missing, before first.
  const next = order.find((slot) => !slots[slot].preview);
  return (
    <div className="flex flex-col gap-8">
      {/* The pair, as on learners' cards: one photo cut in two, round outer corners and tight inner ones. 4:5, as it
          was before the phone photos went to 3:4 (the user, 2026-12-19: "the side by side before/after pictures when an
          artist is uploading a look should remain the same"). */}
      <div className="grid max-w-[24rem] grid-cols-2 gap-1.5">
        {order.map((slot, i) => (
          <figure
            key={slot}
            className="relative aspect-[4/5] overflow-hidden bg-blush-100"
            style={{ borderRadius: i === 0 ? "22px 6px 6px 22px" : "6px 22px 22px 6px" }}
          >
            {slots[slot].preview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={slots[slot].preview!} alt={LOOK_PHOTOS[slot].alt} className="absolute inset-0 size-full object-cover" />
            ) : (
              <span className="flex size-full items-center justify-center border border-dashed border-line-strong/60 p-4 text-center text-label text-ink-3" style={{ borderRadius: "inherit" }}>
                No photo yet
              </span>
            )}
            <figcaption className="photo-tag">{LOOK_PHOTOS[slot].label}</figcaption>
          </figure>
        ))}
      </div>
      {order.map((slot) => {
        const s = slots[slot];
        const copy = LOOK_PHOTOS[slot];
        return (
          <div key={slot} role="group" aria-labelledby={`photo-${slot}`} className="border-t border-line pt-5">
            <h3 id={`photo-${slot}`} className="text-body text-ink-2">
              <span className="font-semibold text-ink">{copy.label}:</span> {copy.what}
            </h3>
            <div className="mt-3">
              <PhotoSource
                onFile={(f) => onFile(slot, f)}
                title={copy.title}
                tip={copy.tip}
                guide
                take={PSW.take(!!s.preview)}
                upload={PSW.upload(!!s.preview)}
                primary={slot === next ? "take" : "none"}
                disabled={s.busy}
                stack
              />
            </div>
            <p className="mt-2 text-small text-ink-2" aria-live="polite">
              {s.msg}
            </p>
          </div>
        );
      })}
    </div>
  );
}

/** How long a video file is, read by the browser before it's uploaded; null if this browser can't tell. */
function readDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    const url = URL.createObjectURL(file);
    let settled = false;
    const done = (d: number | null) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      resolve(d);
    };
    v.preload = "metadata";
    v.onloadedmetadata = () => done(Number.isFinite(v.duration) && v.duration > 0 ? v.duration : null);
    v.onerror = () => done(null);
    setTimeout(() => done(null), 8000);
    v.src = url;
  });
}

/** An unfinished upload this browser started, so the page can offer to carry it on. */
type Unfinished = { id: string; name: string; size: number };
const unfinishedKey = (lookId: string) => `blurbule-upload:${lookId}`;

function readUnfinished(lookId: string): Unfinished | null {
  try {
    const saved = JSON.parse(localStorage.getItem(unfinishedKey(lookId)) ?? "null");
    return saved && typeof saved.id === "string" && typeof saved.name === "string" && typeof saved.size === "number" ? saved : null;
  } catch {
    return null;
  }
}

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new DOMException("Stopped", "AbortError"));
    });
  });

const backOnline = (signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (navigator.onLine) return resolve();
    const done = () => {
      window.removeEventListener("online", done);
      resolve();
    };
    window.addEventListener("online", done);
    signal.addEventListener("abort", () => {
      window.removeEventListener("online", done);
      reject(new DOMException("Stopped", "AbortError"));
    });
  });

/** Sends one piece of a video straight to storage, at the link the site gave for it, reporting how much has gone. */
function sendPart(link: string, piece: Blob, onSent: (bytes: number) => void, signal: AbortSignal) {
  return new Promise<number>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", link);
    xhr.timeout = 180_000;
    xhr.upload.onprogress = (e) => onSent(e.loaded);
    xhr.onload = () => resolve(xhr.status);
    xhr.onerror = xhr.ontimeout = () => reject(new Error("network"));
    xhr.onabort = () => reject(new DOMException("Stopped", "AbortError"));
    signal.addEventListener("abort", () => xhr.abort());
    xhr.send(piece);
  });
}

/** An upload that can't go on, with what to tell the artist. */
class UploadStopped extends Error {}

/** How many pieces go up at once: enough to fill a fast connection, few enough not to starve a slow one. */
const PARTS_AT_ONCE = 3;

type Sending = { sent: number; size: number; offline: boolean; startedAt: number; startBytes: number; rate: number };

/** The upload with more of it sent, and how fast it's going (bytes a second) since this visit's first piece. */
function progressed(s: Sending, sent: number, now: number): Sending {
  const elapsed = (now - s.startedAt) / 1000;
  return { ...s, sent, rate: elapsed > 3 ? (sent - s.startBytes) / elapsed : 0 };
}

/**
 * Uploads a tutorial video in pieces (api/uploads), carrying on from the last piece that arrived after a dropped
 * connection, a reload or a closed laptop, then hands it to our server to compress. The player itself is in the
 * chapters editor above this. While the server compresses a new video, this shows how far it has got. A look on sale, or
 * off sale until it's fixed, takes a new video only once its artist has ticked the checklist (lib/checklists.ts). A new
 * video can go up even once learners have bought the tutorial: they keep the one they bought (lib/snapshots.ts).
 */
export function VideoUploader({
  lookId,
  kind = null,
  hasVideo,
  processing,
  failed,
  tickFirst = null,
  fixing = false,
}: {
  lookId: string;
  /** What the look covers, which the checklist names (lib/look-kinds.ts). */
  kind?: string | null;
  hasVideo: boolean;
  /** Our team asked for a fix, or holds the look until it's fixed: a new video goes to learners who bought the one it fixes. */
  fixing?: boolean;
  /** The checklist comes before the upload: the look is on sale ("published"), or off sale until it's fixed ("held"). */
  tickFirst?: "published" | "held" | null;
  /** Our server is compressing a new video for this look: how far it has got (0–1), or null while it waits its turn. */
  processing: { progress: number | null } | null;
  /** Why the last video couldn't be used, if it couldn't. */
  failed: string | null;
}) {
  const router = useRouter();
  const [sending, setSending] = useState<Sending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unfinished, setUnfinished] = useState<(Unfinished & { received: number }) | null>(null);
  const stopRef = useRef<{ controller: AbortController; id: string | null } | null>(null);
  const [ticked, toggle] = useTicks();
  const [asking, setAsking] = useState(false);
  const checklist = tutorialChecklist(kind);
  const allTicked = checklist.every((i) => ticked.has(i.id));

  // An upload this browser didn't finish, if the server still has it: offered to carry on.
  useEffect(() => {
    const saved = readUnfinished(lookId);
    if (!saved) return;
    let live = true;
    fetch(`/api/uploads/${saved.id}`)
      .then(async (res) => {
        if (!live) return;
        if (res.status === 404) return localStorage.removeItem(unfinishedKey(lookId));
        if (res.ok) {
          const { received } = (await res.json()) as { received: number };
          setUnfinished({ ...saved, received });
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [lookId]);

  // While our video worker makes it ready, the page asks how it's getting on every few seconds (a small request, not
  // the whole page; none while the tab is out of sight), and is drawn again once it's ready or couldn't be used.
  const isProcessing = !!processing;
  const [progressNow, setProgressNow] = useState<number | null>(null);
  useEffect(() => {
    if (!isProcessing) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(timer);
      if (!stopped && document.visibilityState === "visible") timer = setTimeout(check, 4000);
    };
    async function check() {
      try {
        const res = await fetch(`/api/looks/${lookId}/video`, { cache: "no-store" });
        if (res.ok) {
          const state = (await res.json()) as { processing: { progress: number | null } | null };
          if (stopped) return;
          if (state.processing) setProgressNow(state.processing.progress);
          else router.refresh();
        }
      } catch {
        // Offline for a moment: it asks again shortly.
      }
      later();
    }
    const onShow = () => {
      if (document.visibilityState !== "visible") return;
      clearTimeout(timer);
      void check();
    };
    document.addEventListener("visibilitychange", onShow);
    later();
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onShow);
      setProgressNow(null);
    };
  }, [isProcessing, lookId, router]);
  // How far it's got: the latest answer, or what the page was drawn with if that's further on.
  const progress = processing ? Math.max(progressNow ?? 0, processing.progress ?? 0) || null : null;

  // Leaving mid-upload asks first. It can be carried on later, but it's easy to close a tab by accident.
  useEffect(() => {
    if (!sending) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [sending]);

  async function upload(file: File) {
    setError(null);
    const seconds = await readDuration(file);
    if (file.size > VIDEO_LIMITS.uploadBytes) return setError(VW.tooLarge);
    if (seconds && seconds > VIDEO_LIMITS.seconds + LENGTH_GRACE_SECONDS) {
      return setError(VW.tooLong(Math.round(seconds / 60)));
    }
    const controller = new AbortController();
    stopRef.current = { controller, id: null };
    const { signal } = controller;
    try {
      const res = await fetch("/api/uploads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lookId, name: file.name, size: file.size, type: file.type, seconds, ...(tickFirst ? { checklist: [...ticked] } : {}) }),
        signal,
      });
      const start = (await res.json().catch(() => ({}))) as { id?: string; partBytes?: number; parts?: { part: number; size: number }[]; error?: string };
      if (!res.ok || !start.id || !start.partBytes) return setError(start.error ?? VW.couldntStart);
      const id = start.id;
      const partBytes = start.partBytes;
      stopRef.current.id = id;
      setAsking(false);
      localStorage.setItem(unfinishedKey(lookId), JSON.stringify({ id, name: file.name, size: file.size }));
      setUnfinished(null);

      // The pieces storage already has (when carrying on) count as sent; the rest go up a few at a time.
      const count = Math.ceil(file.size / partBytes);
      const sizeOf = (n: number) => Math.min(partBytes, file.size - (n - 1) * partBytes);
      const done = new Set((start.parts ?? []).filter((p) => p.size === sizeOf(p.part)).map((p) => p.part));
      let doneBytes = [...done].reduce((s, n) => s + sizeOf(n), 0);
      const going = new Map<number, number>();
      const report = () => {
        const now = Date.now();
        const sent = doneBytes + [...going.values()].reduce((a, b) => a + b, 0);
        setSending((s) => s && progressed(s, sent, now));
      };
      setSending({ sent: doneBytes, size: file.size, offline: false, startedAt: Date.now(), startBytes: doneBytes, rate: 0 });

      const links = new Map<number, string>();
      let fetching: Promise<void> | null = null;
      let failures = 0;
      /** Links for `first` and the next pieces still waiting, one request for up to 10, shared by every sender. */
      const getLinks = async (first: number, waiting: number[]) => {
        while (fetching) await fetching;
        if (links.has(first)) return;
        fetching = (async () => {
          const want = [first, ...waiting.filter((n) => n !== first && !links.has(n)).slice(0, 9)];
          const r = await fetch(`/api/uploads/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ parts: want }), signal });
          const body = (await r.json().catch(() => ({}))) as { links?: Record<string, string>; error?: string };
          if (r.status === 401 || r.status === 404) {
            if (r.status === 404) localStorage.removeItem(unfinishedKey(lookId));
            throw new UploadStopped(body.error ?? VW.stoppedAgain);
          }
          if (!r.ok || !body.links) throw new Error("links");
          for (const [n, link] of Object.entries(body.links)) links.set(Number(n), link);
        })();
        try {
          await fetching;
        } finally {
          fetching = null;
        }
      };
      /** Sends every piece in `todo`, PARTS_AT_ONCE at a time, trying a piece again after a dropped connection. */
      const sendAll = async (todo: number[]) => {
        const waiting = [...todo];
        const sender = async () => {
          for (let n = waiting.shift(); n !== undefined; n = waiting.shift()) {
            let refused = 0;
            for (;;) {
              if (!navigator.onLine) {
                setSending((s) => s && { ...s, offline: true });
                await backOnline(signal);
                setSending((s) => s && { ...s, offline: false });
              }
              try {
                if (!links.has(n)) await getLinks(n, waiting);
                const from = (n - 1) * partBytes;
                const part = n;
                const status = await sendPart(links.get(n)!, file.slice(from, from + sizeOf(n)), (b) => {
                  going.set(part, b);
                  report();
                }, signal);
                going.delete(n);
                if (status >= 200 && status < 300) {
                  done.add(n);
                  doneBytes += sizeOf(n);
                  failures = 0;
                  report();
                  break;
                }
                // A link that's stopped working (an hour has passed): a new one, once.
                if (status === 403 && ++refused === 1) {
                  links.delete(n);
                  continue;
                }
                throw new Error(`storage ${status}`);
              } catch (err) {
                going.delete(n);
                if (signal.aborted || err instanceof UploadStopped) throw err;
                if (++failures > 8) throw new UploadStopped(VW.stoppedConnection);
                links.delete(n);
                setSending((s) => s && { ...s, offline: true });
                await pause(Math.min(30_000, 1000 * 2 ** (failures - 1)), signal);
                setSending((s) => s && { ...s, offline: false });
              }
            }
          }
        };
        await Promise.all(Array.from({ length: PARTS_AT_ONCE }, sender));
      };

      await sendAll(Array.from({ length: count }, (_, i) => i + 1).filter((n) => !done.has(n)));
      // Every piece is in: the site has storage join them, and queues the video to be made ready.
      let asked = false;
      for (let tries = 0; ; tries++) {
        let fin: Response;
        try {
          fin = await fetch(`/api/uploads/${id}`, { method: "PATCH", signal });
        } catch (err) {
          if (signal.aborted || tries >= 4) throw err;
          asked = true;
          await pause(2000 * (tries + 1), signal);
          continue;
        }
        const body = (await fin.json().catch(() => ({}))) as { missing?: number[]; busy?: boolean; error?: string };
        if (fin.ok || body.busy) break;
        // Asked before and the answer was lost: it finished then.
        if (fin.status === 404 && asked) break;
        if (fin.status === 409 && body.missing?.length && tries < 3) {
          for (const n of body.missing) if (done.delete(n)) doneBytes -= sizeOf(n);
          report();
          await sendAll(body.missing.filter((n) => n >= 1 && n <= count));
          continue;
        }
        if (fin.status === 404) localStorage.removeItem(unfinishedKey(lookId));
        throw new UploadStopped(body.error ?? VW.stoppedCarryOn);
      }
      localStorage.removeItem(unfinishedKey(lookId));
      router.refresh();
    } catch (err) {
      if (err instanceof UploadStopped) setError(err.message);
      else if (!(err instanceof DOMException && err.name === "AbortError")) setError(VW.stoppedCarryOn);
    } finally {
      setSending(null);
      stopRef.current = null;
    }
  }

  async function cancel() {
    const current = stopRef.current;
    current?.controller.abort();
    const id = current?.id ?? unfinished?.id;
    localStorage.removeItem(unfinishedKey(lookId));
    setUnfinished(null);
    if (id) await fetch(`/api/uploads/${id}`, { method: "DELETE" }).catch(() => {});
  }

  const share = sending ? sending.sent / sending.size : 0;
  const busy = !!sending;
  const pickLabel = busy ? VW.pick.uploading : unfinished ? VW.pick.same : hasVideo ? VW.pick.replace : processing ? VW.pick.different : VW.pick.upload;
  const fileInput = (disabled: boolean) => (
    <input
      type="file"
      accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.m4v,.webm"
      className="sr-only"
      disabled={disabled}
      onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (f) void upload(f);
      }}
    />
  );
  return (
    // Marked while a video goes up, so moving on from its step doesn't ask for the checklist yet (VideoCheckFirst).
    <div className="flex flex-col gap-3" data-uploading={busy ? "" : undefined}>
      {processing && !busy && (
        <div className="flex max-w-[560px] flex-col gap-2" role="status">
          <p className="text-body font-semibold text-ink">
            {VW.ready(progress ? Math.round(progress * 100) : null)}
          </p>
          <div className="h-2 overflow-hidden rounded-full bg-blush-100" aria-hidden>
            <div className="h-full bg-rose-700 transition-[width] duration-700" style={{ width: `${Math.max(3, (progress ?? 0) * 100)}%` }} />
          </div>
          <p className="field-hint">{VW.readyHint(hasVideo)}</p>
        </div>
      )}
      {failed && !processing && !busy && !error && !unfinished && (
        <div className="notice notice-error max-w-[560px]" role="alert">
          <p className="font-semibold">{VW.failedTitle}</p>
          <p className="mt-1">
            {failed}
            {hasVideo ? VW.failedKept : ""}
          </p>
        </div>
      )}
      {unfinished && !busy && (
        <p className="notice notice-info max-w-[560px]" role="status">
          {VW.unfinished.stoppedAt(unfinished.name, Math.floor((unfinished.received / unfinished.size) * 100))}{" "}
          <button type="button" className="link" onClick={cancel}>{VW.unfinished.startOver}</button>
        </p>
      )}
      {tickFirst && !busy ? (
        asking ? (
          <div id={`tick-${lookId}`} className="card flex max-w-[560px] flex-col gap-5 p-5 md:p-6">
            <div>
              <p className="font-semibold text-ink">{VW.tickFirst.title}</p>
              <p className="mt-1 text-small text-ink-2">{tickFirst === "held" ? VW.tickFirst.held : VW.tickFirst.published}</p>
            </div>
            <fieldset>
              <legend className="sr-only">{VW.tickFirst.legend}</legend>
              <ChecklistBoxes items={checklist} ticked={ticked} onToggle={toggle} />
            </fieldset>
            <div className="flex flex-wrap items-center gap-3">
              <label className={`btn btn-primary cursor-pointer self-start has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 ${FILE_FOCUS}`}>
                {unfinished ? VW.pick.same : VW.tickFirst.choose}
                {fileInput(!allTicked)}
              </label>
              <button type="button" className="btn btn-ghost" onClick={() => setAsking(false)}>
                {VW.tickFirst.notNow}
              </button>
            </div>
            {!allTicked && <p className="field-hint -mt-2">{VW.tickFirst.tickEach}</p>}
          </div>
        ) : (
          <button
            type="button"
            className={`btn ${hasVideo || processing ? "btn-ghost -ml-3.5" : "btn-primary"} self-start`}
            aria-expanded={false}
            aria-controls={`tick-${lookId}`}
            onClick={() => setAsking(true)}
          >
            {pickLabel}
          </button>
        )
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          {/* No video yet: uploading one is the step's main action, ahead of "Next" (design review, 2026-12-19). */}
          <label className={`btn ${hasVideo || processing ? "btn-ghost -ml-3.5" : "btn-primary"} cursor-pointer self-start has-[:disabled]:cursor-wait ${FILE_FOCUS}`}>
            {pickLabel}
            {fileInput(busy)}
          </label>
          {busy && (
            <button type="button" className="btn btn-ghost" onClick={cancel}>
              {VW.cancel}
            </button>
          )}
        </div>
      )}
      {sending && (
        <div className="flex max-w-[560px] flex-col gap-2">
          <div role="progressbar" aria-valuenow={Math.round(share * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={VW.progressLabel} className="h-2 overflow-hidden rounded-full bg-blush-100">
            <div className="h-full bg-rose-700 transition-[width]" style={{ width: `${share * 100}%` }} />
          </div>
          <p className="text-label text-ink-2" aria-live="polite">
            {sending.offline ? VW.offline : VW.sent(sending.sent, sending.size, sending.rate ? (sending.size - sending.sent) / sending.rate : null)}
          </p>
        </div>
      )}
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      <p className="field-hint">{VW.hint(hasVideo, fixing)}</p>
    </div>
  );
}

/** The focus ring of a button that's a label around a hidden file input. */
const FILE_FOCUS = "has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-3 has-[:focus-visible]:outline-rose-700";

// ---------- Products ----------

/** A product already on the look, as its Edit form starts (ProductActions). */
export type EditableProduct = { id: string; category: string; brand: string; name: string; shade: string; url: string; chapterId: string | null };

/** Whether the Edit form still holds the product as it was (spaces at the ends don't count), so saving changes nothing. */
function sameProduct(form: HTMLFormElement, p: EditableProduct) {
  const f = new FormData(form);
  const v = (k: string) => String(f.get(k) ?? "").trim();
  return v("category") === p.category && v("brand") === p.brand && v("name") === p.name && v("shade") === p.shade && v("url") === p.url && (v("chapterId") || null) === (p.chapterId ?? null);
}

export function ProductForm({
  lookId,
  chapters,
  categories,
  product,
  onDone,
}: {
  lookId: string;
  chapters: { id: string; label: string }[];
  categories: string[];
  /** Given: the form changes this product (filled in with it) instead of adding one. */
  product?: EditableProduct;
  /** After a change is saved, or on Cancel. */
  onDone?: () => void;
}) {
  const action = useMemo(() => (product ? updateProduct.bind(null, lookId, product.id) : addProduct.bind(null, lookId)), [lookId, product]);
  // On a tutorial on sale, the checklist comes first (EditChecklist.tsx).
  const ask = useEditChecklist();
  const formRef = useRef<HTMLFormElement>(null);
  // Changing a product and then saving it just as it was: nothing to tick, the server says there's nothing to save.
  const askFirst = ask && (() => (product && formRef.current && sameProduct(formRef.current, product) ? Promise.resolve([] as string[]) : ask(product ? PW.editAct : PW.add)));
  const [state, formAction, pending] = useActionForm<FormState, FormData>(action, undefined, askFirst);
  // Each form's own ids: the add form's, or one per product being changed.
  const k = product ? `pe-${product.id}` : "p";
  const fe = state?.fieldErrors ?? {};
  // Something typed in and not added yet: leaving the page asks first (LookSteps), and Save draft says so.
  const [dirty, setDirty] = useState(false);
  const [answer, setAnswer] = useState(state);
  if (state !== answer) {
    setAnswer(state);
    if (state?.ok) setDirty(false);
  }
  useEffect(() => {
    if (!state?.ok) return;
    if (product) onDone?.();
    else formRef.current?.reset();
  }, [state, product, onDone]);
  return (
    <form
      ref={formRef}
      onSubmit={formAction}
      onInput={() => setDirty(true)}
      data-dirty={dirty ? "" : undefined}
      data-dirty-note={product ? PW.notSaved : PW.notAdded}
      className="@container flex flex-col gap-4"
    >
      <div className="grid gap-4 @xl:grid-cols-3">
        <div>
          <label htmlFor={`${k}-category`} className="field-label">{PW.category.label}</label>
          <select id={`${k}-category`} name="category" defaultValue={product?.category ?? ""} className="input">
            <option value="" disabled>{PW.category.choose}</option>
            {categories.map((c) => <option key={c}>{c}</option>)}
          </select>
          <Err id={`${k}-category-err`} msg={fe.category} />
        </div>
        <div>
          <label htmlFor={`${k}-brand`} className="field-label">{PW.brand.label}</label>
          <input id={`${k}-brand`} name="brand" className="input" placeholder={PW.brand.placeholder} defaultValue={product?.brand} />
          <Err id={`${k}-brand-err`} msg={fe.brand} />
        </div>
        <div>
          <label htmlFor={`${k}-shade`} className="field-label">{PW.shade.label} <span className="font-normal text-ink-3">{PW.shade.optional}</span></label>
          <input id={`${k}-shade`} name="shade" className="input" placeholder={PW.shade.placeholder} defaultValue={product?.shade} />
        </div>
      </div>
      <div className={`grid gap-4 ${chapters.length ? "@xl:grid-cols-[minmax(0,1fr)_minmax(0,13rem)]" : ""}`}>
        <div>
          <label htmlFor={`${k}-name`} className="field-label">{PW.name.label} <span className="font-normal text-ink-3">{PW.name.optional}</span></label>
          <input id={`${k}-name`} name="name" className="input" placeholder={PW.name.placeholder} defaultValue={product?.name} />
          <Err id={`${k}-name-err`} msg={fe.name} />
        </div>
        {chapters.length > 0 && (
          <div>
            <label htmlFor={`${k}-chapter`} className="field-label">{PW.step.label}</label>
            <select id={`${k}-chapter`} name="chapterId" defaultValue={product?.chapterId ?? ""} className="input">
              <option value="">{PW.step.none}</option>
              {chapters.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </div>
        )}
      </div>
      <div>
        <label htmlFor={`${k}-url`} className="field-label">{PW.url.label}</label>
        <input id={`${k}-url`} name="url" type="url" inputMode="url" className="input" placeholder={PW.url.placeholder} defaultValue={product?.url} aria-describedby={`${k}-url-hint ${k}-url-err`} />
        <p id={`${k}-url-hint`} className="field-hint">
          {PW.url.hint}
        </p>
        <Err id={`${k}-url-err`} msg={fe.url} />
      </div>
      <Status state={state} />
      {product ? (
        <div className="flex flex-wrap gap-3">
          <button className="btn btn-primary" disabled={pending}>{pending ? PW.adding : PW.save}</button>
          <button type="button" className="btn btn-secondary" onClick={onDone} disabled={pending}>{PW.cancel}</button>
        </div>
      ) : (
        <button className="btn btn-primary self-start" disabled={pending}>{pending ? PW.adding : PW.add}</button>
      )}
    </form>
  );
}

/**
 * The editor's step that fixes a problem with publishing (lib/studio.ts publishProblems), as a link that opens it
 * (LookSteps): the checklist under the video, the timestamps beside it, or the step itself.
 */
function problemLink(p: string) {
  const to = problemTarget(p, CHECKLIST_PROBLEM, CHAPTERS_PROBLEM);
  if (!to) return null;
  // Outside the look: the artist profile, or the Looks page's look spots (SlideIntoView), the buy form open.
  if ("href" in to) return to.href;
  return `#${to.part ?? to.step}`;
}

export function PublishForm({ lookId, problems, doubleCheck = [] }: { lookId: string; problems: string[]; doubleCheck?: string[] }) {
  const action = useMemo(() => publishLook.bind(null, lookId), [lookId]);
  const [state, formAction, pending] = useActionForm<FormState, FormData>(action, undefined);
  return (
    <form onSubmit={formAction} className="flex flex-col gap-3">
      {problems.length > 0 && (
        <ul role="list" className="flex flex-col gap-1.5 text-small">
          {problems.map((p) => {
            const href = problemLink(p);
            return (
              <li key={p} className="flex gap-2.5">
                <span aria-hidden className="mt-1 size-4 shrink-0 rounded-full border-2 border-line-strong" />
                {href ? (
                  <a href={href} className="link">
                    {p}
                  </a>
                ) : (
                  p
                )}
              </li>
            );
          })}
        </ul>
      )}
      {/* Links the checker couldn't match: a warning, not something in the way (the user, 2027-01-01: "it should just
          warn to double-check"). It takes them to the Products step, like the list above. */}
      {doubleCheck.length > 0 && (
        <p className="flex gap-2.5 text-small text-ink-2">
          <AlertCircle className="mt-0.5 size-5 text-amber" />
          <span>
            <a href="#products" className="link">
              {PUBLISH_WORDS.doubleCheck(doubleCheck).link}
            </a>
            {PUBLISH_WORDS.doubleCheck(doubleCheck).rest}
          </span>
        </p>
      )}
      <Status state={state} />
      <button className="btn btn-primary" disabled={pending || problems.length > 0}>
        {pending ? PUBLISH_WORDS.publishing : PUBLISH_WORDS.publish}
      </button>
    </form>
  );
}

// ---------- Live ----------

export function LiveSettingsForm({
  enabled,
  consented,
  card,
  waiting = 0,
}: {
  enabled: boolean;
  consented: boolean;
  /** The card fees are charged to ("Visa ending 4242"), saved on the Payouts page; null when there's none yet. */
  card: string | null;
  /** Requests waiting for the artist's answer: declined if they turn live sessions off (lib/off-sale.ts). */
  waiting?: number;
}) {
  const [state, action, pending] = useActionForm<FormState, FormData>(saveLiveSettings, undefined);
  const fe = state?.fieldErrors ?? {};
  // The agreement only matters once live sessions are offered: until then it's greyed out and not sent. Each look taught
  // live has its own length and price, set on the look (the user, 2026-12-12).
  const [on, setOn] = useState(enabled);
  return (
    <form onSubmit={action} className="flex flex-col gap-5">
      <div>
        <label className="-my-2.5 flex items-center gap-3 py-2.5 font-semibold">
          <input type="checkbox" name="enabled" checked={on} onChange={(e) => setOn(e.target.checked)} className="size-6 accent-[var(--berry)]" />
          {LSW.offer}
        </label>
        {!on && <p className="field-hint ml-9">{LSW.offHint}</p>}
        {enabled && !on && (
          <p className="notice notice-warn mt-3 text-small" role="status">
            {waiting > 0 ? stopWords(waiting) : LSW.stillGo}
          </p>
        )}
      </div>
      <fieldset disabled={!on} className="group m-0 flex min-w-0 flex-col gap-5 border-0 p-0 transition-opacity duration-150 disabled:opacity-50">
        <label className="card flex cursor-pointer gap-3 p-4 group-disabled:cursor-not-allowed">
          <input type="checkbox" name="recordingConsent" defaultChecked={consented} className="mt-1 size-5 shrink-0 accent-[var(--berry)]" />
          <span className="text-small">{LSW.consent}</span>
        </label>
        <Err id="consent-err" msg={fe.recordingConsent} />
        {/* Fees for cancelling or not joining go to the card saved on the Payouts page (the user, 2026-12-12), which they
            agreed to as they saved it: needed before live sessions can be turned on. */}
        <p className={`notice ${card ? "notice-info" : "notice-warn"} text-small`}>
          {card ? (
            <>
              {LSW.card(card)}{" "}
              <Link href={CARD_PAGE} className="link font-semibold">
                {LSW.changeCard}
              </Link>
            </>
          ) : (
            <>
              {LSW.noCard}{" "}
              <Link href={CARD_PAGE} className="link font-semibold">
                {LSW.addCard}
              </Link>
            </>
          )}
        </p>
      </fieldset>
      <Status state={state} />
      <button className="btn btn-primary self-start" disabled={pending}>{pending ? LSW.saving : LSW.save}</button>
    </form>
  );
}
