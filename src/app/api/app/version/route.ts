import { appJson } from "@/lib/app-auth";
import { appUpdate } from "@/lib/app-version";

// GET /api/app/version?version=1.0&build=1&os=ios: asked by the app each time it opens and each time it comes back from
// the background. The answer says whether this copy is too old for the site and, if so, where to update it
// (lib/app-version.ts). No sign-in, since the app also asks on the login screen. The build and the system are sent so
// that later answers can use them; only the version decides today.

export async function GET(req: Request) {
  const version = new URL(req.url).searchParams.get("version");
  return appJson(await appUpdate(version));
}
