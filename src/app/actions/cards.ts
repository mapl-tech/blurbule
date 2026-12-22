"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { siteOrigin } from "@/lib/site";
import { learnerCardSetupSecret, removeLearnerCard, saveLearnerTestCard } from "@/lib/learner-cards";
import type { TestCardField } from "@/lib/artist-card";

// A learner's saved cards, on their Payments page (lib/learner-cards.ts): adding one, and removing one.

/** `field`: the test card field the mistake is in, marked in the form (and focused). */
export type CardFormState = { error?: string; field?: TestCardField } | undefined;

/** Stripe's form to save a card: the secret it opens with, or null in test mode (the test form is used) or on failure. */
export async function startSavedCardSetup(): Promise<string | null> {
  const user = await requireUser(["learner"], "/payments");
  try {
    return await learnerCardSetupSecret(user.id, await siteOrigin());
  } catch (err) {
    console.error(`[learner cards] Couldn't open Stripe's card form for learner ${user.id}.`, err);
    return null;
  }
}

/** Test mode: a learner saves one of Stripe's test cards. */
export async function saveCardTestMode(_prev: CardFormState, formData: FormData): Promise<CardFormState> {
  const user = await requireUser(["learner"], "/payments");
  const saved = await saveLearnerTestCard(user.id, {
    number: String(formData.get("number") ?? ""),
    exp: String(formData.get("exp") ?? ""),
    cvc: String(formData.get("cvc") ?? ""),
  });
  if ("error" in saved) return { error: saved.error, field: saved.field };
  redirect("/payments?card=saved#cards");
}

/** Takes one of their saved cards off their account. */
export async function removeSavedCard(cardId: string) {
  const user = await requireUser(["learner"], "/payments");
  let removed = false;
  try {
    removed = typeof cardId === "string" && (await removeLearnerCard(user.id, cardId));
  } catch (err) {
    console.error(`[learner cards] Removing learner ${user.id}'s card failed.`, err);
    redirect("/payments?card=not-removed#cards");
  }
  redirect(`/payments?card=${removed ? "removed" : "gone"}#cards`);
}
