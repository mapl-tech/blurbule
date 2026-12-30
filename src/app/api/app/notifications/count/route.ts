import { appJson, appPortal, appUser } from "@/lib/app-auth";
import { newNoticeCount } from "@/lib/notices";

// How many of their notifications are new, for the app's bell and its icon on the Home Screen: the same number as
// beside Notifications in the site's portal menu. Reading it marks nothing as seen.

export async function GET(req: Request) {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to see your notifications." }, 401);
  if (!user.learns && !user.teaches) return appJson({ unread: 0 });
  const side = appPortal(user, new URL(req.url).searchParams.get("side"));
  return appJson({ unread: await newNoticeCount(user, side) });
}
