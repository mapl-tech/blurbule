import { appBody, appJson, appSessionKey, appUser } from "@/lib/app-auth";
import { makeWebLink, sitePath } from "@/lib/app-web";

// A page of the site, opened from the iPhone app already logged in (lib/app-web.ts): the app sends the page's path
// ("/studio/payouts?tab=card") and its portal, and is given the address to open, with a one-time code in it. The
// address is relative: the app opens it on the site it signed in at.

export async function POST(req: Request) {
  const key = await appSessionKey();
  const user = key ? await appUser() : null;
  if (!key || !user) return appJson({ error: "Log in again to open this page." }, 401);
  const read = await appBody(req, 4096);
  if (!read.ok) return read.response;
  const path = sitePath(read.body.path);
  if (!path) return appJson({ error: "That page isn’t on Blurbule." }, 400);
  const side = typeof read.body.side === "string" ? read.body.side : null;
  const code = await makeWebLink(user, key, path, side);
  if (!code) return appJson({ error: "Log in again to open this page." }, 401);
  return appJson({ url: `/app-open?code=${code}` });
}
