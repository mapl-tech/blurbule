import { appJson, appUser } from "@/lib/app-auth";
import { settleBookings } from "@/lib/bookings";
import { APP_EMPTY_LIBRARY_BODY, appLibraryLede } from "@/lib/app-words";
import { EMPTY_LIBRARY, ownedLooks, replays } from "@/lib/library";
import { mediaUrl } from "@/lib/media";
import { videoLength } from "@/lib/video";
import { formatWhen } from "@/components/ui";

// The iPhone app's Library tab, as the site's /library: the tutorials a learner owns (the one opened last first), then
// the replays of their live sessions, in the site's own words. A tutorial opens its look page at the tutorial; a replay
// opens its session.

export async function GET() {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to see your library." }, 401);
  if (!user.learns) return appJson({ error: "Your library is on the learner side. Start learning from your account first." }, 403);
  await settleBookings();
  const [looks, recordings] = await Promise.all([ownedLooks(user.id), replays(user.id)]);
  return appJson({
    title: "Your library",
    intro: appLibraryLede(looks.length, recordings.length),
    tutorials: looks.map((l) => ({
      id: l.id,
      title: l.title,
      // "Amara, 12 min video", as under the site's card.
      detail: `${l.name}${l.video_seconds ? `, ${videoLength(l.video_seconds)} video` : ""}`,
      name: l.name,
      before: mediaUrl(l.before),
      after: mediaUrl(l.after),
    })),
    replays: recordings.map((r) => ({
      id: r.id,
      // "Live session" for one booked without a look, as on the Live sessions list.
      title: r.title ?? "Live session",
      with: `With ${r.name}`,
      when: formatWhen(r.starts_at, user.timezone),
      photo: mediaUrl(r.after),
    })),
    empty: { ...EMPTY_LIBRARY, body: APP_EMPTY_LIBRARY_BODY },
  });
}
