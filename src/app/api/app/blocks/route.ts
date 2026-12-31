import { appBody, appJson, appUser } from "@/lib/app-auth";
import { APP_TRY_WORDS } from "@/lib/app-tries";
import { blockedMembers, setBlock } from "@/lib/tries";

/**
 * Blocking in the iPhone app, as on the site (lib/tries.ts): GET lists the members someone has blocked (the site's
 * Account page, "Blocked members"); POST { member, on } blocks one, or unblocks them. The member is never told.
 */
export async function GET() {
  const me = await appUser();
  if (!me) return appJson({ error: "Please log in again." }, 401);
  const members = await blockedMembers(me.id);
  return appJson({ words: APP_TRY_WORDS.blocked, members: members.map((m) => ({ id: m.id, name: m.name })) });
}

export async function POST(req: Request) {
  const me = await appUser();
  if (!me) return appJson({ error: "Please log in again." }, 401);
  const read = await appBody(req, 1024);
  if (!read.ok) return read.response;
  const member = typeof read.body.member === "string" ? read.body.member : "";
  if (!(await setBlock(me, member, read.body.on === true))) return appJson({ error: "That didn’t work. Try again." }, 400);
  return appJson({ ok: true });
}
