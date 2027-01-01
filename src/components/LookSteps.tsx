"use client";

import { Children, useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { CheckCircle } from "./icons";

/**
 * The look editor, one step at a time (the user, 2026-12-18: "when publishing a look, follow a tab style so each number
 * is one tab with a progress bar or something, allow them to save draft at any point without publishing. the current
 * page is too long"). Each step is a tab; the bar under them fills as steps are done. Every step ends with Back, Save
 * draft and Next. Moving to another step saves the one being left first (a form marked data-draft with changes,
 * data-dirty), and stays put if that save doesn't go through, so what's on the Publish step is what's saved. The steps
 * stay mounted while hidden, so nothing typed is lost between them, and leaving the page with changes asks first.
 * A link to something inside a step (#video-checklist, #verified…) or to a step itself (#video) opens that step.
 * Moving on to a later step, something in the one being left can ask first (the video's checklist, VideoCheckFirst).
 */
export type LookStep = { id: string; label: string; done: boolean; optional?: boolean };

/**
 * Sent ("stepleave") to the step being left for a later one, once it's saved: a listener that wants a word first passes
 * wait() the answer, true to go on or false to stay.
 */
export type StepLeave = { wait: (answer: Promise<boolean>) => void };

/** Asks the step being left for a later one whether to go on (StepLeave). */
async function mayLeave(panel: HTMLElement | null | undefined): Promise<boolean> {
  if (!panel) return true;
  const answers: Promise<boolean>[] = [];
  panel.dispatchEvent(new CustomEvent<StepLeave>("stepleave", { detail: { wait: (answer) => void answers.push(answer) } }));
  return (await Promise.all(answers)).every(Boolean);
}

type Result = { ok: boolean; cancelled?: boolean };

/** Submits a form and waits for its answer (useActionForm sends "formresult" when its action is over). */
function submitAndWait(form: HTMLFormElement): Promise<Result> {
  return new Promise((resolve) => {
    const done = (e: Event) => {
      window.clearTimeout(timer);
      form.removeEventListener("formresult", done);
      resolve((e as CustomEvent<Result>).detail);
    };
    // A save that never answers (the connection dropped) gives up after a minute, so the buttons come back.
    const timer = window.setTimeout(() => {
      form.removeEventListener("formresult", done);
      resolve({ ok: false });
    }, 60_000);
    form.addEventListener("formresult", done);
    form.requestSubmit();
  });
}

/** Changed forms that Save draft saves (data-draft), or, with `all`, any changed form (a product half added, say). */
const unsaved = (root: ParentNode | null | undefined, all = false) => [...(root?.querySelectorAll<HTMLFormElement>(all ? "form[data-dirty]" : "form[data-draft][data-dirty]") ?? [])];

export function LookSteps({ steps, initial, published, children }: { steps: LookStep[]; initial: string; published: boolean; children: ReactNode }) {
  const panels = Children.toArray(children);
  const base = useId();
  const [active, setActive] = useState(() => Math.max(0, steps.findIndex((s) => s.id === initial)));
  const [status, setStatus] = useState<{ tone: "ok" | "error" | "busy"; text: string } | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const panelRefs = useRef<(HTMLElement | null)[]>([]);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const busy = status?.tone === "busy";

  const required = steps.filter((s) => !s.optional);
  const doneCount = required.filter((s) => s.done).length;
  // The steps a look can do without (captions), by their number: the count below leaves them out, and where the tabs
  // show only numbers (below 1280px) a line names them, so "4 of 5 done" under six circles adds up.
  const optional = steps.flatMap((s, i) => (s.optional ? [{ n: i + 1, label: s.label }] : []));

  /** Shows step i: in the address too, so a reload stays on it, and from the top of the steps. */
  const show = useCallback(
    (i: number, opts: { focusTab?: boolean; scroll?: boolean } = {}) => {
      setActive(i);
      const url = new URL(window.location.href);
      url.searchParams.set("step", steps[i].id);
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
      if (opts.focusTab) tabRefs.current[i]?.focus();
      if (opts.scroll !== false && top.current && top.current.getBoundingClientRect().top < 0) {
        top.current.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      }
    },
    [steps],
  );

  /** Saves every changed form in step i, one after another; false (and that step shown) when one doesn't save. */
  const saveStep = useCallback(
    async (i: number) => {
      for (const form of unsaved(panelRefs.current[i])) {
        if (!form.checkValidity()) {
          show(i);
          window.requestAnimationFrame(() => form.reportValidity());
          setStatus({ tone: "error", text: "Not saved: fill in what’s missing first." });
          return false;
        }
        setStatus({ tone: "busy", text: "Saving…" });
        const r = await submitAndWait(form);
        if (!r.ok) {
          show(i);
          setStatus(r.cancelled ? null : { tone: "error", text: "Not saved yet: see the message above." });
          return false;
        }
      }
      return true;
    },
    [show],
  );

  /**
   * Another step: the one being left is saved first, if it changed, and moving on asks it first (StepLeave). A button
   * pressed in the step being left (Next) is hidden with it, so its tab takes the focus then, and says where it is.
   */
  const goTo = useCallback(
    async (i: number, opts: { focusTab?: boolean } = {}) => {
      if (i === active) return;
      const focusLeft = !!panelRefs.current[active]?.contains(document.activeElement);
      if (!(await saveStep(active))) return;
      if (i > active && !(await mayLeave(panelRefs.current[active]))) return;
      setStatus(null);
      show(i, opts);
      if (focusLeft && !opts.focusTab) tabRefs.current[i]?.focus({ preventScroll: true });
    },
    [active, saveStep, show],
  );

  const saveDraft = async () => {
    const had = unsaved(panelRefs.current[active]).length > 0;
    if (!(await saveStep(active))) return;
    // A form it doesn't save, with something in it (a product not added yet), says what to do with it. A form that
    // saved says so itself, above; with nothing new to save, this does.
    const note = unsaved(panelRefs.current[active], true).map((f) => f.dataset.dirtyNote).find(Boolean);
    const saved = had ? "" : published ? "Everything’s saved." : "Everything’s saved. Only you can see it until you publish.";
    const text = [saved, note].filter(Boolean).join(" ");
    setStatus(text ? { tone: "ok", text } : null);
  };

  // A link to a step (#video) or to something in one (#video-checklist, #verified) opens that step, then scrolls to it.
  useEffect(() => {
    const open = (hash: string) => {
      const id = decodeURIComponent(hash.replace(/^#/, ""));
      if (!id) return false;
      const step = steps.findIndex((s) => s.id === id);
      const target = step < 0 ? document.getElementById(id) : null;
      const inPanel = target ? panelRefs.current.findIndex((p) => p?.contains(target)) : -1;
      const i = step >= 0 ? step : inPanel;
      if (i < 0) return false;
      setActive(i);
      window.requestAnimationFrame(() => (target ?? top.current)?.scrollIntoView({ block: "start" }));
      return true;
    };
    open(window.location.hash);
    const onHash = () => open(window.location.hash);
    // A link to the hash already in the address fires no hashchange: catch the click too.
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href^='#']");
      if (a && open(a.getAttribute("href") ?? "")) {
        e.preventDefault();
        window.history.replaceState(window.history.state, "", a.getAttribute("href"));
      }
    };
    window.addEventListener("hashchange", onHash);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("hashchange", onHash);
      document.removeEventListener("click", onClick);
    };
  }, [steps]);

  // Leaving the page with changes not saved asks first: closing the tab, or a link to another page.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (unsaved(document, true).length) e.preventDefault();
    };
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!a || a.getAttribute("href")?.startsWith("#") || a.getAttribute("target") === "_blank" || !unsaved(document, true).length) return;
      if (!window.confirm("You have changes that aren’t saved. Leave without saving them?")) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", onClick, true);
    };
  }, []);

  // Arrow keys move between the tabs, Home and End to the first and last (the ARIA tabs pattern).
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const last = steps.length - 1;
    const to = e.key === "ArrowRight" ? (active === last ? 0 : active + 1) : e.key === "ArrowLeft" ? (active === 0 ? last : active - 1) : e.key === "Home" ? 0 : e.key === "End" ? last : null;
    if (to === null) return;
    e.preventDefault();
    void goTo(to, { focusTab: true });
  };

  return (
    <div>
      <div ref={top} className="scroll-mt-24">
        <div role="tablist" aria-label="Steps to make your look" onKeyDown={onKeyDown} className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
          {steps.map((s, i) => {
            const current = i === active;
            return (
              <button
                key={s.id}
                ref={(el) => {
                  tabRefs.current[i] = el;
                }}
                type="button"
                role="tab"
                id={`${base}-tab-${s.id}`}
                aria-controls={`${base}-panel-${s.id}`}
                aria-selected={current}
                tabIndex={current ? 0 : -1}
                disabled={busy && !current}
                onClick={() => void goTo(i)}
                // Its name starts with the number on it, which is all a phone shows (WCAG 2.5.3, label in name).
                aria-label={`${i + 1} ${s.label}${s.optional ? " (optional)" : ""}${s.done ? ", done" : ""}`}
                className={`group flex min-h-11 shrink-0 items-center gap-2 rounded-full p-1.5 text-small font-semibold transition-colors ${
                  current ? "bg-blush-100 text-ink sm:pr-4" : "text-ink-2 hover:bg-paper-2 hover:text-ink xl:pr-4"
                }`}
              >
                {/* Each step keeps its number (the user, 2026-12-18: "each number is one tab"); a done one gets a tick on its
                    corner, so on a phone, where only the numbers show, done steps can still be told apart. */}
                <span
                  aria-hidden
                  className={`relative grid size-8 shrink-0 place-items-center rounded-full tabular-nums ${
                    s.done
                      ? "bg-sage-soft text-sage"
                      : current
                        ? "bg-[image:var(--grad-cta)] text-white"
                        : // An optional step not done yet: a dashed ring, as it can stay that way.
                          `border-2 border-line-strong text-ink-2 ${s.optional ? "border-dashed" : ""}`
                  } ${current && s.done ? "ring-2 ring-rose-500 ring-offset-2 ring-offset-blush-100" : ""}`}
                >
                  {i + 1}
                  {s.done ? <CheckCircle className="absolute -right-1.5 -bottom-1 size-4 rounded-full bg-card text-sage" /> : null}
                </span>
                {/* Names: every step's on wide screens; the current one's from tablets; on phones only the numbers,
                    as all six then fit, and the step's name is the heading under them. Screen readers hear them all. */}
                <span className={current ? "sr-only sm:not-sr-only" : "sr-only xl:not-sr-only"}>
                  {s.label}
                  {s.optional ? <span className="font-normal text-ink-3"> (optional)</span> : null}
                </span>
                {s.done ? <span className="sr-only">, done</span> : null}
              </button>
            );
          })}
        </div>
        {/* How far along the look is: the steps it needs, done (captions are optional). */}
        <div className="mt-3 flex items-center gap-3">
          <div
            role="progressbar"
            aria-label="Steps done"
            aria-valuemin={0}
            aria-valuemax={required.length}
            aria-valuenow={doneCount}
            aria-valuetext={`${doneCount} of ${required.length} steps done`}
            className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-paper-2"
          >
            <span className="block h-full rounded-full bg-[image:var(--grad-cta)] transition-[width] duration-500" style={{ width: `${(doneCount / Math.max(1, required.length)) * 100}%` }} />
          </div>
          <p className="shrink-0 text-label text-ink-2 tabular-nums">
            {doneCount} of {required.length} done
          </p>
        </div>
        {optional.map((o) => (
          <p key={o.n} className="mt-1.5 text-label text-ink-2 xl:hidden">
            Step {o.n}, {o.label}, is optional.
          </p>
        ))}
      </div>

      {panels.map((panel, i) => {
        const s = steps[i];
        if (!s) return null;
        const current = i === active;
        return (
          <section
            key={s.id}
            ref={(el) => {
              panelRefs.current[i] = el;
            }}
            role="tabpanel"
            id={`${base}-panel-${s.id}`}
            aria-labelledby={`${base}-tab-${s.id}`}
            hidden={!current}
            className="pt-8 md:pt-10"
          >
            {panel}
            <div className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-6">
              {i > 0 ? (
                <button type="button" className="btn btn-ghost" onClick={() => void goTo(i - 1)} disabled={busy}>
                  Back
                </button>
              ) : (
                <span />
              )}
              {/* ml-auto: on its own line on a phone, still on the right. */}
              <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
                <button type="button" className="btn btn-secondary" onClick={() => void saveDraft()} disabled={busy}>
                  {busy && current ? "Saving…" : published ? "Save changes" : "Save draft"}
                </button>
                {i < steps.length - 1 && (
                  <button type="button" className="btn btn-primary" onClick={() => void goTo(i + 1)} disabled={busy}>
                    Next: {steps[i + 1].label}
                  </button>
                )}
              </div>
            </div>
            {current && status && status.tone !== "busy" ? (
              <p role={status.tone === "error" ? "alert" : "status"} className={`mt-4 text-right text-small font-semibold ${status.tone === "error" ? "text-danger" : "text-sage"}`}>
                {status.text}
              </p>
            ) : (
              <p className="sr-only" role="status" aria-live="polite">
                {current && busy ? "Saving…" : ""}
              </p>
            )}
          </section>
        );
      })}
    </div>
  );
}
