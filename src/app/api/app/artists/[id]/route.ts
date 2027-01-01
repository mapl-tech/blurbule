import { appJson, appUser } from "@/lib/app-auth";
import { waitThey, waitYou } from "@/lib/artist-wait";
import { appFees } from "@/lib/app-studio";
import { showsCard } from "@/lib/studio-overview";
import { canSeeArtistPage } from "@/lib/face-gate";
import { all, one } from "@/lib/db";
import { artistWait, favoriteLooks, getExpertCard, getFaceProfile, toMatchProfile, VERIFIED_FIRST, type Look } from "@/lib/queries";
import { BADGE_SQL } from "@/lib/badge";
import { stepsShownSql } from "@/lib/snapshots";
import { compareFeatures, matchScore } from "@/lib/face";
import { formatUsd, splitFees } from "@/lib/money";
import { appPrice } from "@/lib/app-store";
import { tutorialProductId } from "@/lib/app-tutorials";
import { cap } from "@/lib/text";
import { videoLength } from "@/lib/video";
import { featureTip } from "@/lib/feature-tips";
import { lookCoverage, isFullLook } from "@/lib/look-kinds";
import { APP_LIVE_GIVES } from "@/lib/app-words";
import { formatLearnerPrice } from "@/components/ui";
import { lengthWords } from "@/lib/booking-rules";
import { mediaUrl } from "@/lib/media";
import { sampleLearner } from "@/lib/sample-learner";

// An artist's page in the iPhone app: what the site's /experts/[id] shows (app/experts/[id]/page.tsx), in the same
// order and words: the head (facts, bio, the match), the video tutorials, the looks taught live, and the comparison
// feature by feature. A learner without a face photo gets what the site's gate says instead.

const listOf = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : (items[0] ?? ""));
const yearsDoingMakeup = (n: number) => (n < 1 ? "Under a year doing makeup" : `${n} year${n === 1 ? "" : "s"} doing makeup`);

export async function GET(req: Request, ctx: RouteContext<"/api/app/artists/[id]">) {
  const { id } = await ctx.params;
  const viewer = await appUser();
  if (!viewer) return appJson({ error: "Log in again to see this artist." }, 401);
  const self = viewer.id === id;
  const expert = await getExpertCard(id, { includeHidden: self || viewer.role === "admin" });
  if (!expert) return appJson({ error: "We couldn’t find that artist. They may have stopped teaching." }, 404);
  if (!(await canSeeArtistPage(viewer, id)))
    return appJson({ error: `Add your face photo to see ${expert.name}’s looks and how well you match.`, setUp: true, name: expert.name }, 409);
  const face = (await getFaceProfile(id, "artist"))!;
  const first = expert.name;
  // Hidden from learners until their tax information and a card that works are in (lib/artist-wait.ts).
  const wait = expert.hidden_at ? null : await artistWait(id);
  const unlisted = !!wait;

  const learnerFace = viewer.learns && !self ? await getFaceProfile(viewer.id, "learner") : undefined;
  const sample = self ? sampleLearner(toMatchProfile(face)) : null;
  const learner = learnerFace ? toMatchProfile(learnerFace) : (sample?.profile ?? null);
  const match = learner ? matchScore(learner, toMatchProfile(face)) : null;
  const rows = compareFeatures(learner, toMatchProfile(face));
  const known = rows.filter((r) => r.likeness !== null);
  const sameCount = known.filter((r) => r.likeness === "same").length;
  const tips = learner ? rows.flatMap((row) => (featureTip(row) ? [{ label: row.label, tip: featureTip(row)! }] : [])) : [];

  const published = await all<Look & { owned: number; chapters: number; badge: number }>(
    `SELECT l.*, EXISTS(SELECT 1 FROM purchases p WHERE p.look_id = l.id AND p.user_id = ?) AS owned, ${BADGE_SQL} AS badge,
            ${stepsShownSql("b.video_file")} AS chapters
       FROM looks l
       LEFT JOIN LATERAL (SELECT s.video_file FROM purchases pu JOIN payments pay ON pay.id = pu.payment_id
                            JOIN look_snapshots s ON s.id = pay.snapshot_id
                           WHERE pu.user_id = ? AND pu.look_id = l.id LIMIT 1) b ON TRUE
      WHERE l.expert_id = ? AND l.status = 'published' ORDER BY ${VERIFIED_FIRST}`,
    viewer.id, viewer.id, id,
  );
  const looks = published.filter((l) => l.sell_tutorial && l.video_file);
  const liveLooks = expert.live_enabled
    ? published.filter((l) => l.sell_live && l.live_minutes && l.live_price_cents).sort((a, b) => a.live_price_cents! - b.live_price_cents!)
    : [];
  const live = liveLooks.length ? { fromCents: splitFees(liveLooks[0].live_price_cents!).shownCents } : null;
  const canBook = !!live && !expert.hidden_at && viewer.learns && !self;
  const canUnlock = !expert.hidden_at && viewer.learns && !self;
  const saved = !!learnerFace && !!(await one("SELECT 1 FROM artist_picks WHERE user_id = ? AND expert_id = ? AND choice = 'saved'", viewer.id, id));
  const favs = viewer.learns && !self ? await favoriteLooks(viewer.id) : null;

  const notices: string[] = [];
  // The card only where the card on file may be shown (studio-overview.showsCard).
  if (wait)
    notices.push(
      self
        ? !wait.card || showsCard(appFees(req))
          ? `Learners can’t see this page or buy your tutorials until you ${waitYou(wait)}.`
          : "Learners can’t see this page or buy your tutorials yet."
        : `Hidden from learners until this artist ${waitThey(wait)}.`,
    );
  if (expert.hidden_at)
    notices.push(
      expert.hidden_note?.startsWith("Account suspended:")
        ? self
          ? "Learners can’t see this page right now, because your account is suspended. We’ve emailed you about it."
          : "Hidden from learners while their account is suspended."
        : expert.hidden_note
          ? self
            ? "Learners can’t see this page right now, while our team looks into a report. We’ve emailed you about it."
            : "Hidden from learners after a report."
          : self
            ? "Learners can’t see this page right now, because you didn’t join a session. Our team will be in touch."
            : "Hidden from learners after a missed session.",
    );

  const counts = known.length > 0 ? `${sameCount} of ${known.length} features the same` : null;
  const lookCard = (l: (typeof published)[number]) => ({
    id: l.id,
    title: l.title,
    kind: lookCoverage(l.kind),
    full: isFullLook(l.kind),
    before: mediaUrl(l.photo_before),
    after: mediaUrl(l.photo_front),
    favorite: favs ? favs.has(l.id) : null,
  });

  return appJson({
    id,
    name: expert.name,
    self,
    facts: expert.specialties.length > 0 ? [yearsDoingMakeup(expert.years_experience), `Known for ${listOf(expert.specialties)}`] : [],
    plain: expert.specialties.length > 0 ? null : "Makeup artist",
    missing: [looks.length === 0 && "No video tutorials yet", !live && "Not taking live sessions"].filter(Boolean),
    notices,
    bio: expert.bio || null,
    // The card beside the name: the match (a learner), how learners see it (the artist themselves), or an invitation.
    match:
      sample && match
        ? { kind: "preview", score: match.score, title: `Blurbule match with ${sample.name}’s features`, counts, note: "Each learner sees their own match with you here.", saved: null,
            sampleNote: `Preview: your page as learners see it. ${sample.name} is a made-up learner, standing in for a real one so you can see the match, the comparison and the tips. Nothing in this preview is saved.` }
        : match
          ? { kind: "match", score: match.score, title: "Blurbule match with your features", counts, note: null, saved: expert.hidden_at ? null : saved, sampleNote: null }
          : !self && viewer.learns
            ? { kind: "invite", score: null, title: `How well does ${first} match you?`, counts: null, note: "Snap a selfie to find out.", saved: null, sampleNote: null }
            : null,
    tutorials:
      looks.length > 0
        ? {
            title: `Video tutorials by ${first}`,
            intro: "Learn at your own pace, with every product and shade listed.",
            looks: looks.map((l) => ({
              ...lookCard(l),
              verified: !!l.badge,
              details: `${cap(l.difficulty)}${l.video_seconds ? `, ${videoLength(l.video_seconds)} video` : ""}${l.chapters ? `, ${l.chapters} steps` : ""}`,
              owned: !!l.owned,
              // Bought in the app through Apple, at the app's price (lib/app-store.ts).
              price: l.owned ? null : formatUsd(appPrice(l.price_cents).totalCents),
              productId: l.owned ? null : tutorialProductId(appPrice(l.price_cents).totalCents),
              priceNote: !l.owned && canUnlock ? "to unlock" : null,
              button: "Watch", // the user, 2026-12-31: "just watch"
              primary: canUnlock && !l.owned,
            })),
          }
        : null,
    live: live
      ? {
          title: `Learn a look live with ${first}`,
          intro: `Just you and ${first} on a video call. Ask anything as you watch.`,
          gives: APP_LIVE_GIVES.map(([lead, line]) => ({ lead, line })),
          from: `From ${formatUsd(live.fromCents)}`,
          canBook,
          notice: !canBook && !self ? (viewer.role === "admin" ? "Team accounts can’t book sessions." : `To book ${first}, start learning with this account.`) : null,
          looks: liveLooks.map((l) => ({
            ...lookCard(l),
            details: `Live session, ${lengthWords(l.live_minutes!)}`,
            price: formatLearnerPrice(l.live_price_cents!),
            button: canBook ? "Choose a time" : "See the look",
            primary: canBook,
          })),
        }
      : null,
    compare: {
      title: sample ? `${sample.name} and ${first}, feature by feature` : learner ? `You and ${first}, feature by feature` : `${first}’s features`,
      lede: learner ? (sample ? "Skin tone counts most in a match." : "Skin tone counts most in your match.") : null,
      summary:
        match && known.length > 0
          ? {
              score: match.score,
              line: sameCount === known.length ? `All ${known.length} features the same` : `${sameCount} of ${known.length} features the same`,
              differ: known.length > sameCount ? `${known.length - sameCount} that ${known.length - sameCount === 1 ? "differs" : "differ"}` : null,
            }
          : null,
      tipsTitle: tips.length > 0 ? (sample ? `Where ${sample.name} differs, and the tips they see` : "Where you differ") : null,
      tips,
      tipsNote: tips.length > 0 ? "Just suggestions: take what helps and skip the rest." : null,
      artistColumn: first,
      youColumn: learner ? (sample ? `${sample.name} (sample)` : "You") : null,
      rows: rows.map((r) => ({ key: r.key, label: r.label, theirs: cap(r.theirs), yours: r.yours ? cap(r.yours) : null, likeness: r.likeness })),
    },
    canReport: !self && !expert.hidden_at && viewer.role !== "admin",
    // The page's Share (the user, 2026-12-31), as the site's: only while anyone may open it (on show, tax information in).
    // The app shares the site's address, which opens for a friend with the site's "A friend shared this" welcome.
    share: !expert.hidden_at && !unlisted ? { path: `/experts/${id}?shared=1`, title: `${expert.name} on Blurbule`, text: `${expert.name}’s makeup looks on Blurbule` } : null,
  });
}
