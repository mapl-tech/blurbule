"use client";

import { useActionForm } from "./useActionForm";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { sitePathOrNull } from "@/lib/paths";
import { finishGoogleSignup, login, signup, type AuthState } from "@/app/actions/auth";
import { NAME_MAX } from "@/lib/names";
import { MIN_AGE } from "@/lib/legal";
import { PASSWORD_MANAGER_RULES, PASSWORD_MAX, PASSWORD_RULES } from "@/lib/password-rules";
import type { Side } from "@/lib/sides";
import { Check, Eye, EyeOff } from "./icons";
import { GoogleButton } from "./GoogleButton";

/** A link between log in and sign up that keeps where they were headed (?next), when it's a path on this site. */
function withNext(path: string, next: string | null) {
  return sitePathOrNull(next) ? `${path}?next=${encodeURIComponent(next!)}` : path;
}

export function Field({
  label,
  name,
  type = "text",
  autoComplete,
  error,
  hint,
  defaultValue,
  value,
  onChange,
  maxLength,
  inputMode,
}: {
  label: string;
  name: string;
  type?: string;
  autoComplete?: string;
  error?: string;
  hint?: string;
  defaultValue?: string;
  /** With onChange, makes the field controlled. */
  value?: string;
  onChange?: (value: string) => void;
  maxLength?: number;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
}) {
  // Unique on the page: the account page has three forms with a password field.
  const id = `f-${name}-${useId()}`;
  const password = type === "password";
  const [shown, setShown] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // A revealed password hides again when its form is emptied (the account page's, once saved).
  useEffect(() => {
    if (!password) return;
    const form = input.current?.form;
    const hide = () => setShown(false);
    form?.addEventListener("reset", hide);
    return () => form?.removeEventListener("reset", hide);
  }, [password]);
  const field = (
    <input
      ref={input}
      id={id}
      name={name}
      type={password && shown ? "text" : type}
      autoComplete={autoComplete}
      inputMode={inputMode}
      defaultValue={value === undefined ? defaultValue : undefined}
      value={value}
      onChange={onChange ? (e) => onChange(e.target.value) : undefined}
      maxLength={maxLength}
      className={password ? "input pr-[100px]" : "input"}
      aria-invalid={!!error}
      aria-describedby={error ? `${id}-err` : hint ? `${id}-hint` : undefined}
      required
    />
  );
  return (
    <div>
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      {password ? (
        <div className="relative">
          {field}
          <RevealButton shown={shown} onToggle={() => setShown((s) => !s)} />
        </div>
      ) : (
        field
      )}
      {error ? (
        <p id={`${id}-err`} className="mt-1.5 text-label text-danger" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="field-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Shows or hides what's typed in a password field. The eye and the word say what a press does: "Show" while the
 * password is hidden, "Hide" while it shows.
 */
function RevealButton({ shown, onToggle }: { shown: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="absolute inset-y-0 right-1 my-auto inline-flex h-11 items-center gap-1.5 rounded-[12px] px-3 text-small font-semibold text-berry transition-colors hover:bg-berry-soft"
    >
      {shown ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
      {shown ? "Hide" : "Show"}
      <span className="sr-only"> password</span>
    </button>
  );
}

/**
 * A new password, with what it needs listed underneath and ticked off as they type (lib/password-rules.ts). The server
 * checks the same rules, and that the password hasn't leaked in a data breach. The list describes the field, so screen
 * readers hear it too, each rule with whether it's met. Show lets people check what they typed, since there's no second
 * field to catch a typo.
 */
export function NewPasswordField({ label = "Password", error }: { label?: string; error?: string }) {
  const id = `f-password-${useId()}`;
  const [value, setValue] = useState("");
  const [shown, setShown] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // A form emptied once the password is saved (the account page's) starts the list over too.
  useEffect(() => {
    const form = input.current?.form;
    const clear = () => {
      setValue("");
      setShown(false);
    };
    form?.addEventListener("reset", clear);
    return () => form?.removeEventListener("reset", clear);
  }, []);
  return (
    <div className="@container">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <div className="relative">
        <input
          ref={input}
          id={id}
          name="password"
          type={shown ? "text" : "password"}
          autoComplete="new-password"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          maxLength={PASSWORD_MAX}
          className="input pr-[100px]"
          aria-invalid={!!error}
          aria-describedby={`${error ? `${id}-err ` : ""}${id}-rules`}
          required
          {...{ passwordrules: PASSWORD_MANAGER_RULES }}
        />
        <RevealButton shown={shown} onToggle={() => setShown((s) => !s)} />
      </div>
      {error && (
        <p id={`${id}-err`} className="mt-1.5 text-label text-danger" role="alert">
          {error}
        </p>
      )}
      <ul id={`${id}-rules`} role="list" aria-label="Your password needs" className="mt-2.5 grid gap-x-4 gap-y-1 text-small @sm:grid-cols-2">
        {PASSWORD_RULES.map((r) => {
          const met = r.test(value);
          return (
            <li key={r.key} className={`flex min-h-6 items-center gap-2 ${met ? "text-ink" : "text-ink-2"}`}>
              {met ? (
                <span aria-hidden className="grid size-[18px] shrink-0 place-items-center rounded-full bg-sage text-white">
                  <Check className="size-3" />
                </span>
              ) : (
                <span aria-hidden className="size-[18px] shrink-0 rounded-full border-2 border-line-strong" />
              )}
              {r.label}
              <span className="sr-only">{met ? " (done)" : " (to do)"}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const noSubscribe = () => () => {};

/** The browser's time zone ("" during server rendering). */
export function useBrowserTimezone() {
  return useSyncExternalStore(noSubscribe, () => Intl.DateTimeFormat().resolvedOptions().timeZone, () => "");
}

/** True once running in the browser. */
export function useIsClient() {
  return useSyncExternalStore(noSubscribe, () => true, () => false);
}

/**
 * First and last name, asked separately. Everyone else only ever sees the first name, so the hints say who sees what:
 * artists see a learner's, learners see an artist's.
 */
export function NameFields({ role, errors, first, last }: { role: string; errors: Record<string, string>; first?: string; last?: string }) {
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <Field
        label="First name"
        name="firstName"
        autoComplete="given-name"
        defaultValue={first}
        error={errors.firstName}
        maxLength={NAME_MAX}
        hint={role === "expert" ? "Learners see only your first name." : role === "learner" ? "Artists see only your first name." : "Others see only your first name."}
      />
      <Field
        label="Last name"
        name="lastName"
        autoComplete="family-name"
        defaultValue={last}
        error={errors.lastName}
        maxLength={NAME_MAX}
        hint="Private: only you and our team see it."
      />
    </div>
  );
}

/** Learn, teach or both: the first thing either sign-up form asks. Someone on both is told what comes next. */
function SideChoice({ sides, onToggle, error }: { sides: Side[]; onToggle: (side: Side) => void; error?: string }) {
  const sideHelp = useId();
  return (
    <fieldset aria-describedby={`${sideHelp}-hint${error ? ` ${sideHelp}-err` : ""}`}>
      <legend className="field-label">I want to</legend>
      <p id={`${sideHelp}-hint`} className="field-hint mt-0 mb-2.5">
        Choose one or both. You can add the other any time.
      </p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {(
          [
            ["learner", "Learn makeup", "Match with pros who share my features"],
            ["artist", "Teach makeup", "Share my looks and get paid to teach"],
          ] as const
        ).map(([value, title, sub]) => (
          <label
            key={value}
            className="card flex cursor-pointer gap-3 p-4 has-[:checked]:border-berry has-[:checked]:bg-berry-soft has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-berry"
          >
            <input
              type="checkbox"
              name="side"
              value={value}
              checked={sides.includes(value)}
              onChange={() => onToggle(value)}
              className="mt-1 size-5 shrink-0 accent-[var(--berry)]"
            />
            <span>
              <span className="block font-semibold">{title}</span>
              <span className="block text-label text-balance text-ink-2">{sub}</span>
            </span>
          </label>
        ))}
      </div>
      {error && (
        <p id={`${sideHelp}-err`} className="mt-1.5 text-label text-danger" role="alert">
          {error}
        </p>
      )}
      {sides.length === 2 && (
        <p className="notice notice-info mt-3 text-small">
          You’ll take one private face photo, and it’s used for both your learner and artist profiles.
        </p>
      )}
    </fieldset>
  );
}

/**
 * Finishing signing up with Google (/signup/google): what they're here to do and their names, as Google gave them. The
 * email address is Google's, so it's shown, not asked, and there's no password to choose.
 */
export function GoogleSignupForm({ email, first, last, side }: { email: string; first: string; last: string; side: Side | null }) {
  const [sides, setSides] = useState<Side[]>([side ?? "learner"]);
  const toggle = (s: Side) => setSides((now) => (now.includes(s) ? now.filter((x) => x !== s) : [...now, s]));
  const [state, action, pending] = useActionForm<AuthState, FormData>(finishGoogleSignup, undefined);
  const tz = useBrowserTimezone();
  const fe = state?.fieldErrors ?? {};
  const emailId = useId();
  if (state?.locked) {
    return (
      <div className="flex flex-col items-start gap-5">
        <p className="notice notice-error w-full" role="alert">
          {state.error}
        </p>
        <GoogleButton href="/api/auth/google?from=signup" className="sm:w-auto" />
      </div>
    );
  }
  return (
    <form onSubmit={action} className="flex flex-col gap-5" noValidate>
      {state?.error && (
        <p className="notice notice-error" role="alert">
          {state.error}
        </p>
      )}
      <SideChoice sides={sides} onToggle={toggle} error={fe.side} />
      <NameFields role={sides.length === 2 ? "both" : sides[0] === "artist" ? "expert" : "learner"} errors={fe} first={first} last={last} />
      <div>
        <label htmlFor={emailId} className="field-label">
          Email
        </label>
        <input id={emailId} type="email" value={email} readOnly className="input bg-paper-2 text-ink-2" aria-describedby={`${emailId}-hint`} />
        <p id={`${emailId}-hint`} className="field-hint">
          From your Google account, and already confirmed.
        </p>
      </div>
      <input type="hidden" name="timezone" value={tz} />
      <NewsletterTick />
      <AgreementNote />
      <button className="btn btn-primary w-full" disabled={pending}>
        {pending ? "Creating your account…" : sides.length === 1 && sides[0] === "artist" ? "Create my artist account" : "Create my account"}
      </button>
    </form>
  );
}

/**
 * One form to learn, teach or both: name, email, password, time zone and the terms are asked once, whichever they pick.
 * Someone on both takes one face photo, used for both profiles (the user, 2026-12-14: "only one picture will be taken
 * whether they have 1 or 2 profiles").
 */
export function SignupForm() {
  const params = useSearchParams();
  const [sides, setSides] = useState<Side[]>([params.get("role") === "expert" ? "artist" : "learner"]);
  const toggle = (side: Side) => setSides((now) => (now.includes(side) ? now.filter((s) => s !== side) : [...now, side]));
  const [state, action, pending] = useActionForm<AuthState, FormData>(signup, undefined);
  const tz = useBrowserTimezone();
  const fe = state?.fieldErrors ?? {};
  const both = sides.length === 2;

  return (
    <form onSubmit={action} className="flex flex-col gap-5" noValidate>
      <SideChoice sides={sides} onToggle={toggle} error={fe.side} />
      <NameFields role={both ? "both" : sides[0] === "artist" ? "expert" : "learner"} errors={fe} />
      <Field label="Email" name="email" type="email" autoComplete="email" inputMode="email" error={fe.email} />
      <NewPasswordField error={fe.password} />
      <input type="hidden" name="timezone" value={tz} />
      <input type="hidden" name="next" value={params.get("next") ?? ""} />
      {/* Shades confirmed on the skin tone finder, carried into setting up the profile. */}
      {params.getAll("depth").map((d) => (
        <input key={d} type="hidden" name="depth" value={d} />
      ))}
      <NewsletterTick />
      <AgreementNote />
      <button className="btn btn-primary w-full" disabled={pending}>
        {pending ? "Creating your account…" : sides.length === 1 && sides[0] === "artist" ? "Create my artist account" : "Create my account"}
      </button>
      <p className="text-center text-small text-ink-2">
        Already have an account?{" "}
        <Link href={withNext("/login", params.get("next"))} className="font-semibold text-berry underline underline-offset-4">
          Log in
        </Link>
      </p>
    </form>
  );
}

export function LoginForm() {
  const params = useSearchParams();
  const [state, action, pending] = useActionForm<AuthState, FormData>(login, undefined);
  return (
    <form onSubmit={action} className="flex flex-col gap-5" noValidate>
      {state?.error && (
        <p className="notice notice-error" role="alert">
          {state.error}
        </p>
      )}
      <Field label="Email" name="email" type="email" autoComplete="email" inputMode="email" />
      <div>
        <Field label="Password" name="password" type="password" autoComplete="current-password" />
        <Link href="/forgot-password" className="mt-2 inline-flex min-h-11 items-center text-small font-semibold text-berry underline underline-offset-4">
          Forgot your password?
        </Link>
      </div>
      <input type="hidden" name="next" value={params.get("next") ?? ""} />
      <button className="btn btn-primary w-full" disabled={pending}>
        {pending ? "Logging in…" : "Log in"}
      </button>
      {/* The sign-up page asks whether they want to learn or teach. Sent here partway through something (a ?next),
          they're brought back to it once their account exists. */}
      <p className="text-center text-small text-ink-2">
        New here?{" "}
        <Link href={withNext("/signup", params.get("next"))} className="font-semibold text-berry underline underline-offset-4">
          Create an account
        </Link>
      </p>
    </form>
  );
}

/**
 * The newsletter, asked for with a box that starts unticked (the user, 2026-12-15: CASL counts only a clear yes). On the
 * sign-up forms it goes with the form (name "newsletter"); at checkout it's saved as it's ticked (CheckoutNewsletter).
 */
export function NewsletterTick({ checked, onChange }: { checked?: boolean; onChange?: (on: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <input
        id={id}
        type="checkbox"
        name="newsletter"
        value="yes"
        {...(onChange ? { checked: !!checked, onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange(e.target.checked) } : {})}
        aria-describedby={`${id}-note`}
        className="mt-0.5 size-5 shrink-0 cursor-pointer accent-[var(--berry)]"
      />
      <div>
        <label htmlFor={id} className="cursor-pointer text-small font-semibold text-ink">
          Send me Blurbule’s newsletter
        </label>
        <p id={`${id}-note`} className="text-label text-ink-2">
          Once a month, with what’s new. Unsubscribe in one click, any time.
        </p>
      </div>
    </div>
  );
}

/**
 * What creating an account agrees to, right above the button that does it. The links open in a new tab, so what's
 * been typed into the form stays put.
 */
export function AgreementNote() {
  return (
    <p className="text-label text-ink-2">
      By creating an account, you confirm you&apos;re {MIN_AGE} or older and agree to our{" "}
      <Link href="/terms" target="_blank" className="font-semibold text-berry underline underline-offset-4">
        Terms of Service<span className="sr-only"> (opens in a new tab)</span>
      </Link>
      . Our{" "}
      <Link href="/privacy" target="_blank" className="font-semibold text-berry underline underline-offset-4">
        Privacy Policy<span className="sr-only"> (opens in a new tab)</span>
      </Link>{" "}
      explains how we use your information.
    </p>
  );
}
