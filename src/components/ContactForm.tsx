"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { sitePathOrNull } from "@/lib/paths";
import { useActionForm } from "./useActionForm";
import { sendContactMessage, type ContactState } from "@/app/actions/contact";
import { CONTACT_GROUPS, CONTACT_HINTS, CONTACT_TOPICS, isContactTopic, type ContactTopic } from "@/lib/contact";

/** A path on this site, or null: what "from" may hold. */
function sitePath(v: string | null | undefined): string | null {
  return sitePathOrNull(v, 300) && !v!.startsWith("/contact") ? v! : null;
}

/** The page on this site the visitor came from, when the browser says (a full page load, like a new tab). */
function referrerPath(): string | null {
  try {
    const ref = new URL(document.referrer);
    return ref.origin === location.origin ? sitePath(ref.pathname + ref.search) : null;
  } catch {
    return null;
  }
}
const noSubscribe = () => () => {};

/**
 * The Contact us form. A link can choose the topic and say where it came from (/contact?topic=payment&from=/payments/x),
 * so a message about a receipt arrives already labelled. Without "from", a visit that came from another page of the
 * site (a full page load, like a new tab) still records it.
 */
export function ContactForm({ name, email, topic }: { name: string; email: string; topic: ContactTopic }) {
  const params = useSearchParams();
  const asked = params.get("topic");
  const [chosen, setChosen] = useState<ContactTopic>(isContactTopic(asked) ? asked : topic);
  const referrer = useSyncExternalStore(noSubscribe, referrerPath, () => null);
  const from = sitePath(params.get("from")) ?? referrer;
  // An error page passes its reference, so the team can find the failure in the server's log.
  const reference = params.get("ref")?.replace(/[^\w-]/g, "").slice(0, 64);
  const [state, action, pending] = useActionForm<ContactState, FormData>(sendContactMessage, undefined);
  const fe = state?.fieldErrors ?? {};
  const hint = CONTACT_HINTS[chosen];

  if (state?.sent) {
    return (
      <div className="notice notice-success" role="status">
        {state.sent.name ? `Thanks, ${state.sent.name}. Message received, and we'll reply to ${state.sent.email}.` : "Thanks. Message received."}
      </div>
    );
  }

  const err = (field: string) =>
    fe[field] ? (
      <p id={`${field}-err`} className="mt-1.5 text-label text-danger" role="alert">
        {fe[field]}
      </p>
    ) : null;

  return (
    <form onSubmit={action} className="flex flex-col gap-6" noValidate>
      <div className="grid gap-6 sm:grid-cols-2">
        <div>
          <label htmlFor="c-name" className="field-label">
            Your name
          </label>
          <input id="c-name" name="name" defaultValue={name} autoComplete="name" maxLength={80} className="input" aria-invalid={!!fe.name} aria-describedby={fe.name ? "name-err" : undefined} />
          {err("name")}
        </div>
        <div>
          <label htmlFor="c-email" className="field-label">
            Your email
          </label>
          <input id="c-email" name="email" type="email" defaultValue={email} autoComplete="email" className="input" aria-invalid={!!fe.email} aria-describedby={fe.email ? "email-err" : undefined} />
          {err("email")}
        </div>
      </div>
      <div className="max-w-[460px]">
        <label htmlFor="c-topic" className="field-label">
          What it&apos;s about
        </label>
        <select
          id="c-topic"
          name="topic"
          value={chosen}
          onChange={(e) => isContactTopic(e.target.value) && setChosen(e.target.value)}
          className="input"
          aria-invalid={!!fe.topic}
          aria-describedby={fe.topic ? "topic-err" : undefined}
        >
          {CONTACT_GROUPS.map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.topics.map((t) => (
                <option key={t} value={t}>
                  {CONTACT_TOPICS[t]}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {err("topic")}
      </div>
      <div>
        <label htmlFor="c-message" className="field-label">
          Message
        </label>
        <p id="c-message-hint" className="field-hint !mt-0 mb-2">
          {hint.text}
          {hint.link && (
            <>
              {" "}
              <Link href={hint.link.href} className="link font-semibold" target="_blank">
                {hint.link.label}
                <span className="sr-only"> (opens in a new tab)</span>
              </Link>
            </>
          )}
        </p>
        <textarea
          id="c-message"
          name="message"
          rows={6}
          maxLength={4000}
          className="input"
          aria-invalid={!!fe.message}
          aria-describedby={fe.message ? "c-message-hint message-err" : "c-message-hint"}
          defaultValue={reference ? `Error reference: ${reference}\n\n` : undefined}
        />
        {err("message")}
      </div>
      {from && <input type="hidden" name="page" value={from} />}
      {/* For bots only: hidden from people and from assistive technology. */}
      <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor="c-website">Website</label>
        <input id="c-website" name="website" tabIndex={-1} autoComplete="off" />
      </div>
      {state?.error && (
        <p className="notice notice-error" role="alert">
          {state.error}
        </p>
      )}
      <button className="btn btn-primary btn-lg w-full sm:w-auto sm:self-start" disabled={pending}>
        {pending ? "Sending…" : "Send message"}
      </button>
    </form>
  );
}
