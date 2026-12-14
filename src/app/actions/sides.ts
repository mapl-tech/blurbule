"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { nowIso, run, tx } from "@/lib/db";
import { SIDE_COOKIE, type Side } from "@/lib/sides";

/** The portal they're joining opens from now on, as if they'd used it last. */
async function remember(side: Side) {
  (await cookies()).set(SIDE_COOKIE, side, { path: "/", maxAge: 31_536_000, sameSite: "lax" });
}

/**
 * Someone who learns starts teaching with the same account: an artist profile of their own, then the artist's first
 * step, a fresh face profile photo (private, like their learner one, which stays unchanged). Staff accounts stay staff.
 */
export async function startTeaching() {
  const user = await requireUser(undefined, "/teach");
  if (user.role === "admin") redirect("/admin");
  if (!user.teaches) {
    await tx(async () => {
      await run("UPDATE users SET artist_since = ? WHERE id = ? AND artist_since IS NULL", nowIso(), user.id);
      await run("INSERT OR IGNORE INTO expert_profiles (user_id) VALUES (?)", user.id);
      // Back after deleting their artist profile (lib/profile-delete.ts): shown again unless our team had hidden them, and
      // the tutorials learners kept are theirs again, as drafts.
      await run(
        `UPDATE expert_profiles SET left_at = NULL,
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

/** An artist starts learning with the same account: their own learner photos next, private to them. */
export async function startLearning() {
  const user = await requireUser(undefined, "/learn");
  if (!user.learns) await run("UPDATE users SET learner_since = ? WHERE id = ? AND learner_since IS NULL", nowIso(), user.id);
  await remember("learner");
  redirect("/start");
}
