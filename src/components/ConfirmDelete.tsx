import type { ReactNode } from "react";

/**
 * Deleting takes two taps and works without JavaScript: the first opens the question in place, the second deletes.
 * The first button turns into the way back, so changing your mind is one tap too. In a row that wraps, it opens onto a
 * line of its own. `subject`: what it deletes, for screen readers when a list has one of these per row ("Remove" read
 * as "Remove Visa ending 4242", and the deleting button as "Remove card Visa ending 4242": questions open on two rows
 * mustn't give two buttons with the same name). `button`: the deleting button, when it shows its own progress (it
 * names the subject itself).
 */
export function ConfirmDelete({
  action,
  label,
  keep,
  question,
  confirm,
  className = "",
  subject,
  button,
}: {
  action: (formData: FormData) => void | Promise<void>;
  label: string;
  keep: string;
  question: string;
  confirm: string;
  className?: string;
  subject?: string;
  button?: ReactNode;
}) {
  return (
    <details className={`group open:basis-full ${className}`}>
      <summary className="btn btn-ghost btn-sm list-none text-danger group-open:text-rose-700 [&::-webkit-details-marker]:hidden">
        <span className="group-open:hidden">
          {label}
          {subject && <span className="sr-only"> {subject}</span>}
        </span>
        <span className="hidden group-open:inline">{keep}</span>
      </summary>
      <div className="mt-2 ml-3.5 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-[16px] bg-danger-soft px-4 py-3 text-left">
        <p className="text-small text-ink">{question}</p>
        <form action={action}>
          {button ?? (
            <button className="btn btn-danger btn-sm">
              {confirm}
              {subject && <span className="sr-only"> {subject}</span>}
            </button>
          )}
        </form>
      </div>
    </details>
  );
}
