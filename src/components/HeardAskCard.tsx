"use client";

import { useActionState, useEffect, useId, useState, useTransition } from "react";
import { usePathname } from "next/navigation";
import { answerHeardAsk, skipHeardAsk, type HeardAskState } from "@/app/actions/heard-ask";
import { HeardAboutField } from "./AuthForms";

/**
 * Pages where the card would get in the way, so it waits for the next ordinary page: admin, checkout, signing up or in,
 * the face set-up (/start, with its camera), adding teaching and the artist's first steps, a live session's room, and the
 * one-off pages links in emails open.
 */
const NOT_HERE =
  /^\/(admin|checkout|signup|login|start|teach|studio\/onboarding|sessions\/[^/]+\/room|app-open|open|reminders|reset-password|forgot-password|verify-email|confirm|skin-tone)(\/|$)/;

/**
 * The one-time "How did you hear about us?" card (components/HeardAsk.tsx): the sign-up form's own question, with Save and
 * Skip side by side and looking the same, so skipping is as easy as answering. Either one closes it for good. It never
 * takes the focus when it appears; when it closes, the focus goes to the page's main content rather than being lost.
 */
export function HeardAskCard() {
  const id = useId();
  const pathname = usePathname();
  const [state, save, saving] = useActionState<HeardAskState, FormData>(answerHeardAsk, {});
  const [skipped, setSkipped] = useState(false);
  const [skipping, startSkip] = useTransition();
  // The "choose one first" message goes as soon as they change their answer, and comes back only with the next Save.
  const [changed, setChanged] = useState(false);
  const closed = !!state.done || skipped;

  useEffect(() => {
    if (!closed) return;
    // The pressed button is gone with the card: only then is there a focus to put back.
    if (document.activeElement && document.activeElement !== document.body) return;
    const main = document.getElementById("main");
    main?.setAttribute("tabindex", "-1");
    main?.focus({ preventScroll: true });
  }, [closed]);

  if (closed || NOT_HERE.test(pathname)) return null;
  const busy = saving || skipping;
  return (
    <div className="container-page pt-4">
      <section aria-labelledby={`${id}-h`} className="card w-full max-w-[34rem] p-5 sm:p-6" data-heard-ask>
        <h2 id={`${id}-h`} className="text-title font-semibold text-ink">
          One quick question
        </h2>
        <p className="mt-1.5 text-small text-ink-2">We’ll only ask once.</p>
        <form
          action={(form) => {
            setChanged(false);
            save(form);
          }}
          onChange={() => setChanged(true)}
          className="mt-4 flex flex-col gap-4"
        >
          <HeardAboutField />
          {state.error && !changed && (
            <p className="-mt-1 text-label text-danger" role="alert">
              {state.error}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <button type="submit" className="btn btn-secondary" disabled={busy}>
              Save
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() =>
                startSkip(async () => {
                  await skipHeardAsk();
                  setSkipped(true);
                })
              }
            >
              Skip
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
