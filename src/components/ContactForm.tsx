"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { sitePathOrNull } from "@/lib/paths";
import { useActionForm } from "./useActionForm";
import { Check } from "./icons";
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

/** The message's limits, as the server checks them (actions/contact.ts). */
const MIN_CHARS = 10;
const MAX_CHARS = 4000;
/** How close to the limit before the count of what's left shows. */
const NEAR_CHARS = 400;

/** What a screen reader hears as the message nears its limit: once per step, never on every key. */
function limitWords(left: number): string {
  if (left <= 0) return `That’s the limit: a message holds up to ${MAX_CHARS.toLocaleString("en-US")} characters.`;
  if (left <= 100) return "Fewer than 100 characters left.";
  if (left <= NEAR_CHARS) return `Fewer than ${NEAR_CHARS} characters left.`;
  return "";
}

/** The form's heading and the line under it, which name the form and say every field is needed. */
function FormHead() {
  return (
    <div>
      <h2 id="c-form-h" className="display s-h3 text-cocoa">
        Send us a message
      </h2>
      <p className="mt-2 text-base text-cocoa-2">All fields are needed.</p>
    </div>
  );
}

/** Under the message box: its least, and, near the limit, the count of what's left. */
function RuleRow({ left }: { left: number }) {
  return (
    <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-base text-cocoa-2">
      <p id="c-message-rule">At least {MIN_CHARS} characters.</p>
      {/* The count shows near the limit; a screen reader hears it in steps instead (ContactForm). */}
      {left <= NEAR_CHARS && (
        <p aria-hidden className={left <= 0 ? "font-semibold text-danger" : "font-semibold text-cocoa"}>
          {left.toLocaleString("en-US")} left
        </p>
      )}
    </div>
  );
}

/** What happens next, beside the button (under it on a phone), and how what's sent is used, with the policy. */
function SendRow({ button }: { button: ReactNode }) {
  return (
    <>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-6">
        {button}
        <p className="text-base leading-snug text-cocoa-2">
          We’ll reply by email, <span className="whitespace-nowrap">to the address above.</span>
        </p>
      </div>
      <p className="border-t border-card-edge pt-5 text-base leading-relaxed text-cocoa-2">
        We use what you send to answer you and to fix problems: see our{" "}
        <Link href="/privacy" className="py-1 font-semibold text-tangerine-ink underline decoration-tangerine-ink/40 underline-offset-4 hover:decoration-tangerine-ink">
          Privacy Policy
        </Link>
        .
      </p>
    </>
  );
}

const SEND_CLASS = "btn btn-primary btn-lg w-full shrink-0 sm:w-auto";

/**
 * The form while it loads: its own heading and lines with empty boxes where the fields go, faded and out of reach, so it
 * takes the form's height at any width and nothing moves when the form arrives. The topic's hint is the one a first
 * visit shows (a question about learning or teaching share it).
 */
export function ContactFormGhost() {
  const box = (h = "") => <div className={`input ${h}`} />;
  return (
    <div aria-hidden inert data-contact-ghost className="flex flex-col gap-6 opacity-60">
      <FormHead />
      <div className="grid gap-6 sm:grid-cols-2">
        {["Your name", "Your email"].map((l) => (
          <div key={l}>
            <p className="field-label text-base">{l}</p>
            {box()}
          </div>
        ))}
      </div>
      <div>
        <p className="field-label text-base">What it’s about</p>
        {box()}
      </div>
      <div>
        <p className="field-label text-base">Message</p>
        <p className="mb-3 text-base leading-relaxed text-cocoa-2">{CONTACT_HINTS.learner.text}</p>
        {/* A 7-row message box's height (rows={7} below). */}
        {box("!min-h-0 h-[190px]")}
        <RuleRow left={MAX_CHARS} />
      </div>
      <SendRow button={<span className={SEND_CLASS}>Send message</span>} />
    </div>
  );
}

/**
 * The message has gone: the form gives way to this, and the focus comes here, so keyboard and screen-reader users hear
 * it went (the button they pressed went with the form).
 */
function Sent({ name, email }: { name: string; email: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="sent-in flex flex-col items-start" data-contact-sent>
      <span className="s-icon s-icon-round s-icon-olive" aria-hidden>
        <Check className="size-6" />
      </span>
      <h2 ref={heading} tabIndex={-1} className="focus-result display s-h3 mt-5 text-cocoa">
        Message received
      </h2>
      <p className="mt-2 text-base leading-relaxed text-cocoa-2">{name ? `Thanks, ${name}. We’ll reply to ${email}.` : "Thanks for writing to us."}</p>
      <Link href="/" className="btn btn-secondary mt-7 w-full sm:w-auto">
        Back to the home page
      </Link>
    </div>
  );
}

/**
 * The Contact us form. A link can choose the topic and say where it came from (/contact?topic=payment&from=/payments/x),
 * so a message about a receipt arrives already labelled. Without "from", a visit that came from another page of the
 * site (a full page load, like a new tab) still records it. Every field is needed, which the form says before anyone
 * sends it, and the message's limits are said up front too: at least 10 characters, and the count of what's left shows
 * near the 4,000 it can hold.
 */
export function ContactForm({ name, email, topic }: { name: string; email: string; topic: ContactTopic }) {
  const params = useSearchParams();
  const asked = params.get("topic");
  const [chosen, setChosen] = useState<ContactTopic>(isContactTopic(asked) ? asked : topic);
  const referrer = useSyncExternalStore(noSubscribe, referrerPath, () => null);
  const from = sitePath(params.get("from")) ?? referrer;
  // An error page passes its reference, so the team can find the failure in the server's log.
  const reference = params.get("ref")?.replace(/[^\w-]/g, "").slice(0, 64);
  const opening = reference ? `Error reference: ${reference}\n\n` : undefined;
  const [length, setLength] = useState(opening?.length ?? 0);
  const [state, action, pending] = useActionForm<ContactState, FormData>(sendContactMessage, undefined);
  const fe = state?.fieldErrors ?? {};
  const hint = CONTACT_HINTS[chosen];
  const left = MAX_CHARS - length;

  if (state?.sent) return <Sent name={state.sent.name} email={state.sent.email} />;

  const err = (field: string) =>
    fe[field] ? (
      <p id={`${field}-err`} className="mt-2 text-base leading-snug text-danger" role="alert">
        {fe[field]}
      </p>
    ) : null;

  return (
    <form onSubmit={action} className="flex flex-col gap-6" aria-labelledby="c-form-h" noValidate>
      <FormHead />
      <div className="grid gap-6 sm:grid-cols-2">
        <div>
          <label htmlFor="c-name" className="field-label text-base">
            Your name
          </label>
          <input
            id="c-name"
            name="name"
            defaultValue={name}
            autoComplete="name"
            maxLength={80}
            required
            className="input"
            aria-invalid={!!fe.name}
            aria-describedby={fe.name ? "name-err" : undefined}
          />
          {err("name")}
        </div>
        <div>
          <label htmlFor="c-email" className="field-label text-base">
            Your email
          </label>
          <input
            id="c-email"
            name="email"
            type="email"
            defaultValue={email}
            autoComplete="email"
            required
            className="input"
            aria-invalid={!!fe.email}
            aria-describedby={fe.email ? "email-err" : undefined}
          />
          {err("email")}
        </div>
      </div>
      <div>
        <label htmlFor="c-topic" className="field-label text-base">
          What it’s about
        </label>
        <select
          id="c-topic"
          name="topic"
          value={chosen}
          onChange={(e) => isContactTopic(e.target.value) && setChosen(e.target.value)}
          required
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
        <label htmlFor="c-message" className="field-label text-base">
          Message
        </label>
        <p id="c-message-hint" className="mb-3 text-base leading-relaxed text-cocoa-2">
          {hint.text}
          {hint.link && (
            <>
              {" "}
              <Link href={hint.link.href} className="py-1 font-semibold text-tangerine-ink underline decoration-tangerine-ink/40 underline-offset-4 hover:decoration-tangerine-ink" target="_blank">
                {hint.link.label}
                <span className="sr-only"> (opens in a new tab)</span>
              </Link>
            </>
          )}
        </p>
        <textarea
          id="c-message"
          name="message"
          rows={7}
          maxLength={MAX_CHARS}
          required
          className="input"
          aria-invalid={!!fe.message}
          aria-describedby={fe.message ? "c-message-hint c-message-rule message-err" : "c-message-hint c-message-rule"}
          defaultValue={opening}
          onChange={(e) => setLength(e.target.value.length)}
        />
        <RuleRow left={left} />
        <p className="sr-only" aria-live="polite">
          {limitWords(left)}
        </p>
        {err("message")}
      </div>
      {from && <input type="hidden" name="page" value={from} />}
      {/* For bots only: hidden from people and from assistive technology. */}
      <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor="c-website">Website</label>
        <input id="c-website" name="website" tabIndex={-1} autoComplete="off" />
      </div>
      {state?.error && (
        <p className="notice notice-error text-base" role="alert">
          {state.error}
        </p>
      )}
      <SendRow
        button={
          <button className={SEND_CLASS} disabled={pending}>
            {pending ? "Sending…" : "Send message"}
          </button>
        }
      />
    </form>
  );
}
