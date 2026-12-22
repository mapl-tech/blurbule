"use client";

import { useId } from "react";
import { useActionForm } from "./useActionForm";
import { ArrowRight } from "./icons";
import { subscribeToNewsletter, type SubscribeState } from "@/app/actions/newsletter";

/**
 * Sign up for the newsletter: one address, one button. "panel" sits on the gradient panel, "plain" on the
 * page, "compact" in the footer. Confirming happens from the email it sends, which the message says.
 * On the panel the field and the button share one white pill, the button inside it (globals.css, "cta panels"; the
 * user, 2026-12-20: "The CTA need to look award winning and not plain"); in a narrow box, a phone's, the button sits
 * under the field, still inside the white.
 */
export function NewsletterForm({ tone = "plain", label = "Your email" }: { tone?: "plain" | "panel" | "compact"; label?: string }) {
  const id = useId();
  const [state, onSubmit, pending] = useActionForm<SubscribeState, FormData>(subscribeToNewsletter, undefined);
  const onPanel = tone === "panel";
  const errorId = `${id}-error`;
  const noteId = `${id}-note`;
  const done = !!state?.done;
  return (
    <div className={`@container ${onPanel ? "mx-auto w-full max-w-[30rem] text-left lg:mx-0" : "w-full max-w-[30rem]"}`}>
      {/* Always on the page, so the screen reader hears the answer when it arrives. */}
      <p role="status" className={done ? (onPanel ? "rounded-[24px] bg-white px-5 py-4 text-[16px] leading-relaxed font-semibold text-cocoa" : "notice notice-success") : "sr-only"}>
        {done ? "Nearly there: check your inbox and confirm from the email we’ve just sent you." : ""}
      </p>
      {!done && (
        <form onSubmit={onSubmit} noValidate>
          <label htmlFor={`${id}-email`} className={onPanel ? "mb-2 block text-[16px] font-semibold text-white" : "field-label"}>
            {label}
          </label>
          <div className={onPanel ? "nl-pill" : `flex gap-3 ${tone === "compact" ? "flex-col @xs:flex-row" : "flex-col @sm:flex-row"}`}>
            <input
              id={`${id}-email`}
              name="email"
              type="email"
              autoComplete="email"
              inputMode="email"
              required
              maxLength={254}
              // Not in the footer: its narrow column left the example (158px wide) cut off on 360px phones
              // ("name@example.co") and running into the box's right edge on computers from 1280px and on phones up to
              // 400px (measured 2026-12-21). Its label says what goes in, as the sign-up and log-in forms' email
              // fields do without an example.
              placeholder={tone === "compact" ? undefined : "name@example.com"}
              className={onPanel ? "nl-pill-input" : "input min-w-0 flex-1"}
              aria-invalid={!!state?.error}
              aria-describedby={state?.error ? `${errorId} ${noteId}` : noteId}
            />
            <button className={onPanel ? "btn btn-primary nl-pill-btn" : "btn shrink-0 btn-primary"} disabled={pending}>
              {pending ? "Subscribing…" : "Subscribe"}
              {onPanel && <ArrowRight className="size-[18px]" />}
            </button>
          </div>
          {/* For bots only: hidden from people and from assistive technology. */}
          <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
            <label htmlFor={`${id}-website`}>Website</label>
            <input id={`${id}-website`} name="website" tabIndex={-1} autoComplete="off" />
          </div>
          {state?.error && (
            <p id={errorId} role="alert" className={`mt-2 font-semibold ${onPanel ? "text-[16px] text-white" : "text-label text-danger"}`}>
              {state.error}
            </p>
          )}
          <p id={noteId} className={onPanel ? "mt-4 text-[16px] text-white" : "mt-2 text-label text-ink-2"}>
            Unsubscribe in one click, anytime.
          </p>
        </form>
      )}
    </div>
  );
}
