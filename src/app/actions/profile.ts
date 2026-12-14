"use server";

import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { profileSide, requireUser } from "@/lib/auth";
import { run, nowIso } from "@/lib/db";
import { getFaceProfile } from "@/lib/queries";
import { askToConfirm } from "@/lib/confirmations";
import { noteAttempt, recentAttempts } from "@/lib/limits";
import { siteOrigin } from "@/lib/site";
import { FEATURES, FEATURE_KEYS, UNDERTONE_ANSWERS, isShades, parseShades, shadeColumns } from "@/lib/face";
import { isSkinType } from "@/lib/skin-types";

export type ProfileState = { error?: string; ok?: string } | undefined;

export async function updateFaceDetails(_prev: ProfileState, formData: FormData): Promise<ProfileState> {
  const user = await requireUser();
  const side = profileSide(user);
  if (!await getFaceProfile(user.id, side)) return { error: "Add your photo first." };
  const shades = parseShades(formData.getAll("depth"));
  const undertone = String(formData.get("undertone"));
  if (!shades || !(UNDERTONE_ANSWERS as readonly string[]).includes(undertone)) return { error: "Choose a skin tone and undertone (or Not sure)." };
  const skinType = String(formData.get("skinType") ?? "unsure");
  if (skinType !== "unsure" && !isSkinType(skinType)) return { error: "Choose your skin type, or “Not sure yet”." };
  const features: Record<string, string> = {};
  for (const k of FEATURE_KEYS) {
    const v = String(formData.get(k) ?? "");
    if (!(FEATURES[k].options as readonly string[]).includes(v)) return { error: `Choose an option for ${FEATURES[k].label.toLowerCase()}.` };
    features[k] = v;
  }
  await run(
    "UPDATE face_profiles SET skin_depth = ?, skin_depth_2 = ?, undertone = ?, skin_type = ?, features = ?, updated_at = ? WHERE user_id = ? AND side = ?",
    ...shadeColumns(shades), undertone, isSkinType(skinType) ? skinType : null, JSON.stringify(features), nowIso(), user.id, side,
  );
  refresh();
  return { ok: "Saved. Your matches have been updated." };
}

export type SaveShadesResult = { ok: true } | { error: string };

/** From the skin tone finder: saves the shades someone confirmed to their profile, so they needn't find them again. */
export async function saveShades(shades: number[]): Promise<SaveShadesResult> {
  const user = await requireUser();
  if (!isShades(shades)) return { error: "Choose one shade, or two side by side." };
  const side = profileSide(user);
  if (!await getFaceProfile(user.id, side)) return { error: "Finish your profile first, then your shades can be saved to it." };
  await run("UPDATE face_profiles SET skin_depth = ?, skin_depth_2 = ?, updated_at = ? WHERE user_id = ? AND side = ?", ...shadeColumns(shades), nowIso(), user.id, side);
  refresh();
  return { ok: true };
}

/**
 * Asks to remove the face photos, measurements, features and skin tone shown on /profile (the learner's, unless they
 * only teach); purchases and bookings are kept, and so is the other side's face for someone who learns and teaches.
 * Needs the "can't be undone" box ticked, checked here as well as in the browser, then the link we email them
 * (lib/confirmations.ts; app/actions/confirm.ts deletes it). The page says where the link went.
 */
export async function deleteFaceData(formData: FormData) {
  const user = await requireUser();
  if (formData.get("confirm") !== "yes") redirect("/profile");
  const side = profileSide(user);
  if (!(await getFaceProfile(user.id, side))) redirect("/profile");
  const key = `confirm-send:face:${user.id}`;
  if ((await recentAttempts(key, 60)) >= 3) redirect("/profile?link=limit#delete");
  await noteAttempt(key);
  const sent = await askToConfirm(user, { kind: "face", side }, await siteOrigin());
  redirect(sent ? "/profile?link=sent#delete" : "/profile?link=failed#delete");
}
