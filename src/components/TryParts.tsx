"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useEffect, useId, useOptimistic, useRef, useState } from "react";
import { Heart, MoreDots, PhotoCamera } from "@/components/icons";
import { prepareImage } from "./PhotoSlot";
import { useActionForm } from "./useActionForm";
import {
  blockMember,
  commentOnTry,
  deleteMyTry,
  heartTry,
  removeTryComment,
  reportTryAction,
  setTryComments,
  type TryFormState,
} from "@/app/actions/tries";

// The parts of a Try that answer a tap (components/Tries.tsx lays them out; lib/tries.ts). Limits are repeated here
// from lib/tries.ts, which is server-only.
const NOTE_MAX = 280;
const COMMENT_MAX = 300;
const DETAILS_MAX = 600;

export const RULES_LINE = "Be kind: talk about the makeup, never someone’s face or body.";

const REASONS: [string, string][] = [
  ["unkind", "Unkind or bullying"],
  ["body", "It’s about someone’s face or body, not the makeup"],
  ["nudity", "Nudity or something not OK to show"],
  ["spam", "Spam, ads or links"],
  ["not_the_look", "It’s not this look"],
  ["other", "Something else"],
];

const DIALOG =
  "m-auto max-h-[calc(100dvh-24px)] w-[min(calc(100%-24px),520px)] overflow-y-auto rounded-[28px] border-0 bg-paper p-5 text-left text-ink shadow-[0_28px_70px_-28px_rgb(58_29_25/0.55)] backdrop:bg-[rgb(58_29_25/0.5)] sm:p-7";

/** Opens a dialog once it's drawn. */
/** Opens a dialog on the next frame; when it closes, focus goes back to `back` (a menu's button: the item that opened it has gone). */
const openSoon = (d: React.RefObject<HTMLDialogElement | null>, back?: HTMLElement | null) =>
  requestAnimationFrame(() => {
    const dialog = d.current;
    if (!dialog) return;
    dialog.showModal();
    if (back) dialog.addEventListener("close", () => back.isConnected && back.focus(), { once: true });
  });
const closeOf = (e: React.MouseEvent<HTMLElement>) => e.currentTarget.closest("dialog")?.close();

function Status({ state }: { state: TryFormState }) {
  if (state?.error)
    return (
      <p className="notice notice-error mt-4 text-small" role="alert">
        {state.error}
      </p>
    );
  return null;
}

// --- Posting ----------------------------------------------------------------------------------------------------------

/**
 * "Post a Try": a pop-up with the photo, a note and whether comments are off (not ticked to begin with). The photo is
 * made a JPEG of at most 1600 pixels on the device first, which also drops what's hidden in it, like where it was taken.
 */
export function PostTry({ lookId, lookTitle, className = "" }: { lookId: string; lookTitle: string; className?: string }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [asked, setAsked] = useState(false);
  const titleId = useId();
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => () => (photo ? URL.revokeObjectURL(photo.url) : undefined), [photo]);

  const choose = async (file: File | undefined) => {
    setError(null);
    if (!file) return;
    if (!file.type.startsWith("image/")) return setError("That file isn’t a photo. Choose a JPG, PNG or WebP.");
    try {
      const p = await prepareImage(file);
      setPhoto({ blob: p.blob, url: p.url });
    } catch {
      setError("That photo couldn’t be read. Try another one.");
    }
  };

  const send = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!photo) {
      setError("Add a photo of how it turned out first.");
      fileRef.current?.focus();
      return;
    }
    setSending(true);
    setError(null);
    const fd = new FormData(e.currentTarget);
    fd.delete("photo-pick");
    fd.set("photo", photo.blob, "try.jpg");
    try {
      const res = await fetch(`/api/looks/${lookId}/tries`, { method: "POST", body: fd });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; id?: string; error?: string };
      if (!res.ok || !body.ok) throw new Error(body.error ?? "That didn’t post. Try again.");
      dialog.current?.close();
      setPhoto(null);
      setNote("");
      (e.target as HTMLFormElement).reset();
      router.push(`/looks/${lookId}?try=${body.id}#try-${body.id}`, { scroll: false });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn’t post. Try again.");
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className={`btn btn-primary ${className}`}
        aria-haspopup="dialog"
        onClick={() => {
          setAsked(true);
          openSoon(dialog);
        }}
      >
        <PhotoCamera className="size-5" />
        Post a Try
      </button>
      {asked && (
        <dialog ref={dialog} aria-labelledby={titleId} className={DIALOG}>
          <form onSubmit={send} noValidate>
            <h2 id={titleId} className="display text-[22px] leading-tight text-ink">
              Post your Try
            </h2>
            <p className="mt-2 line-clamp-2 text-small text-ink-2">Show everyone how “{lookTitle}” turned out on you.</p>

            <div className="mt-5">
              <span className="field-label" id={`${titleId}-photo`}>
                Your photo
              </span>
              <div className="flex items-center gap-4">
                {photo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={photo.url} alt="Your photo, ready to post" className="aspect-[3/4] w-24 shrink-0 rounded-[16px] bg-blush-100 object-cover" />
                ) : (
                  <span aria-hidden className="grid aspect-[3/4] w-24 shrink-0 place-items-center rounded-[16px] bg-blush-100 text-rose-700">
                    <PhotoCamera className="size-7" />
                  </span>
                )}
                <div className="min-w-0">
                  <label className="btn btn-secondary btn-sm cursor-pointer has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-berry">
                    {photo ? "Choose another" : "Choose a photo"}
                    <input
                      ref={fileRef}
                      type="file"
                      name="photo-pick"
                      accept="image/jpeg,image/png,image/webp"
                      className="sr-only"
                      aria-describedby={`${titleId}-photo-hint`}
                      onChange={(ev) => void choose(ev.currentTarget.files?.[0])}
                    />
                  </label>
                  <p id={`${titleId}-photo-hint`} className="field-hint">
                    Just you, wearing the look.
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-5">
              <label htmlFor={`${titleId}-note`} className="field-label">
                Add a note (optional)
              </label>
              <textarea
                id={`${titleId}-note`}
                name="note"
                rows={4}
                maxLength={NOTE_MAX}
                value={note}
                onChange={(ev) => setNote(ev.currentTarget.value)}
                className="input"
                aria-describedby={`${titleId}-note-hint`}
              />
              <p id={`${titleId}-note-hint`} className="field-hint flex justify-between gap-3">
                <span>Like what you’d try next time.</span>
                <span className="tabular-nums" aria-live="polite">
                  {NOTE_MAX - [...note.replace(/\r\n?/g, "\n")].length} left
                </span>
              </p>
            </div>

            <label className="mt-5 flex cursor-pointer items-start gap-3">
              <input type="checkbox" name="commentsOff" value="yes" className="mt-0.5 size-5 shrink-0 accent-[var(--berry)]" />
              <span className="text-small">
                <span className="font-semibold text-ink">Turn off comments</span>
                <span className="block text-ink-2">The artist can still reply.</span>
              </span>
            </label>

            {error && (
              <p className="notice notice-error mt-5 text-small" role="alert">
                {error}
              </p>
            )}

            <p className="mt-5 text-small text-ink-2">Only Blurbule members can see it, and you can delete it anytime.</p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button className="btn btn-primary" disabled={sending}>
                {sending ? "Posting…" : "Post"}
              </button>
              <button type="button" className="btn btn-ghost" onClick={closeOf}>
                Cancel
              </button>
            </div>
          </form>
        </dialog>
      )}
    </>
  );
}

// --- Hearts ---------------------------------------------------------------------------------------------------------

/** A heart for someone else's Try: pressed or not, with how many hearts it has. On one's own, only the count. */
export function HeartButton({ tryId, hearted, count, name, own }: { tryId: string; hearted: boolean; count: number; name: string; own: boolean }) {
  const [shown, setShown] = useOptimistic({ hearted, count });
  if (own)
    return (
      <p className="inline-flex min-h-11 items-center gap-1.5 text-small text-ink-2">
        <Heart filled={count > 0} className="size-5 text-rose-700" />
        <span>
          {count} {count === 1 ? "heart" : "hearts"}
        </span>
      </p>
    );
  return (
    <form
      action={async () => {
        const on = !shown.hearted;
        startTransition(() => setShown({ hearted: on, count: shown.count + (on ? 1 : -1) }));
        await heartTry(tryId, on);
      }}
    >
      <button
        className="inline-flex min-h-11 min-w-11 items-center gap-1.5 rounded-full px-2.5 text-small font-semibold text-ink hover:bg-blush-100"
        aria-pressed={shown.hearted}
        aria-label={`Heart ${name}’s Try, ${shown.count} ${shown.count === 1 ? "heart" : "hearts"}`}
      >
        <Heart filled={shown.hearted} className="size-5 text-rose-700" />
        <span aria-hidden className="tabular-nums">
          {shown.count}
        </span>
      </button>
    </form>
  );
}

// --- Comments -------------------------------------------------------------------------------------------------------

/** A short comment, or the artist's reply. The box empties once it's posted. */
export function CommentForm({ tryId, artist, name }: { tryId: string; artist: boolean; name: string }) {
  const [state, onSubmit, pending] = useActionForm<TryFormState, FormData>(commentOnTry.bind(null, tryId), undefined);
  const [text, setText] = useState("");
  const [seen, setSeen] = useState(state);
  if (seen !== state) {
    setSeen(state);
    if (state?.ok) setText("");
  }
  const id = useId();
  const label = artist ? `Reply to ${name}` : `Comment on ${name}’s Try`;
  return (
    <form onSubmit={onSubmit} className="mt-3">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <div className="flex items-end gap-2">
        <textarea
          id={id}
          name="body"
          rows={1}
          maxLength={COMMENT_MAX}
          value={text}
          onChange={(e) => setText(e.currentTarget.value)}
          placeholder={artist ? "Leave a tip…" : "Say something kind…"}
          className="input !min-h-12 flex-1 resize-none py-2.5"
          aria-invalid={!!state?.error}
          aria-describedby={state?.error ? `${id}-err` : undefined}
        />
        <button className="btn btn-secondary btn-sm shrink-0" disabled={pending || !text.trim()}>
          {pending ? "Posting…" : artist ? "Reply" : "Post"}
        </button>
      </div>
      {state?.error && (
        <p id={`${id}-err`} className="mt-1.5 text-label text-danger" role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}

// --- The "More" menu and its pop-ups ----------------------------------------------------------------------------------

type MenuItem = { label: string; danger?: boolean; run: (trigger: HTMLElement | null) => void };

/** A small menu behind a "More" button: closes on Escape (back to the button), on a tap outside, or once an item is chosen. */
function MoreMenu({ label, items }: { label: string; items: MenuItem[] }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && d.open) {
        d.open = false;
        d.querySelector("summary")?.focus();
      }
    };
    const onPointer = (e: PointerEvent) => {
      if (d.open && !d.contains(e.target as Node)) d.open = false;
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, []);
  if (!items.length) return null;
  return (
    <details ref={ref} className="relative">
      <summary
        aria-label={label}
        className="grid size-11 cursor-pointer list-none place-items-center rounded-full text-ink-2 hover:bg-blush-100 [&::-webkit-details-marker]:hidden"
      >
        <MoreDots className="size-5" />
      </summary>
      <ul role="list" className="card absolute right-0 top-[calc(100%+4px)] z-30 w-max min-w-44 p-1.5 shadow-lift">
        {items.map((it) => (
          <li key={it.label}>
            <button
              type="button"
              className={`flex min-h-11 w-full items-center rounded-[12px] px-3.5 text-left text-small font-semibold hover:bg-blush-100 ${it.danger ? "text-danger" : "text-ink"}`}
              onClick={() => {
                if (ref.current) ref.current.open = false;
                it.run(ref.current?.querySelector("summary") ?? null);
              }}
            >
              {it.label}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Report a Try or a comment: what's wrong (one choice), and anything that helps. */
function ReportDialog({ dialogRef, tryId, commentId, what }: { dialogRef: React.RefObject<HTMLDialogElement | null>; tryId: string; commentId?: string; what: "Try" | "comment" }) {
  const [state, onSubmit, pending] = useActionForm<TryFormState, FormData>(reportTryAction, undefined);
  const [reason, setReason] = useState("");
  const id = useId();
  return (
    <dialog ref={dialogRef} aria-labelledby={id} className={DIALOG}>
      {state?.ok ? (
        <div role="status">
          <h2 id={id} className="display text-[22px] leading-tight text-ink">
            Thanks for telling us
          </h2>
          <p className="mt-2 text-small text-ink-2">Our team will take a look. We never say who reported it.</p>
          <button type="button" className="btn btn-secondary mt-5" onClick={closeOf}>
            Done
          </button>
        </div>
      ) : (
        <form onSubmit={onSubmit} noValidate>
          <input type="hidden" name="try" value={tryId} />
          {commentId && <input type="hidden" name="comment" value={commentId} />}
          <h2 id={id} className="display text-[22px] leading-tight text-ink">
            Report this {what}
          </h2>
          <p className="mt-2 text-small text-ink-2">Tell our team what’s wrong. It stays between you and us.</p>
          <fieldset className="mt-5 min-w-0">
            <legend className="field-label">What’s wrong?</legend>
            <div className="grid gap-2">
              {REASONS.map(([value, text]) => (
                <label
                  key={value}
                  className="flex min-h-12 cursor-pointer items-center gap-3 rounded-[14px] border border-line bg-card px-4 py-2.5 has-[:checked]:border-berry has-[:checked]:bg-berry-soft has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-berry"
                >
                  <input
                    type="radio"
                    name="reason"
                    value={value}
                    checked={reason === value}
                    onChange={() => setReason(value)}
                    className="size-5 shrink-0 accent-[var(--berry)]"
                  />
                  <span className="text-small font-semibold text-ink">{text}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="mt-5">
            <label htmlFor={`${id}-d`} className="field-label">
              Tell us more{reason === "other" ? "" : " (optional)"}
            </label>
            <textarea id={`${id}-d`} name="details" rows={4} maxLength={DETAILS_MAX} className="input" />
          </div>
          <Status state={state} />
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button className="btn btn-primary" disabled={pending}>
              {pending ? "Sending…" : "Send report"}
            </button>
            <button type="button" className="btn btn-ghost" onClick={closeOf}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}

/** Block a member: neither sees the other's Tries or comments. They aren't told. The page refreshes once it's closed. */
function BlockDialog({ dialogRef, userId, name }: { dialogRef: React.RefObject<HTMLDialogElement | null>; userId: string; name: string }) {
  const router = useRouter();
  const [state, onSubmit, pending] = useActionForm<TryFormState, FormData>(blockMember.bind(null, userId), undefined);
  const id = useId();
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={id}
      className={DIALOG}
      onClose={() => {
        if (state?.ok) router.refresh();
      }}
    >
      {state?.ok ? (
        <div role="status">
          <h2 id={id} className="display text-[22px] leading-tight text-ink">
            {name} is blocked
          </h2>
          <p className="mt-2 text-small text-ink-2">You won’t see each other on Tries any more. Changed your mind? Unblock them on your Account page.</p>
          <button type="button" className="btn btn-secondary mt-5" onClick={closeOf}>
            Done
          </button>
        </div>
      ) : (
        <form onSubmit={onSubmit}>
          <h2 id={id} className="display text-[22px] leading-tight text-ink">
            Block {name}?
          </h2>
          <p className="mt-2 text-small text-ink-2">
            You won’t see each other’s Tries or comments, and neither of you can comment on the other’s. They won’t be told.
          </p>
          <Status state={state} />
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button className="btn btn-danger" disabled={pending}>
              {pending ? "Blocking…" : "Block"}
            </button>
            <button type="button" className="btn btn-ghost" onClick={closeOf}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}

/** "Delete this Try?": its photo and comments go for good. */
function DeleteDialog({ dialogRef, tryId }: { dialogRef: React.RefObject<HTMLDialogElement | null>; tryId: string }) {
  const [state, onSubmit, pending] = useActionForm<TryFormState, FormData>(deleteMyTry.bind(null, tryId), undefined);
  const id = useId();
  return (
    <dialog ref={dialogRef} aria-labelledby={id} className={DIALOG}>
      <form onSubmit={onSubmit}>
        <h2 id={id} className="display text-[22px] leading-tight text-ink">
          Delete this Try?
        </h2>
        <p className="mt-2 text-small text-ink-2">Its photo, hearts and comments go for good.</p>
        <Status state={state} />
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button className="btn btn-danger" disabled={pending}>
            {pending ? "Deleting…" : "Delete"}
          </button>
          <button type="button" className="btn btn-ghost" onClick={closeOf}>
            Keep it
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** "Remove this comment?" */
function RemoveDialog({ dialogRef, commentId }: { dialogRef: React.RefObject<HTMLDialogElement | null>; commentId: string }) {
  const id = useId();
  const [pending, setPending] = useState(false);
  return (
    <dialog ref={dialogRef} aria-labelledby={id} className={DIALOG}>
      <form
        action={async () => {
          setPending(true);
          await removeTryComment(commentId);
          dialogRef.current?.close();
          setPending(false);
        }}
      >
        <h2 id={id} className="display text-[22px] leading-tight text-ink">
          Remove this comment?
        </h2>
        <p className="mt-2 text-small text-ink-2">It goes for good.</p>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button className="btn btn-danger" disabled={pending}>
            {pending ? "Removing…" : "Remove"}
          </button>
          <button type="button" className="btn btn-ghost" onClick={closeOf}>
            Keep it
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** One Try's "More" menu: report it or block its poster, or, on one's own, comments on or off and delete. */
export function TryMenu({
  tryId,
  name,
  authorId,
  mine,
  staff,
  commentsOff,
}: {
  tryId: string;
  name: string;
  authorId: string;
  mine: boolean;
  staff: boolean;
  commentsOff: boolean;
}) {
  const [open, setOpen] = useState<"report" | "block" | "delete" | null>(null);
  const report = useRef<HTMLDialogElement>(null);
  const block = useRef<HTMLDialogElement>(null);
  const del = useRef<HTMLDialogElement>(null);
  const show = (which: "report" | "block" | "delete", trigger: HTMLElement | null) => {
    setOpen(which);
    openSoon(which === "report" ? report : which === "block" ? block : del, trigger);
  };
  const items: MenuItem[] = mine
    ? [
        { label: commentsOff ? "Turn comments on" : "Turn comments off", run: () => void setTryComments(tryId, !commentsOff) },
        { label: "Delete", danger: true, run: (t) => show("delete", t) },
      ]
    : staff
      ? [{ label: "Delete", danger: true, run: (t) => show("delete", t) }]
      : [
          { label: "Report", run: (t) => show("report", t) },
          { label: `Block ${name}`, danger: true, run: (t) => show("block", t) },
        ];
  return (
    <>
      <MoreMenu label={mine ? "More for your Try" : `More for ${name}’s Try`} items={items} />
      {open === "report" && <ReportDialog dialogRef={report} tryId={tryId} what="Try" />}
      {open === "block" && <BlockDialog dialogRef={block} userId={authorId} name={name} />}
      {open === "delete" && <DeleteDialog dialogRef={del} tryId={tryId} />}
    </>
  );
}

/** A comment's "More" menu: report it, block its author, or remove it (one's own, or on one's own Try). */
export function CommentMenu({
  tryId,
  commentId,
  name,
  authorId,
  removable,
  reportable,
}: {
  tryId: string;
  commentId: string;
  name: string;
  authorId: string;
  removable: boolean;
  reportable: boolean;
}) {
  const [open, setOpen] = useState<"report" | "block" | "remove" | null>(null);
  const report = useRef<HTMLDialogElement>(null);
  const block = useRef<HTMLDialogElement>(null);
  const remove = useRef<HTMLDialogElement>(null);
  const show = (which: "report" | "block" | "remove", trigger: HTMLElement | null) => {
    setOpen(which);
    openSoon(which === "report" ? report : which === "block" ? block : remove, trigger);
  };
  const items: MenuItem[] = [
    ...(reportable ? [{ label: "Report", run: (t: HTMLElement | null) => show("report", t) }, { label: `Block ${name}`, danger: true, run: (t: HTMLElement | null) => show("block", t) }] : []),
    ...(removable ? [{ label: "Remove", danger: true, run: (t: HTMLElement | null) => show("remove", t) }] : []),
  ];
  return (
    <>
      <MoreMenu label={`More for ${name}’s comment`} items={items} />
      {open === "report" && <ReportDialog dialogRef={report} tryId={tryId} commentId={commentId} what="comment" />}
      {open === "block" && <BlockDialog dialogRef={block} userId={authorId} name={name} />}
      {open === "remove" && <RemoveDialog dialogRef={remove} commentId={commentId} />}
    </>
  );
}

/** The community rules, in one line, with the link to all of them. */
export function RulesLine({ className = "" }: { className?: string }) {
  return (
    <p className={`text-small text-ink-2 ${className}`}>
      {RULES_LINE}{" "}
      <Link href="/community-rules" className="link font-semibold">
        Community rules
      </Link>
    </p>
  );
}

