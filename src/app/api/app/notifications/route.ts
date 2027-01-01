import { after } from "next/server";
import { appJson, appPortal, appUser } from "@/lib/app-auth";
import { appNoNoticesText } from "@/lib/app-words";
import { listNotices, markNoticesRead } from "@/lib/notices";
import { payoutWaitingNote } from "@/lib/payout-waiting";

// The iPhone app's Notifications: the same list as the site's /notifications (lib/notices.ts), with its words already
// written and each one's link as a path on the site, which the app opens as its own screen where it has one. As on the
// site, what's shown is marked as seen once it's been sent. ?side= is the portal the app is in (someone on both sides
// sees both sides' notices together either way). `waiting`: the one note at the top while an artist's money waits on
// their payout details (lib/payout-waiting.ts), the same words as the site's; null when nothing waits.

export async function GET(req: Request) {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to see your notifications." }, 401);
  const side = appPortal(user, new URL(req.url).searchParams.get("side"));
  const [notices, waiting] = await Promise.all([listNotices(user, side), user.teaches ? payoutWaitingNote(user.id) : null]);
  if (notices.some((n) => n.isNew)) after(async () => await markNoticesRead(user, side));
  return appJson({ side, notices, waiting, empty: appNoNoticesText(user, side) });
}
