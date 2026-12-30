import { appJson, appSessionKey, appUser } from "@/lib/app-auth";
import { getBooking, settleBookings } from "@/lib/bookings";
import { appSessionPage } from "@/lib/app-session";

// A live session's page in the iPhone app (lib/app-session.ts), for its learner or its artist, as the site's
// /sessions/[id] shows it to them.

export async function GET(_req: Request, ctx: RouteContext<"/api/app/sessions/[id]">) {
  const { id } = await ctx.params;
  const [user, key] = await Promise.all([appUser(), appSessionKey()]);
  if (!user || !key) return appJson({ error: "Log in again to see this session." }, 401);
  await settleBookings();
  const b = await getBooking(id);
  if (!b || (b.user_id !== user.id && b.expert_id !== user.id)) return appJson({ error: "We couldn’t find that session." }, 404);
  return appJson(await appSessionPage(user, b, key));
}
