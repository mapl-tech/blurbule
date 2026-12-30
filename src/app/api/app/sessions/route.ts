import { appJson, appPortal, appUser } from "@/lib/app-auth";
import { APP_NO_ARTIST_SESSIONS } from "@/lib/app-artist-words";
import { APP_NO_LIVE_MATCHES_BODY, APP_NO_PROFILE_SESSIONS_BODY, APP_SESSIONS_LEDE } from "@/lib/app-words";
import { bookingLabel, settleBookings } from "@/lib/bookings";
import { lengthWords } from "@/lib/booking-rules";
import { LIVE_LOOKS, NO_LIVE_LENGTH, liveLooksOf } from "@/lib/live-looks";
import { lookTags } from "@/lib/look-status";
import { mediaUrl } from "@/lib/media";
import { formatUsd } from "@/lib/money";
import { firstName } from "@/lib/names";
import {
  NOTHING_BOOKED, NO_ARTIST_SESSIONS, NO_LIVE_MATCHES, NO_PROFILE_SESSIONS, liveMatches, sessionRows, strongChip, type SessionRow,
} from "@/lib/sessions-list";
import { formatLearnerPrice, formatWhen } from "@/components/ui";

// The iPhone app's Sessions tab, as the site's /sessions: what's coming up and what's past or cancelled, each as the
// site's row. ?side= is the portal the app is in: the learner side, with nothing booked, shows their closest matches who
// teach live, or the way to them; the artist side shows the looks they teach live (components/LiveLooks.tsx), and with
// nothing booked the way to set live sessions up. ?store= is the App Store country, for what a look's tag may say about
// paying our fees (studio-overview.FeesShown).

export async function GET(req: Request) {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to see your live sessions." }, 401);
  const asked = new URL(req.url).searchParams;
  const side = appPortal(user, asked.get("side"));
  if (side === "learner" && !user.learns) return appJson({ error: "Booked sessions are on the learner side. Start learning from your account first." }, 403);
  await settleBookings();
  const { rows, upcoming, past } = await sessionRows(user.id, side);
  const row = (b: SessionRow) => ({
    id: b.id,
    // As booked, like the session's own page; "Live session" for one booked without a look.
    title: b.look_title ?? "Live session",
    with: `With ${b.other_name}`,
    when: formatWhen(b.starts_at, user.timezone),
    status: bookingLabel(b, side),
    strong: strongChip(b),
    photo: mediaUrl(b.look_after),
    // The play mark on the photo: there's a recording to watch.
    recorded: !!b.recording_file,
  });

  if (side === "artist") {
    const paying = asked.get("store") === "USA";
    const tz = user.timezone || "UTC";
    const looks = await liveLooksOf(user.id);
    const you = firstName(user.name);
    return appJson({
      side,
      title: "Your live sessions",
      intro: null,
      upcoming: upcoming.map(row),
      past: past.map(row),
      nothingBooked: NOTHING_BOOKED,
      book: null,
      empty: rows.length === 0 ? { title: NO_ARTIST_SESSIONS.title, body: APP_NO_ARTIST_SESSIONS.body, button: APP_NO_ARTIST_SESSIONS.button, to: NO_ARTIST_SESSIONS.href } : null,
      live: {
        title: LIVE_LOOKS.title,
        intro: looks.length ? LIVE_LOOKS.intro : null,
        none: looks.length ? null : LIVE_LOOKS.none,
        looks: looks.map((l) => ({
          id: l.id,
          title: l.title,
          // The finished look: its before photo is the artist's bare face, the same on every card.
          photo: mediaUrl(l.photo_front),
          photoLabel: `${you} wearing the finished look`,
          tags: lookTags({ ...l, removed_at: null }, tz, paying),
          line: l.live_minutes && l.live_price_cents ? `${lengthWords(l.live_minutes)}, ${formatUsd(l.live_price_cents)}` : NO_LIVE_LENGTH,
        })),
        // Said on a card with no finished photo yet (components/ui.tsx AfterPhoto).
        noPhoto: "No photo of the finished look yet",
        button: { label: LIVE_LOOKS.button, href: "/studio/looks" },
      },
    });
  }

  let book = null;
  let empty = null;
  if (rows.length === 0) {
    const { hasProfile, live } = await liveMatches(user.id);
    if (live.length > 0) {
      book = {
        title: "Book your first session",
        intro: "Your closest matches who teach live.",
        artists: live.map((m) => ({
          id: m.id,
          name: m.name,
          score: m.score,
          from: formatLearnerPrice(m.live_from_cents!),
          // The artist in their top finished look: their face profile photo is private.
          photo: mediaUrl(m.cover_after),
          button: "See their live looks",
        })),
      };
    } else {
      empty = hasProfile
        ? { ...NO_LIVE_MATCHES, body: APP_NO_LIVE_MATCHES_BODY, to: "matches" }
        : { ...NO_PROFILE_SESSIONS, body: APP_NO_PROFILE_SESSIONS_BODY, to: "start" };
    }
  }
  return appJson({
    side,
    title: "Your live sessions",
    intro: APP_SESSIONS_LEDE,
    upcoming: upcoming.map(row),
    past: past.map(row),
    // Shown under "Coming up" when nothing is (and there are past ones).
    nothingBooked: NOTHING_BOOKED,
    book,
    empty,
    live: null,
  });
}
