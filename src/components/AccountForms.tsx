"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useActionForm } from "./useActionForm";
import { Field, NameFields, NewPasswordField } from "./AuthForms";
import { GoogleButton } from "./GoogleButton";
import { AppleButton } from "./AppleButton";
import { signInWith } from "@/lib/sign-in-words";
import { formatUsd } from "@/lib/money";
import {
  changeEmail,
  changePassword,
  deleteAccount,
  disconnectApple,
  disconnectGoogle,
  requestPasswordReset,
  resendVerification,
  resetPassword,
  saveNames,
  sendPasswordSetupLink,
  type AccountState,
  type ResetRequestState,
  type ResetState,
} from "@/app/actions/account";

/** A form's answer: what went wrong, or what happened. */
function Outcome({ state }: { state: { error?: string; ok?: string } | undefined }) {
  if (state?.error)
    return (
      <p className="notice notice-error" role="alert">
        {state.error}
      </p>
    );
  if (state?.ok)
    return (
      <p className="notice notice-success" role="status">
        {state.ok}
      </p>
    );
  return null;
}

/** Sends the email confirmation link again. */
export function ResendLinkForm({ label = "Send the link again" }: { label?: string }) {
  const [state, action, pending] = useActionForm<AccountState, FormData>(resendVerification, undefined);
  return (
    <form onSubmit={action} className="flex flex-col items-start gap-3">
      <button className="btn btn-secondary btn-sm" disabled={pending}>
        {pending ? "Sending…" : label}
      </button>
      {/* An email address is one long word: it breaks where it has to, never past the edge of what holds it. */}
      {state?.ok && (
        <p className="text-small font-medium text-sage [overflow-wrap:anywhere]" role="status">
          {state.ok}
        </p>
      )}
      {state?.error && (
        <p className="text-small font-medium text-danger [overflow-wrap:anywhere]" role="alert">
          {state.error}
        </p>
      )}
    </form>
  );
}

export function ForgotPasswordForm() {
  const [state, action, pending] = useActionForm<ResetRequestState, FormData>(requestPasswordReset, undefined);
  if (state?.sent) {
    return (
      <div className="flex flex-col gap-5">
        <p className="notice notice-success" role="status">
          Check your inbox. If there’s a Blurbule account for {state.sent}, a link to choose a new password is on its way. It works
          for 1 hour.
        </p>
        <p className="text-small text-ink-2">Nothing after a few minutes? Check your spam folder, and that you used the email you signed up with.</p>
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
      <Field label="Email" name="email" type="email" autoComplete="email" inputMode="email" error={state?.fieldErrors?.email} />
      <button className="btn btn-primary w-full" disabled={pending}>
        {pending ? "Sending…" : "Email me a reset link"}
      </button>
      <p className="text-center text-small text-ink-2">
        Remembered it?{" "}
        <Link href="/login" className="font-semibold text-berry underline underline-offset-4">
          Log in
        </Link>
      </p>
    </form>
  );
}

export function ResetPasswordForm({ token, email, askNames }: { token: string; email: string; askNames: boolean }) {
  const [state, action, pending] = useActionForm<ResetState, FormData>(resetPassword.bind(null, token), undefined);
  const names = askNames || !!state?.askNames;
  if (state?.expired) {
    return (
      <div className="flex flex-col items-start gap-5">
        <p className="notice notice-error w-full" role="alert">
          This link has expired or was already used. Reset links work once, for 1 hour.
        </p>
        <Link href="/forgot-password" className="btn btn-primary">
          Email me a new link
        </Link>
      </div>
    );
  }
  return (
    <form onSubmit={action} className="flex flex-col gap-5" noValidate>
      {/* For password managers: which account the new password belongs to. */}
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      {/* The first proof of an address nobody had confirmed (lib/account.ts, startFresh). */}
      {names && (
        <>
          <p className="notice notice-info">
            This email address hadn’t been confirmed yet. In case someone else signed up with it by mistake, saving clears
            the account’s name and face photo, so add your name here. You’ll take a new photo after.
          </p>
          <NameFields role="" errors={state?.fieldErrors ?? {}} />
        </>
      )}
      <NewPasswordField label="New password" error={state?.fieldErrors?.password} />
      <button className="btn btn-primary w-full" disabled={pending}>
        {pending ? "Saving…" : names ? "Save my name and password" : "Save my new password"}
      </button>
    </form>
  );
}

export function NamesForm({ first, last, role }: { first: string; last: string; role: string }) {
  const [state, action, pending] = useActionForm<AccountState, FormData>(saveNames, undefined);
  const fe = state?.fieldErrors ?? {};
  return (
    <form onSubmit={action} className="flex flex-col items-start gap-5" noValidate>
      <div className="w-full">
        <NameFields role={role} errors={fe} first={first} last={last} />
      </div>
      <Outcome state={state} />
      <button className="btn btn-secondary" disabled={pending}>
        {pending ? "Saving…" : "Save name"}
      </button>
    </form>
  );
}

/**
 * How someone proves it's them before a change: their password, or with no password (they signed up with Apple or
 * Google), a check with Apple or Google first ("check"), which then counts for a few minutes ("confirmed").
 */
export type Identity = "password" | "check" | "confirmed";

/** The buttons that start that check: one for each way the account logs in (Apple, Google), with its address. */
export type SignInChecks = { apple?: string; google?: string };

/**
 * Before a change, for someone who logs in with Apple or Google only: the way to confirm it's them, with whichever
 * they use. The buttons share a width: the wider one's.
 */
function ConfirmItsYou({ checks, what }: { checks: SignInChecks; what: string }) {
  const ways = { apple: !!checks.apple, google: !!checks.google };
  // Signing in with neither, and no password, can't happen (disconnecting needs a password); the way out is still shown.
  if (!ways.apple && !ways.google) return <p className="text-small text-ink-2">To {what}, first choose a password above.</p>;
  const by = signInWith(ways);
  return (
    <div className="flex w-full flex-col items-start gap-4">
      <p className="text-small text-ink-2">
        {ways.apple && ways.google
          ? `You log in with Apple and Google, so to ${what}, confirm it’s you with either one first.`
          : `You log in with ${by}, so to ${what}, confirm it’s you with ${by} first.`}
      </p>
      <div className="flex w-full flex-col gap-3 sm:w-auto">
        {checks.apple && <AppleButton href={checks.apple} />}
        {checks.google && <GoogleButton href={checks.google} />}
      </div>
    </div>
  );
}

/** After the check with Apple or Google: how long it counts for. */
function Confirmed({ minutes }: { minutes: number }) {
  return (
    <p className="notice notice-success w-full" role="status">
      Thanks, that’s you. You have {minutes} minutes to make your change.
    </p>
  );
}

export function EmailForm({ identity = "password", checks = {}, minutes = 10 }: { identity?: Identity; checks?: SignInChecks; minutes?: number }) {
  const [state, action, pending] = useActionForm<AccountState, FormData>(changeEmail, undefined);
  const fe = state?.fieldErrors ?? {};
  // Once a change is on its way, its "Almost done" stays: the check it used is spent, so the page, refreshed, asks for a
  // new one only for the next change.
  if (identity === "check") return state?.ok ? <Outcome state={state} /> : <ConfirmItsYou checks={checks} what="change your email address" />;
  return (
    <form onSubmit={action} className="flex flex-col items-start gap-5" noValidate>
      {identity === "confirmed" && !state?.ok && <Confirmed minutes={minutes} />}
      <div className={`grid w-full gap-5 ${identity === "password" ? "sm:grid-cols-2" : "max-w-[420px]"}`}>
        <Field label="New email address" name="email" type="email" autoComplete="email" inputMode="email" error={fe.email} />
        {identity === "password" && <Field label="Your password" name="password" type="password" autoComplete="current-password" error={fe.password} />}
      </div>
      <Outcome state={state} />
      <button className="btn btn-secondary" disabled={pending}>
        {pending ? "Sending a link…" : "Change email"}
      </button>
    </form>
  );
}

export function PasswordForm({ email }: { email: string }) {
  const [state, action, pending] = useActionForm<AccountState, FormData>(changePassword, undefined);
  const fe = state?.fieldErrors ?? {};
  const form = useRef<HTMLFormElement>(null);
  // The fields empty once the new password is saved; they stay filled while there's something to correct.
  useEffect(() => {
    if (state?.ok) form.current?.reset();
  }, [state]);
  return (
    <form ref={form} onSubmit={action} className="flex flex-col items-start gap-5" noValidate>
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      <div className="grid w-full gap-5 sm:grid-cols-2">
        <Field label="Current password" name="current" type="password" autoComplete="current-password" error={fe.current} />
        <NewPasswordField label="New password" error={fe.password} />
      </div>
      <Outcome state={state} />
      <button className="btn btn-secondary" disabled={pending}>
        {pending ? "Saving…" : "Change password"}
      </button>
    </form>
  );
}

/** What each choice deletes, in the words the Account page shows (lib/profile-delete.ts does the deleting). */
export type DeleteOption = { choice: "learner" | "artist" | "account"; title: string; detail: string };
/** Something to sort out first (lib/profile-delete.ts Blocker): where, or the amount they can pay now. */
export type DeleteBlocker = { text: string; href?: string; linkText?: string; settle?: { owed: number; total: number; tax: number }; giveUp?: { cents: number; fee: number } };

const DELETE_WORDS = {
  learner: { tick: "I understand my learner profile and everything in it will be deleted, and this can’t be undone.", button: "Delete my learner profile", what: "delete your learner profile" },
  artist: { tick: "I understand my artist profile will be deleted, and this can’t be undone.", button: "Delete my artist profile", what: "delete your artist profile" },
  account: { tick: "I understand my account and everything in it will be deleted, and this can’t be undone.", button: "Delete my account", what: "delete your account" },
} as const;

/**
 * Deleting a profile or the account. With both profiles, a choice of three; with one, the account. What has to be sorted
 * out first is listed for the choice, with the way to sort it, and the form only shows once nothing is left.
 */
export function DeleteAccountForm({
  options,
  blockers,
  identity = "password",
  checks = {},
  minutes = 10,
  settleAction,
}: {
  options: DeleteOption[];
  blockers: Record<string, DeleteBlocker[]>;
  identity?: Identity;
  checks?: SignInChecks;
  minutes?: number;
  settleAction: () => Promise<void>;
}) {
  const [state, action, pending] = useActionForm<AccountState, FormData>(deleteAccount, undefined);
  const [choice, setChoice] = useState(options[0].choice);
  const [sure, setSure] = useState(false);
  const [givingUp, setGivingUp] = useState(false);
  const fe = state?.fieldErrors ?? {};
  const words = DELETE_WORDS[choice];
  const all = blockers[choice] ?? [];
  // Earnings too small for Wise to send don't stop them: they can give them up with a tick (the user, 2026-12-18).
  const giveUp = all.find((b) => b.giveUp);
  const todo = all.filter((b) => !b.giveUp);
  return (
    <div className="flex flex-col items-start gap-6">
      {options.length > 1 ? (
        <fieldset className="w-full">
          <legend className="mb-3 text-small font-semibold text-ink">What would you like to delete?</legend>
          <div className="grid gap-3">
            {options.map((o) => (
              <label
                key={o.choice}
                className={`flex cursor-pointer gap-3 rounded-2xl border p-4 transition-colors ${choice === o.choice ? "border-danger bg-danger-soft" : "border-line hover:border-ink-3"}`}
              >
                <input
                  type="radio"
                  name="what-choice"
                  value={o.choice}
                  checked={choice === o.choice}
                  onChange={() => {
                    setChoice(o.choice);
                    setSure(false);
                    setGivingUp(false);
                  }}
                  className="mt-1 size-5 shrink-0 accent-[var(--danger)]"
                />
                <span>
                  <span className="block font-semibold text-ink">{o.title}</span>
                  <span className="mt-1 block text-small text-ink-2">{o.detail}</span>
                </span>
              </label>
            ))}
          </div>
          {fe.what && (
            <p className="mt-1.5 text-label text-danger" role="alert">
              {fe.what}
            </p>
          )}
        </fieldset>
      ) : (
        <p className="max-w-[40rem] text-small text-ink-2">{options[0].detail}</p>
      )}

      {todo.length > 0 ? (
        <div className="notice notice-warn w-full" role="note" aria-live="polite">
          <p className="font-semibold text-ink">Before you can {words.what}:</p>
          <ul className="mt-3 flex list-disc flex-col gap-3 pl-5">
            {[...todo, ...(giveUp ? [giveUp] : [])].map((b) => (
              <li key={b.text}>
                {b.text}
                {b.href && (
                  <>
                    {" "}
                    <Link href={b.href} className="font-semibold text-berry underline underline-offset-4">
                      {b.linkText ?? "Open"}
                    </Link>
                  </>
                )}
                {b.settle && (
                  <form action={settleAction} className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                    <button className="btn btn-primary btn-sm">Pay {formatUsd(b.settle.total)} by card</button>
                    <span className="text-label text-ink-2">
                      Includes the card processing fee of {formatUsd(b.settle.total - b.settle.owed - b.settle.tax)}
                      {b.settle.tax > 0 ? `, and ${formatUsd(b.settle.tax)} in taxes on it` : ""}.
                    </span>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : identity === "check" ? (
        <ConfirmItsYou checks={checks} what={words.what} />
      ) : (
        <form onSubmit={action} className="flex w-full flex-col items-start gap-5" noValidate>
          <input type="hidden" name="what" value={choice} />
          {giveUp?.giveUp && (
            <div className="notice notice-warn w-full" role="note">
              <p>{giveUp.text}</p>
              <label className="mt-3 flex cursor-pointer gap-3 text-small text-ink">
                <input
                  type="checkbox"
                  name="giveUp"
                  value="yes"
                  checked={givingUp}
                  onChange={(e) => setGivingUp(e.target.checked)}
                  aria-invalid={!!fe.giveUp}
                  aria-describedby={fe.giveUp ? "giveUp-err" : undefined}
                  className="mt-0.5 size-5 shrink-0 accent-[var(--danger)]"
                />
                I give up the {formatUsd(giveUp.giveUp.cents)} Blurbule has for me, so I can delete now.
              </label>
              {fe.giveUp && (
                <p id="giveUp-err" className="mt-1.5 text-label text-danger" role="alert">
                  {fe.giveUp}
                </p>
              )}
            </div>
          )}
          {identity === "confirmed" && <Confirmed minutes={minutes} />}
          {identity === "password" && (
            <div className="w-full max-w-[360px]">
              <Field label="Your password" name="password" type="password" autoComplete="current-password" error={fe.password} />
            </div>
          )}
          <div>
            <label className="flex cursor-pointer gap-3 text-small text-ink">
              <input
                type="checkbox"
                name="confirm"
                value="yes"
                checked={sure}
                onChange={(e) => setSure(e.target.checked)}
                aria-invalid={!!fe.confirm}
                aria-describedby={fe.confirm ? "confirm-err" : undefined}
                className="mt-0.5 size-5 shrink-0 accent-[var(--danger)]"
              />
              {words.tick}
            </label>
            {fe.confirm && (
              <p id="confirm-err" className="mt-1.5 text-label text-danger" role="alert">
                {fe.confirm}
              </p>
            )}
          </div>
          <Outcome state={state} />
          <button className="btn btn-danger" disabled={pending}>
            {pending ? "Sending a link…" : words.button}
          </button>
        </form>
      )}
    </div>
  );
}

/** For someone who signed up with Apple or Google: emails them the link to choose a password, to log in with their email too. */
export function SetPasswordForm() {
  const [state, action, pending] = useActionForm<AccountState, FormData>(sendPasswordSetupLink, undefined);
  return (
    <form onSubmit={action} className="flex flex-col items-start gap-4">
      <Outcome state={state} />
      {!state?.ok && (
        <button className="btn btn-secondary" disabled={pending}>
          {pending ? "Sending…" : "Email me a link to choose one"}
        </button>
      )}
    </form>
  );
}

/** Disconnects Apple or Google, asking for the password they'll log in with instead. */
export function DisconnectForm({ provider, email }: { provider: "apple" | "google"; email: string }) {
  const [state, action, pending] = useActionForm<AccountState, FormData>(provider === "apple" ? disconnectApple : disconnectGoogle, undefined);
  const fe = state?.fieldErrors ?? {};
  if (state?.ok) return <Outcome state={state} />;
  return (
    <form onSubmit={action} className="flex flex-col items-start gap-5" noValidate>
      <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
      <div className="w-full max-w-[360px]">
        <Field label="Your password" name="current" type="password" autoComplete="current-password" error={fe.current} />
      </div>
      <Outcome state={state} />
      <button className="btn btn-secondary" disabled={pending}>
        {pending ? "Disconnecting…" : provider === "apple" ? "Disconnect Apple" : "Disconnect Google"}
      </button>
    </form>
  );
}
