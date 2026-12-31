import { appJson, appUser } from "@/lib/app-auth";
import { parseJson } from "@/lib/db";
import { knownUndertone, lidPhrase, shadesName, toShades, type PartialFeatureSet } from "@/lib/face";
import { livePosts } from "@/lib/blog";
import { mediaUrl } from "@/lib/media";
import { formatUsd } from "@/lib/money";
import { allArtists, deckLooks, getFaceProfile, getPicks, shortlist, toMatchProfile, STYLE_TAGS } from "@/lib/queries";
import { cap } from "@/lib/text";
import { appPrice } from "@/lib/app-store";
import { allTutorialProducts, tutorialProductId } from "@/lib/app-tutorials";

// The iPhone app's swipe decks, as the site's /matches ("matches") and /browse ("all") build them (components/DeckPage):
// the same artists in the same order, the same filters, and the same words, so the app and the site never disagree.

const PRICE_CAPS = [15, 25, 40, 60];
const TUTORIAL_PRODUCTS = new Set(allTutorialProducts().map((p) => p.id));

export async function GET(req: Request) {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to see your matches." }, 401);
  if (!user.learns) return appJson({ error: "Your matches are on the learner side. Start learning from your account to see them." }, 403);
  const profile = await getFaceProfile(user.id, "learner");
  if (!profile) return appJson({ error: "Your matches start with one selfie.", setUp: true }, 409);

  const sp = new URL(req.url).searchParams;
  const mode = sp.get("mode") === "all" ? "all" : "matches";
  const style = STYLE_TAGS.includes(sp.get("style") ?? "") ? sp.get("style")! : "";
  const live = sp.get("live") === "1";
  const max = PRICE_CAPS.includes(Number(sp.get("max"))) ? Number(sp.get("max")) : null;
  const filtered = !!style || live || max !== null;

  const everyone = await (mode === "all" ? allArtists : shortlist)(toMatchProfile(profile), user.id);
  const picks = await getPicks(user.id);
  const unanswered = everyone.filter((m) => !picks.has(m.id));
  const deck = unanswered.filter(
    (m) =>
      (!style || m.specialties.includes(style)) &&
      (!live || m.live_enabled) &&
      // "Tutorials up to $25" in the app means at the app's prices (lib/app-store.ts), the prices the app shows.
      (max === null || (m.min_price !== null && appPrice(m.min_price).totalCents <= max * 100)),
  );
  const looks = await deckLooks(deck.map((m) => m.id));

  const features = parseJson<PartialFeatureSet>(profile.features, {});
  const you = [
    `${shadesName(toShades(profile.skin_depth, profile.skin_depth_2))} skin`,
    knownUndertone(profile.undertone) && `${profile.undertone} undertone`,
    features.lidType && lidPhrase(features.lidType),
    features.eyeShape && `${features.eyeShape} eyes`,
  ]
    .filter(Boolean)
    .join(", ");

  // What the deck says once it has no cards left (DeckPage's DeckEnd), with the buttons it offers.
  const end =
    everyone.length === 0
      ? {
          kind: "brandNew",
          title: "Hang tight, we’re brand new here",
          body:
            mode === "all"
              ? "We’ll let you know the moment an artist who matches you starts teaching."
              : "We’ll let you know the moment a close match starts teaching.",
          blog: mode === "matches" && (await livePosts()).length > 0,
        }
      : filtered && unanswered.length > 0
        ? {
            kind: "filtered",
            title: "That’s all for these filters",
            body: mode === "all" ? "The other artists are still waiting." : "Your other matches are still waiting.",
          }
        : mode === "all"
          ? { kind: "seenAll", title: "You’ve seen everyone!", body: "Check back soon for new faces." }
          : {
              kind: "metAll",
              title: "That’s everyone for now!",
              body: "New matches land here first.",
            };

  return appJson({
    mode,
    title: mode === "all" ? "Browse all artists" : "Your matches",
    filteredNote: filtered ? (mode === "all" ? "Showing artists that fit your filters." : "Showing matches that fit your filters.") : null,
    you: `${you}.`,
    canFilter: everyone.length > 0,
    filters: {
      style,
      max,
      live,
      styles: STYLE_TAGS.map((value) => ({ value, label: cap(value) })),
      // Each cap with the App Store product at that price, so the app shows it in the learner's own currency.
      prices: PRICE_CAPS.map((value) => {
        const productId = tutorialProductId(value * 100);
        return { value, label: formatUsd(value * 100), productId: TUTORIAL_PRODUCTS.has(productId) ? productId : null };
      }),
    },
    hasPicks: picks.size > 0,
    cards: deck.map((m) => {
      const list = looks.get(m.id) ?? [];
      const shown =
        list.length > 0
          ? list.map((l) => ({ id: l.id, title: l.title, before: mediaUrl(l.photo_before), after: mediaUrl(l.photo_front) }))
          : [{ id: m.cover_look_id, title: null, before: mediaUrl(m.cover_before), after: mediaUrl(m.cover_after) }];
      return { id: m.id, name: m.name, score: m.score, looks: shown };
    }),
    end,
  });
}
