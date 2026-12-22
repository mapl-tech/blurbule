"use client";

import { createContext, useCallback, useContext, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { tutorialChecklist } from "@/lib/checklist-items";
import { ChecklistBoxes } from "./Checklists";

// On a tutorial that's on sale, every change its artist saves waits for the checklist (the user, 2026-12-15: "whenever
// artists edit published tutorial, they should be given the checklist to verify before submitting"). One window for the
// look's page: its forms ask through useEditChecklist(), and send what's ticked with the change. The server checks the
// ticks again (lib/checklists.ts, editAsksTicks).

/** Opens the checklist: what's ticked once every item is, or null if they cancel. `act` names the button that saves. */
type Ask = (act: string) => Promise<string[] | null>;

const EditChecklistContext = createContext<{ ask: Ask; tutorial: boolean } | null>(null);

const NONE: ReadonlySet<string> = new Set();

/**
 * Wraps a look's page. `on`: the look is on sale; `tutorial`: it's sold as a tutorial; `kind`: what the look covers, which
 * the checklist names (lib/look-kinds.ts).
 */
export function EditChecklist({ on, tutorial, kind, children }: { on: boolean; tutorial: boolean; kind?: string | null; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const answer = useRef<((ticked: string[] | null) => void) | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(NONE);
  const [act, setAct] = useState("Save changes");
  const titleId = useId();
  const items = tutorialChecklist(kind);
  const all = items.every((i) => ticked.has(i.id));

  const ask = useCallback<Ask>(
    (label) =>
      new Promise((resolve) => {
        answer.current?.(null);
        answer.current = resolve;
        setAct(label);
        dialog.current?.showModal();
      }),
    [],
  );

  // Every time, the boxes start empty: the ticks are for this change.
  function finish(result: string[] | null) {
    const resolve = answer.current;
    answer.current = null;
    if (dialog.current?.open) dialog.current.close();
    setTicked(NONE);
    resolve?.(result);
  }

  const toggle = (id: string, checked: boolean) =>
    setTicked((t) => {
      const next = new Set(t);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <EditChecklistContext.Provider value={on ? { ask, tutorial } : null}>
      {children}
      {on && (
        <dialog
          ref={dialog}
          aria-labelledby={titleId}
          onClose={() => finish(null)}
          className="m-auto max-h-[calc(100dvh-24px)] w-[min(calc(100%-24px),520px)] overflow-y-auto rounded-[28px] border-0 bg-paper p-5 text-ink shadow-[0_28px_70px_-28px_rgb(58_29_25/0.55)] backdrop:bg-[rgb(58_29_25/0.5)] sm:p-7"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (all) finish([...ticked]);
            }}
          >
            <h2 id={titleId} className="display text-[22px] leading-tight text-ink">
              Check your tutorial first
            </h2>
            <p className="mt-2 text-small text-ink-2">
              Your look is on sale, so each one has to be true of your tutorial with this change. Tick each one to confirm it.
            </p>
            <fieldset className="mt-5">
              <legend className="sr-only">Your tutorial</legend>
              <ChecklistBoxes items={items} ticked={ticked} onToggle={toggle} />
            </fieldset>
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
              <button type="button" className="btn btn-secondary w-full sm:w-auto" onClick={() => finish(null)}>
                Cancel
              </button>
              <button className="btn btn-primary w-full sm:w-auto" disabled={!all}>
                {act}
              </button>
            </div>
            {!all && <p className="field-hint mt-3 text-center sm:text-right">Tick each one to go on.</p>}
          </form>
        </dialog>
      )}
    </EditChecklistContext.Provider>
  );
}

/**
 * The checklist to ask before saving a change, or null when this page doesn't ask. `sellsTutorial`: whether the look is
 * sold as a tutorial once the change is saved, when the form can change that.
 */
export function useEditChecklist(sellsTutorial?: boolean): ((act: string) => Promise<string[] | null>) | null {
  const c = useContext(EditChecklistContext);
  return c && (sellsTutorial ?? c.tutorial) ? c.ask : null;
}

/**
 * A form for a server action that, on a tutorial on sale, is sent only once the checklist is ticked: removing a product,
 * deleting the captions. `onGo` runs as it's sent.
 */
export function CheckedForm({
  action,
  act,
  onGo,
  className,
  children,
}: {
  action: (formData: FormData) => void | Promise<void>;
  act: string;
  onGo?: () => void;
  className?: string;
  children: ReactNode;
}) {
  const ask = useEditChecklist();
  const [, startTransition] = useTransition();
  return (
    <form
      action={action}
      className={className}
      onSubmit={(e) => {
        if (!ask) return onGo?.();
        e.preventDefault();
        const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
        void ask(act).then((ticked) => {
          if (!ticked) return;
          for (const id of ticked) fd.append("checklist", id);
          onGo?.();
          startTransition(async () => {
            await action(fd);
          });
        });
      }}
    >
      {children}
    </form>
  );
}
