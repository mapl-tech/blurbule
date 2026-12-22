"use client";

import Link from "next/link";
import { useActionForm } from "./useActionForm";
import { confirmChange, confirmNewEmail, type ConfirmState } from "@/app/actions/confirm";

/**
 * The last button on the page a confirmation link opens, and what happened when it was pressed. `newEmail`: the link a
 * new address gets, which moves the account there (app/verify-email/use).
 */
export function ConfirmChangeForm({
  token,
  label,
  danger,
  next,
  newEmail = false,
}: {
  token: string;
  label: string;
  danger: boolean;
  next: { href: string; label: string };
  newEmail?: boolean;
}) {
  const [state, action, pending] = useActionForm<ConfirmState, FormData>((newEmail ? confirmNewEmail : confirmChange).bind(null, token), undefined);
  if (state?.done) {
    return (
      <div className="flex flex-col items-start gap-6">
        <p className="notice notice-success w-full" role="status">
          {state.done}
        </p>
        <Link href={next.href} className="btn btn-primary">
          {next.label}
        </Link>
      </div>
    );
  }
  if (state?.expired) {
    return (
      <div className="flex flex-col items-start gap-6">
        <p className="notice notice-error w-full" role="alert">
          This link has expired or was already used, so nothing has changed.
        </p>
        <Link href={next.href} className="btn btn-primary">
          {next.label}
        </Link>
      </div>
    );
  }
  return (
    <form onSubmit={action} className="flex flex-col items-start gap-5">
      {state?.error && (
        <p className="notice notice-error w-full" role="alert">
          {state.error}
        </p>
      )}
      <button className={`btn btn-lg w-full sm:w-auto ${danger ? "btn-danger" : "btn-primary"}`} disabled={pending}>
        {pending ? "Just a moment…" : label}
      </button>
    </form>
  );
}
