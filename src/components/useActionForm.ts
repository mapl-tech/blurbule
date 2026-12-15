"use client";

import { startTransition, useActionState, type FormEvent } from "react";

/**
 * Like useActionState, but returns an onSubmit handler instead of a form action.
 * React 19 clears a form after every action submission, which would wipe what someone typed
 * whenever the server answers with a validation error. Submitting through onSubmit keeps the
 * fields; forms that should clear on success reset themselves.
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
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter) as P;
    if (!ask) return startTransition(() => dispatch(fd));
    void ask().then((ticked) => {
      if (!ticked) return;
      for (const id of ticked) fd.append("checklist", id);
      startTransition(() => dispatch(fd));
    });
  };
  return [state, onSubmit, pending] as const;
}
