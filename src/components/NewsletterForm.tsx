"use client";

import { useId } from "react";
import { useActionForm } from "./useActionForm";
import { subscribeToNewsletter, type SubscribeState } from "@/app/actions/newsletter";

/**
 * Sign up for the newsletter: one address, one button. "panel" sits on the gradient panel, "plain" on the
 * page, "compact" in the footer. Confirming happens from the email it sends, which the message says.
 */
export function NewsletterForm({ tone = "plain", label = "Your email" }: { tone?: "plain" | "panel" | "compact"; label?: string }) {
  const id = useId();
  const [state, onSubmit, pending] = useActionForm<SubscribeState, FormData>(subscribeToNewsletter, undefined);
  const onPanel = tone === "panel";
  const errorId = `${id}-error`;
  const noteId = `${id}-note`;
  const done = !!state?.done;
  return (
    <div className={onPanel ? "mx-auto w-full max-w-[30rem] text-left" : "w-full max-w-[30rem]"}>
      {/* Always on the page, so the screen reader hears the answer when it arrives. */}
      <p role="status" className={done ? (onPanel ? "rounded-[16px] bg-white/15 p-4 text-[16px] font-semibold text-white" : "notice notice-success") : "sr-only"}>
        {done ? "Nearly there: check your inbox and confirm from the email we've just sent you." : ""}
      </p>
      {!done && (
        <form onSubmit={onSubmit} noValidate>
          <label htmlFor={`${id}-email`} className={onPanel ? "mb-2 block text-[15px] font-semibold text-white" : "field-label"}>
            {label}
          </label>
          <div className={`flex gap-3 ${tone === "compact" ? "flex-col min-[420px]:flex-row" : "flex-col sm:flex-row"}`}>
            <input
              id={`${id}-email`}
              name="email"
              type="email"
              autoComplete="email"
              inputMode="email"
              required
              maxLength={254}
              placeholder="name@example.com"
              className="input min-w-0 flex-1"
              aria-invalid={!!state?.error}
              aria-describedby={state?.error ? `${errorId} ${noteId}` : noteId}
            />
            <button className={`btn shrink-0 ${onPanel ? "btn-light" : "btn-primary"}`} disabled={pending}>
              {pending ? "Subscribing…" : "Subscribe"}
            </button>
          </div>
          {/* For bots only: hidden from people and from assistive technology. */}
          <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
            <label htmlFor={`${id}-website`}>Website</label>
            <input id={`${id}-website`} name="website" tabIndex={-1} autoComplete="off" />
          </div>
          {state?.error && (
            <p id={errorId} role="alert" className={`mt-2 text-label font-semibold ${onPanel ? "text-white" : "text-danger"}`}>
              {state.error}
            </p>
          )}
          <p id={noteId} className={`mt-2 text-label ${onPanel ? "text-white" : "text-ink-2"}`}>
            Unsubscribe in one click, any time.
          </p>
        </form>
      )}
    </div>
  );
}
