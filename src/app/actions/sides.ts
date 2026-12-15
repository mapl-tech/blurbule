"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { hasSide, requireUser } from "@/lib/auth";
import { nowIso, run, tx } from "@/lib/db";
import { shareFace } from "@/lib/queries";
import { sitePathOrNull } from "@/lib/paths";
import { SIDE_COOKIE, type Side } from "@/lib/sides";

/** The portal they're joining opens from now on, as if they'd used it last. */
async function remember(side: Side) {
  (await cookies()).set(SIDE_COOKIE, side, { path: "/", maxAge: 31_536_000, sameSite: "lax" });
}

/**
 * Someone who learns starts teaching with the same account: an artist profile of their own, then the artist's first
 * step, their face photo (/studio/onboarding): the one they took as a learner, once they agree to how it's used for
 * teaching, else a new one for both profiles. Staff accounts stay staff.
 */
export async function startTeaching() {
  const user = await requireUser(undefined, "/teach");
  if (user.role === "admin") redirect("/admin");
  if (!user.teaches) {
    await tx(async () => {
      await run("UPDATE users SET artist_since = ? WHERE id = ? AND artist_since IS NULL", nowIso(), user.id);
      await run("INSERT OR IGNORE INTO expert_profiles (user_id) VALUES (?)", user.id);
      // Back after deleting their artist profile (lib/profile-delete.ts): shown again unless our team had hidden them, and
      // the tutorials learners kept are theirs again, as drafts. A card kept since is theirs again too, not removed.
      await run(
        `UPDATE expert_profiles SET left_at = NULL, card_keep_until = NULL,
                hidden_at = CASE WHEN hidden_booking_id IS NULL AND hidden_note IS NULL THEN NULL ELSE hidden_at END
          WHERE user_id = ? AND left_at IS NOT NULL`,
        user.id,
      );
      await run("UPDATE looks SET left_at = NULL WHERE expert_id = ? AND left_at IS NOT NULL", user.id);
    });
  }
  await remember("artist");
  redirect("/studio/onboarding");
}

/**
 * An artist starts learning with the same account. Their face photo comes next (/start): the one they took as an artist,
 * once they agree to how it's used for learning, else a new one for both profiles. Sent from a page that needs a face
 * photo first (components/FaceGate.tsx), `next` (bound on /learn, so checked again here) takes them back to it after.
 */
export async function startLearning(next?: unknown) {
  const back = sitePathOrNull(next);
  const user = await requireUser(undefined, back ? `/learn?next=${encodeURIComponent(back)}` : "/learn");
  if (!user.learns) await run("UPDATE users SET learner_since = ? WHERE id = ? AND learner_since IS NULL", nowIso(), user.id);
  await remember("learner");
  redirect(back ? `/start?next=${encodeURIComponent(back)}` : "/start");
}

/**
 * Someone adding their second profile uses the face photo they already have for it (the user, 2026-12-14: "only one
 * picture will be taken whether they have 1 or 2 profiles"), once they've ticked the box agreeing to how it's used there
 * (lib/legal.ts faceShareText). Then on to that profile's next step.
 */
export async function shareFacePhoto(to: Side, formData: FormData) {
  const page = to === "artist" ? "/studio/onboarding" : "/start";
  const user = await requireUser(undefined, page);
  if (!hasSide(user, to)) redirect(to === "artist" ? "/teach" : "/learn");
  if (formData.get("consent") !== "yes") redirect(page);
  await shareFace(user.id, to);
  // Learning to open a page that needs a face photo first (components/FaceGate.tsx): back to it.
  const back = to === "learner" ? sitePathOrNull(formData.get("next")) : null;
  redirect(to === "artist" ? "/studio/profile?welcome=1" : (back ?? "/matches"));
}
