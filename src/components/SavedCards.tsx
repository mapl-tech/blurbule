"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { removeSavedCard, saveCardTestMode, startSavedCardSetup, type CardFormState } from "@/app/actions/cards";
import { CardSafety, StripeEmbedded } from "./CheckoutMethods";
import { ConfirmDelete } from "./ConfirmDelete";
import { useActionForm } from "./useActionForm";
import { PayCard, Plus } from "./icons";

// The parts of a learner's Saved cards (app/payments/page.tsx, lib/learner-cards.ts) that answer a tap: removing a
// card, and adding one, with Stripe's form (or, in test mode, the test card fields).

/**
 * What just happened to a card: saved, removed, or one that couldn't be. The Remove or Save button that was used goes
 * with the page's change, which leaves the focus nowhere, so the note takes it as it arrives: a keyboard or
 * screen-reader user hears it and carries on from the Saved cards, not from the top of the page. It never takes the
 * focus from anything else (the page re-drawn while they're typing elsewhere).
 */
export function CardNote({ text, ok }: { text: string; ok: boolean }) {
  const note = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const now = document.activeElement;
    if (!now || now === document.body || now.id === REMOVING_NOTE) note.current?.focus({ preventScroll: true });
  });
  return (
    <p ref={note} tabIndex={-1} className={`card-note notice focus-result mt-5 ${ok ? "notice-success" : "notice-error"}`} role={ok ? "status" : "alert"}>
      {text}
    </p>
  );
}

const REMOVING_NOTE = "card-removing";

/**
 * While a card is being removed, its row is hidden at once and this note shows in the place of the result's
 * (app/globals.css, .saved-cards): the page changes as the button is pressed, and when the answer comes (however long
 * the server takes) only the note's words change, so nothing moves under the person's finger. Hidden otherwise.
 */
export function RemovingNote() {
  return (
    <p id={REMOVING_NOTE} tabIndex={-1} className="removing-note notice notice-info focus-result mt-5" role="status">
      Removing the card…
    </p>
  );
}

/**
 * The card icon in its round tile, beside each saved card (here and at checkout), so a list reads as cards at a glance.
 * `phoneHidden`: left out below 640px, where the card's name needs the room more.
 */
export function CardTile({ phoneHidden = false }: { phoneHidden?: boolean }) {
  return (
    <span className={`${phoneHidden ? "hidden sm:grid" : "grid"} size-10 shrink-0 place-items-center rounded-[12px] bg-paper-2 text-ink-2`}>
      <PayCard className="size-5" />
    </span>
  );
}

/**
 * The second tap's button. While its card is being removed it marks its row (data-removing), which hides it. `name`:
 * the card, for screen readers ("Remove card Visa ending 4242"), as on the first tap.
 */
function RemoveButton({ name }: { name: string }) {
  const { pending } = useFormStatus();
  // The row goes, button and all, so the focus goes to the note saying the card is being removed (then to the result).
  useEffect(() => {
    if (pending) document.getElementById(REMOVING_NOTE)?.focus({ preventScroll: true });
  }, [pending]);
  return (
    <button className="btn btn-danger btn-sm" disabled={pending} data-removing={pending ? "" : undefined}>
      {pending ? (
        "Removing…"
      ) : (
        <>
          Remove card<span className="sr-only"> {name}</span>
        </>
      )}
    </button>
  );
}

/**
 * Removes one saved card (nothing else changes: payments made with it, and their refunds, stay as they are). Two taps,
 * as deleting a look is (ConfirmDelete): a removed card can't be brought back, only added again (WCAG 3.3.4).
 */
export function RemoveCard({ cardId, name }: { cardId: string; name: string }) {
  return (
    <ConfirmDelete
      action={removeSavedCard.bind(null, cardId)}
      label="Remove"
      subject={name}
      keep="Keep this card"
      question="It won’t be offered at checkout any more. Payments you made with it, and any refunds, stay as they are."
      confirm="Remove card"
      button={<RemoveButton name={name} />}
    />
  );
}

/**
 * Adding a card: a button that opens Stripe's form (a setup checkout, which takes no money), or the test card fields
 * in test mode. `full`: they've saved the most cards they can, so it says to remove one first.
 */
export function AddCard({ stripeKey, full, first }: { stripeKey: string | null; full: boolean; first: boolean }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const fetchSecret = useCallback(async () => {
    const secret = await startSavedCardSetup();
    if (!secret) throw new Error("The card form didn’t load. Refresh the page to try again.");
    return secret;
  }, []);
  // Opened: focus moves into the form (its first field, or the panel while Stripe's form loads). Closed again with
  // Cancel: back to the button that opened it.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      const field = panel.current?.querySelector<HTMLElement>("input");
      (field ?? panel.current)?.focus();
    } else if (wasOpen.current) {
      wasOpen.current = false;
      opener.current?.focus();
    }
  }, [open]);
  const close = () => {
    setOpen(false);
    setError(null);
  };

  if (full) {
    return <p className="field-hint">You’ve saved the most cards you can. Remove one to add another.</p>;
  }
  if (!open) {
    return (
      <button ref={opener} type="button" className="btn btn-secondary btn-sm self-start" onClick={() => setOpen(true)}>
        <Plus className="size-4" />
        {first ? "Add a card" : "Add another card"}
      </button>
    );
  }
  return (
    <div ref={panel} tabIndex={-1} className="flex flex-col gap-4 rounded-[16px] border border-line bg-paper-2 p-4 outline-none sm:p-5" role="group" aria-label="Add a card">
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
      {stripeKey ? (
        <>
          <StripeEmbedded stripeKey={stripeKey} fetchSecret={fetchSecret} onError={setError} />
          <button type="button" className="btn btn-ghost btn-sm self-start" onClick={close}>
            Cancel
          </button>
        </>
      ) : (
        <TestCardFields onCancel={close} />
      )}
      <CardSafety />
    </div>
  );
}

/** Test mode's stand-in for Stripe's form: Stripe's test numbers save as cards. */
function TestCardFields({ onCancel }: { onCancel: () => void }) {
  const [state, action, pending] = useActionForm<CardFormState, FormData>(saveCardTestMode, undefined);
  // A mistake marks its field (read out with the message) and takes the person to it.
  const bad = state?.field;
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.field) form.current?.querySelector<HTMLInputElement>(`[name="${state.field}"]`)?.focus();
  }, [state]);
  const marked = (field: string) => (bad === field ? { "aria-invalid": true, "aria-describedby": "add-card-error" } : {});
  return (
    <form ref={form} onSubmit={action} className="flex flex-col gap-4" noValidate>
      <p className="field-hint">Test mode: 4242 4242 4242 4242 saves a card that works; 4000 0000 0000 0341 saves one that’s declined when charged.</p>
      <div className="max-w-[360px]">
        <label htmlFor="add-card-number" className="field-label">
          Card number
        </label>
        <input id="add-card-number" name="number" className="input tabular-nums" inputMode="numeric" autoComplete="off" {...marked("number")} />
      </div>
      <div className="grid max-w-[360px] grid-cols-2 items-end gap-3">
        <div>
          <label htmlFor="add-card-exp" className="field-label">
            Expiry (MM/YY)
          </label>
          <input id="add-card-exp" name="exp" className="input tabular-nums" autoComplete="off" {...marked("exp")} />
        </div>
        <div>
          <label htmlFor="add-card-cvc" className="field-label">
            CVC
          </label>
          <input id="add-card-cvc" name="cvc" className="input tabular-nums" inputMode="numeric" autoComplete="off" {...marked("cvc")} />
        </div>
      </div>
      {state?.error && (
        <p id="add-card-error" className="notice notice-error" role="alert">
          {state.error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn btn-primary btn-sm" disabled={pending}>
          {pending ? "Saving…" : "Save card"}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
