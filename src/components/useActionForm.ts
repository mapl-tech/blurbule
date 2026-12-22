"use client";

import { startTransition, useActionState, useEffect, useRef, type FormEvent } from "react";

/** Sent on a form when its action is over (bubbling): whether it saved, or that the person cancelled. LookSteps waits for it. */
export const formResult = (form: HTMLFormElement, detail: { ok: boolean; cancelled?: boolean }) =>
  form.dispatchEvent(new CustomEvent("formresult", { bubbles: true, detail }));

/**
 * Like useActionState, but returns an onSubmit handler instead of a form action.
 * React 19 clears a form after every action submission, which would wipe what someone typed
 * whenever the server answers with a validation error. Submitting through onSubmit keeps the
 * fields; forms that should clear on success reset themselves.
 * When the action is over, the form gets a "formresult" event (formResult), so a page can save a form and wait for it.
 */
export function useActionForm<S, P extends FormData = FormData>(
  action: (state: Awaited<S>, payload: P) => S | Promise<S>,
  initial: Awaited<S>,
  /**
   * Asked first, when given: what's ticked on a checklist, sent along as "checklist", or null to send nothing (a change
   * to a tutorial on sale, EditChecklist.tsx).
   */
  ask?: (() => Promise<readonly string[] | null>) | null,
) {
  const [state, dispatch, pending] = useActionState<S, P>(action, initial);
  const form = useRef<HTMLFormElement | null>(null);
  const submitter = useRef<HTMLElement | null>(null);
  const wasPending = useRef(false);
  // Pending, then not: the action is over. Saved unless it answered with an error.
  useEffect(() => {
    if (wasPending.current && !pending && form.current) {
      const s = state as { error?: unknown; fieldErrors?: Record<string, unknown> } | null | undefined;
      const ok = !s?.error && !(s?.fieldErrors && Object.keys(s.fieldErrors).length);
      formResult(form.current, { ok });
      // A submit button is disabled while its form sends, and a disabled button drops focus, so whoever pressed it is
      // left nowhere (Safari never focuses a clicked button at all). When the answer is an error and focus is lost,
      // put them where they can fix it: the first field marked invalid, else the button they pressed.
      const active = document.activeElement;
      if (!ok && form.current.isConnected && (!active || active === document.body)) {
        const target = form.current.querySelector<HTMLElement>('[aria-invalid="true"]') ?? submitter.current;
        if (target?.isConnected && !target.matches(":disabled")) target.focus();
      }
    }
    wasPending.current = pending;
  }, [pending, state]);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const el = e.currentTarget;
    form.current = el;
    submitter.current = (e.nativeEvent as SubmitEvent).submitter;
    const fd = new FormData(el, (e.nativeEvent as SubmitEvent).submitter) as P;
    if (!ask) return startTransition(() => dispatch(fd));
    void ask().then((ticked) => {
      if (!ticked) return void formResult(el, { ok: false, cancelled: true });
      for (const id of ticked) fd.append("checklist", id);
      startTransition(() => dispatch(fd));
    });
  };
  return [state, onSubmit, pending] as const;
}
