import "server-only";
import { redirect } from "next/navigation";
import { requireUser } from "./auth";
import { getFaceProfile } from "./queries";

/**
 * An Artist portal page: only once the artist has made their face profile (the user, 2026-12-12, after signing up as an
 * artist: "i shouldnt be able to bypass and get to this page without uploading my photo"). Until then every artist page
 * sends them to the photo step (/studio/onboarding, which shows no side menu). Our team opens them as they are.
 */
export async function requireArtist(next: string) {
  const user = await requireUser(["expert"], next);
  if (user.role !== "admin" && !await getFaceProfile(user.id, "artist")) redirect("/studio/onboarding");
  return user;
}
