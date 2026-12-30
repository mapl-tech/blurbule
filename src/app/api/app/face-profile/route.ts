import { appJson, appUser } from "@/lib/app-auth";
import { faceSetUpPlan } from "@/lib/app-face-setup";
import { saveFaceProfile } from "@/lib/face-save";

// The iPhone app's face profile steps (lib/app-face-setup.ts): what to show (GET; ?retake=1 for a new photo when the
// profile is already there), and saving them (POST: the same form the site's steps send to api/face-profile, saved by
// the same code, lib/face-save.ts).

export async function GET(req: Request) {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to set up your face profile." }, 401);
  const asked = new URL(req.url).searchParams;
  const plan = await faceSetUpPlan(user, asked.get("retake") === "1", asked.get("side"));
  if (plan.kind === "noSide") return appJson({ error: plan.error }, 403);
  return appJson(plan);
}

export async function POST(req: Request) {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to save your face profile." }, 401);
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return appJson({ error: "That request couldn’t be read. Try again." }, 400);
  }
  const { body, status } = await saveFaceProfile(user, form);
  // The site's answer says to refresh the page; the app fetches the steps again itself and shows the new agreement.
  if (status === 409) return appJson({ error: "Your account has changed since you started. Read the agreement again and tick the box, then save.", changed: true }, 409);
  return appJson(body, status);
}
