"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { tickTutorialChecklist, type ChecklistState } from "@/app/actions/checklists";
import { tutorialChecklist } from "@/lib/checklist-items";
import { VIDEO_CHECK_WORDS as W } from "@/lib/look-editor-words";
import { ChecklistBoxes } from "./Checklists";
import type { StepLeave } from "./LookSteps";

const NONE: ReadonlySet<string> = new Set();

/**
 * A draft's video checklist, popping up on the way from the Video step to the next ones rather than at publishing (the
 * user, 2027-01-01: "the checklist that pops up when publishing a look should pop up before going to number 4 on the
 * steps and the video is uploaded on step 3"). `ask`: its video, ready or still being made ready, isn't ticked off yet
 * (lib/look-editor.ts tickBeforeNext). Confirm ticks it off and goes on; Not now goes on without it, as publishing still
 * asks for it (lib/studio.ts); Escape stays on the Video step. Nothing is asked while a new video is still going up.
 */
export function VideoCheckFirst({ lookId, kind, ask }: { lookId: string; kind?: string | null; ask: boolean }) {
  const mark = useRef<HTMLSpanElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  /** The step change waiting for an answer: true to go on, false to stay. */
  const answer = useRef<((go: boolean) => void) | null>(null);
  /** What closing it answers. */
  const going = useRef(false);
  /** Ticked off, and waiting for the page to take it in. */
  const saved = useRef(false);
  const asking = useRef(ask);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(NONE);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const bodyId = useId();
  const items = tutorialChecklist(kind);
  const all = items.every((i) => ticked.has(i.id));

  // Moving on from the Video step (LookSteps sends "stepleave" to it) waits for an answer here.
  useEffect(() => {
    asking.current = ask;
    // Ticked off, and the page has taken it in (the refresh after saving has landed): on to the step asked for. Any
    // sooner, that refresh could put the Video step back in the address.
    if (!ask && saved.current) {
      going.current = true;
      dialog.current?.close();
    }
    const step = mark.current?.closest<HTMLElement>('[role="tabpanel"]');
    if (!step || !ask) return;
    const onLeave = (e: Event) => {
      // A new video still going up (VideoUploader): there's nothing to tick yet.
      if (step.querySelector("[data-uploading]")) return;
      (e as CustomEvent<StepLeave>).detail.wait(
        new Promise<boolean>((resolve) => {
          answer.current?.(false);
          answer.current = resolve;
          setOpen(true);
          dialog.current?.showModal();
        }),
      );
    };
    step.addEventListener("stepleave", onLeave);
    return () => step.removeEventListener("stepleave", onLeave);
  }, [ask]);

  /** Closes it: true goes on to the step asked for, false stays on this one. */
  function close(go: boolean) {
    going.current = go;
    if (dialog.current?.open) dialog.current.close();
    else closed();
  }

  // However it closed (Confirm, Not now, Escape): the answer goes back, and the boxes start empty next time.
  function closed() {
    const resolve = answer.current;
    answer.current = null;
    const go = going.current;
    going.current = false;
    saved.current = false;
    setTicked(NONE);
    setError(null);
    setSaving(false);
    setOpen(false);
    resolve?.(go);
  }

  const toggle = (id: string, on: boolean) =>
    setTicked((t) => {
      const next = new Set(t);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  async function confirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!all || saving) return;
    setSaving(true);
    setError(null);
    const form = new FormData();
    for (const id of ticked) form.append("item", id);
    const res = await tickTutorialChecklist(lookId, undefined, form).catch((): ChecklistState => ({ error: W.offline }));
    if (res?.error) {
      setError(res.error);
      setSaving(false);
      return;
    }
    // On once the page has taken it in (the effect above), or after a while if its refresh never comes.
    saved.current = true;
    if (!asking.current) return close(true);
    window.setTimeout(() => {
      if (saved.current) close(true);
    }, 8000);
  }

  return (
    <>
      <span ref={mark} hidden />
      {/* There while it may be asked, and while it's open: the refresh after confirming (ask turning false) never takes
          it away then. */}
      {(ask || open) && (
        <dialog
          ref={dialog}
          aria-labelledby={titleId}
          aria-describedby={bodyId}
          // Escape while it's saving would leave the answer nowhere: it waits.
          onCancel={(e) => {
            if (saving) e.preventDefault();
          }}
          onClose={closed}
          className="m-auto max-h-[calc(100dvh-24px)] w-[min(calc(100%-24px),520px)] overflow-y-auto rounded-[28px] border-0 bg-paper p-5 text-ink shadow-[0_28px_70px_-28px_rgb(58_29_25/0.55)] backdrop:bg-[rgb(58_29_25/0.5)] sm:p-7"
        >
          <form onSubmit={confirm}>
            <h2 id={titleId} className="display text-[22px] leading-tight text-ink">
              {W.title}
            </h2>
            <p id={bodyId} className="mt-2 text-small text-ink-2">
              {W.body(false, false)}
            </p>
            <fieldset className="mt-5" disabled={saving}>
              <legend className="sr-only">{W.legend}</legend>
              <ChecklistBoxes items={items} ticked={ticked} onToggle={toggle} />
            </fieldset>
            {error && (
              <p className="notice notice-error mt-5" role="alert">
                {error}
              </p>
          )}
          {/* Side by side on a phone too, Not now then Confirm, so both are on the screen with the list (one above the
              other, Not now was under the screen's edge at 390px); they wrap, Confirm on top, only where the two don't
              fit side by side (very large text). As the app's pop-up. */}
          <div className="mt-6 flex flex-wrap-reverse gap-3 sm:flex-nowrap sm:items-center sm:justify-end">
            <button type="button" className="btn btn-secondary flex-1 basis-28 sm:flex-none sm:basis-auto" onClick={() => close(true)} disabled={saving}>
              {W.notNow}
            </button>
            {/* Not disabled while it saves, so the focus stays on it (and on the answer, if it's an error). */}
            <button className="btn btn-primary flex-1 basis-28 sm:flex-none sm:basis-auto" disabled={!all} aria-disabled={saving || undefined}>
              {saving ? W.saving : W.confirm}
            </button>
          </div>
          {!all && <p className="field-hint mt-3 text-center sm:text-right">{W.tickEach}</p>}
        </form>
      </dialog>
      )}
    </>
  );
}
