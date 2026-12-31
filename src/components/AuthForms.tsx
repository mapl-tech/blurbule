"use client";

import { useActionForm } from "./useActionForm";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { sitePathOrNull } from "@/lib/paths";
import { finishAppleSignup, finishGoogleSignup, login, signup, type AuthState } from "@/app/actions/auth";
import { NAME_MAX } from "@/lib/names";
import { HEARD_ABOUT, HEARD_OTHER_MAX } from "@/lib/heard-about";
import { MIN_AGE } from "@/lib/legal";
import { PASSWORD_MANAGER_RULES, PASSWORD_MAX, PASSWORD_RULES } from "@/lib/password-rules";
import type { Side } from "@/lib/sides";
import { Check, Eye, EyeOff } from "./icons";
import { GoogleButton } from "./GoogleButton";
import { AppleButton } from "./AppleButton";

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
        hint="Private. Only you and our team see it."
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
 * Finishing signing up with Google (/signup/google), for someone Google didn't give a full name (lib/google.ts): their
 * name, and the newsletter box. Like every account made with Google, it starts as a learner; teaching is added from the
 * portal. The email address is Google's, so it's shown, not asked, and there's no password to choose.
 */
export function GoogleSignupForm(props: { email: string; first: string; last: string }) {
  return <FinishSignupForm provider="google" {...props} />;
}

/** /signup/apple's form: the same as Google's, for someone Apple didn't give a full name (lib/apple-web.ts). */
export function AppleSignupForm(props: { email: string; first: string; last: string }) {
  return <FinishSignupForm provider="apple" {...props} />;
}

/** Finishing a sign-up with Google or Apple: the name, the address it gave (already confirmed), the newsletter box. */
function FinishSignupForm({ provider, email, first, last }: { provider: "google" | "apple"; email: string; first: string; last: string }) {
  const [state, action, pending] = useActionForm<AuthState, FormData>(provider === "apple" ? finishAppleSignup : finishGoogleSignup, undefined);
  const tz = useBrowserTimezone();
  const fe = state?.fieldErrors ?? {};
  const emailId = useId();
  if (state?.locked) {
    return (
      <div className="flex flex-col items-start gap-5">
        <p className="notice notice-error w-full" role="alert">
          {state.error}
        </p>
        {provider === "apple" ? (
          <AppleButton href="/api/auth/apple?from=signup" className="sm:w-auto" />
        ) : (
          <GoogleButton href="/api/auth/google?from=signup" className="sm:w-auto" />
        )}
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
      <NameFields role="learner" errors={fe} first={first} last={last} />
      <div>
        <label htmlFor={emailId} className="field-label">
          Email
        </label>
        <input id={emailId} type="email" value={email} readOnly className="input bg-paper-2 text-ink-2" aria-describedby={`${emailId}-hint`} />
        <p id={`${emailId}-hint`} className="field-hint">
          {provider === "apple" ? "From your Apple Account, and already confirmed." : "From your Google account, and already confirmed."}
        </p>
      </div>
      <input type="hidden" name="timezone" value={tz} />
      <HeardAboutField />
      <NewsletterTick boxed />
      <AgreementNote />
      <button className="btn btn-primary w-full" disabled={pending}>
        {pending ? "Creating your account…" : "Create my account"}
      </button>
    </form>
  );
}

/**
 * One form to learn, teach or both: name, email, password, time zone and the terms are asked once, whichever they pick.
 * Someone on both takes one face photo, used for both profiles (the user, 2026-12-14: "only one picture will be taken
 * whether they have 1 or 2 profiles").
 */
export function SignupForm({
  intro,
  artistIntro,
  before,
  artistBefore,
}: {
  /** The heading and line for anyone signing up. */
  intro: ReactNode;
  /** For someone who came to teach (?role=expert): shown instead while "Teach makeup" is ticked. */
  artistIntro?: ReactNode;
  /** Between the heading and the form: a problem with Google, and the Google button. */
  before?: ReactNode;
  /** The Google button that adds teaching once the account exists, shown instead while "Teach makeup" is ticked. */
  artistBefore?: ReactNode;
}) {
  const params = useSearchParams();
  const [sides, setSides] = useState<Side[]>([params.get("role") === "expert" ? "artist" : "learner"]);
  const toggle = (side: Side) => setSides((now) => (now.includes(side) ? now.filter((s) => s !== side) : [...now, side]));
  const [state, action, pending] = useActionForm<AuthState, FormData>(signup, undefined);
  const tz = useBrowserTimezone();
  const fe = state?.fieldErrors ?? {};
  const both = sides.length === 2;
  // "Teach makeup" ticked: the Google button that adds teaching, on either sign-up page; and for someone who came to
  // teach, still choosing to, the artist heading.
  const teaching = sides.includes("artist");
  const asArtist = !!artistIntro && teaching;

  return (
    <>
      {/* The heading and the Google button follow the choice under "I want to": someone who came to teach and then
          chose only to learn doesn't read "Create your artist account" over a "Create my account" button, or have
          Google add teaching anyway; and someone who ticks "Teach makeup" on the plain page doesn't lose it by
          continuing with Google (2026-12-21). */}
      {asArtist ? artistIntro : intro}
      {teaching && artistBefore !== undefined ? artistBefore : before}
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
        <HeardAboutField />
        <NewsletterTick boxed />
        <AgreementNote />
        <button className="btn btn-primary w-full" disabled={pending}>
          {pending ? "Creating your account…" : sides.length === 1 && sides[0] === "artist" ? "Create my artist account" : "Create my account"}
        </button>
        <p className="text-center text-small text-ink-2">
          Already have an account?{" "}
          {/* A whole 44 by 44 to tap, like "Forgot your password?" ("Log in" alone is a hair under 44px wide) (sign-up
              redesign, 2026-12-20). */}
          <Link href={withNext("/login", params.get("next"))} className="inline-flex min-h-11 min-w-11 items-center justify-center font-semibold text-berry underline underline-offset-4">
            Log in
          </Link>
        </p>
      </form>
    </>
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
        <Link href={withNext("/signup", params.get("next"))} className="inline-flex min-h-11 items-center font-semibold text-berry underline underline-offset-4">
          Create an account
        </Link>
      </p>
    </form>
  );
}

/**
 * "How did you hear about us?" (the user, 2026-12-30), optional: it starts on an empty choice, and skipping it is fine.
 * Choosing Other opens a short box to say where. Sent with the form (heardAbout, heardAboutOther) and kept on the account
 * (lib/heard-about.ts).
 */
export function HeardAboutField() {
  const id = useId();
  const [choice, setChoice] = useState("");
  return (
    <div className="flex flex-col gap-3">
      <div>
        <label htmlFor={`${id}-q`} className="field-label">
          How did you hear about us? <span className="font-normal text-ink-2">(optional)</span>
        </label>
        <select id={`${id}-q`} name="heardAbout" value={choice} onChange={(e) => setChoice(e.target.value)} className="input">
          <option value="">Choose one</option>
          {HEARD_ABOUT.map((h) => (
            <option key={h.key} value={h.key}>
              {h.label}
            </option>
          ))}
        </select>
      </div>
      {choice === "other" && (
        <div>
          <label htmlFor={`${id}-o`} className="field-label">
            Where? <span className="font-normal text-ink-2">(optional)</span>
          </label>
          <input id={`${id}-o`} name="heardAboutOther" type="text" maxLength={HEARD_OTHER_MAX} autoComplete="off" className="input" />
        </div>
      )}
    </div>
  );
}

/** What the newsletter box promises: nothing about how often or what's in it (the user, 2026-12-17). */
const NEWSLETTER_NOTE = "Unsubscribe in one click, anytime.";

/**
 * The newsletter, asked for with a box that starts unticked (the user, 2026-12-15: CASL counts only a clear yes). On the
 * sign-up forms it goes with the form (name "newsletter"); at checkout it's saved as it's ticked (CheckoutNewsletter).
 * `boxed`, on the forms that create an account: a panel of its own, set apart from the fields above and the terms below
 * (the user, 2026-12-17: it looked crowded), the whole panel a tap target, tinted once ticked like the learn/teach choice.
 * Checkout draws its own panel round it.
 */
export function NewsletterTick({ checked, onChange, boxed = false }: { checked?: boolean; onChange?: (on: boolean) => void; boxed?: boolean }) {
  const id = useId();
  const control = onChange ? { checked: !!checked, onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange(e.target.checked) } : {};
  if (boxed) {
    return (
      <label className="mt-1 flex cursor-pointer items-start gap-3 rounded-[18px] border border-line bg-paper-2 px-4 py-3.5 transition-colors has-[:checked]:border-berry has-[:checked]:bg-berry-soft has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-berry">
        <input
          type="checkbox"
          name="newsletter"
          value="yes"
          {...control}
          aria-labelledby={`${id}-title`}
          aria-describedby={`${id}-note`}
          className="mt-0.5 size-5 shrink-0 cursor-pointer accent-[var(--berry)]"
        />
        <span className="min-w-0">
          <span id={`${id}-title`} className="block text-small font-semibold text-ink">
            Send me Blurbule’s newsletter
          </span>
          <span id={`${id}-note`} className="mt-0.5 block text-label text-ink-2">
            {NEWSLETTER_NOTE}
          </span>
        </span>
      </label>
    );
  }
  return (
    <div className="flex items-start gap-3">
      <input
        id={id}
        type="checkbox"
        name="newsletter"
        value="yes"
        {...control}
        aria-describedby={`${id}-note`}
        className="mt-0.5 size-5 shrink-0 cursor-pointer accent-[var(--berry)]"
      />
      <div>
        <label htmlFor={id} className="cursor-pointer text-small font-semibold text-ink">
          Send me Blurbule’s newsletter
        </label>
        <p id={`${id}-note`} className="text-label text-ink-2">
          {NEWSLETTER_NOTE}
        </p>
      </div>
    </div>
  );
}

/**
 * Under Continue with Apple and Continue with Google, where pressing either can make an account (lib/apple-web.ts,
 * lib/google.ts): what that agrees to, as AgreementNote says under the sign-up form. `lead`: a sentence before it.
 */
export function ContinueAgreementNote({ lead }: { lead?: string }) {
  return (
    <p className="mt-3 text-label text-ink-2">
      {lead ? `${lead} ` : ""}By continuing, you confirm you’re {MIN_AGE} or older and agree to our{" "}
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

/**
 * What creating an account agrees to, right above the button that does it. The links open in a new tab, so what's
 * been typed into the form stays put.
 */
export function AgreementNote() {
  return (
    <p className="text-label text-ink-2">
      By creating an account, you confirm you’re {MIN_AGE} or older and agree to our{" "}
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
