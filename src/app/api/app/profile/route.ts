import { firstSide, profileSide } from "@/lib/auth";
import { appJson, appUser } from "@/lib/app-auth";
import { faceDeleteDetail } from "@/lib/confirmations";
import { one, parseJson } from "@/lib/db";
import { describeSkin, depthName, FEATURE_KEYS, FEATURES, knownUndertone, skinHex, toShades, UNDERTONES, type PartialFeatureSet } from "@/lib/face";
import { ARTIST_PORTAL, LEARNER_PORTAL } from "@/lib/portal";
import { getFaceProfile } from "@/lib/queries";
import { isSkinType, skinTypeInfo } from "@/lib/skin-types";
import { CONFIRMED_SOCIAL } from "@/lib/site-nav";

// The iPhone app's profile screen: the same face profile the site's /profile shows (one side's: the learner's, unless
// they only teach), with its words already written, so the app never keeps its own copy of the site's vocabulary.
// Photos and links are paths on this site ("/profile"): the app joins them to the address it signed in at, so neither
// a link nor the sign-in key that fetches a photo can ever be pointed at another address.

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export async function GET() {
  const user = await appUser();
  if (!user) return appJson({ error: "Log in again to see your profile." }, 401);
  const side = profileSide(user);
  const p = await getFaceProfile(user.id, side);
  const account = {
    firstName: user.first_name,
    lastName: user.last_name,
    name: user.name,
    email: user.email,
    emailConfirmed: !!user.email_verified_at,
    learns: user.learns,
    teaches: user.teaches,
    side,
    // The portal the app starts in for someone on both sides, until they switch (as the site's first visit does).
    portal: firstSide(user),
    // The way into each portal, in the site's words (lib/portal.ts otherSide), for someone on both sides.
    switchTo: user.learns && user.teaches ? { learner: `Switch to ${LEARNER_PORTAL}`, artist: `Switch to ${ARTIST_PORTAL}` } : null,
    memberSince: user.created_at,
    // Signed up with Google or Apple without the sign-up form: the app's one-time "How did you hear about us?" card
    // (api/app/heard), until they save or skip it, here or on the site.
    heardAsk: !!(await one("SELECT 1 FROM users WHERE id = ? AND heard_prompt = 'due'", user.id)),
  };
  const links = {
    // Where the profile's main button leads: a learner's matches, or an artist's studio.
    matches: side === "artist" ? "/studio" : "/matches",
    profile: "/profile",
    account: "/account",
    setUp: side === "artist" ? "/studio/onboarding" : "/start",
    retake: side === "artist" ? "/studio/onboarding?retake=1" : "/start?retake=1",
    deleteFaceData: "/profile#delete",
    privacy: "/privacy",
    terms: "/terms",
    contact: "/contact",
  };
  // Blurbule's own accounts (lib/site-nav.ts), for the You tab's Follow us card: full addresses on their own sites, so
  // one added there shows in the app without an update.
  const social = CONFIRMED_SOCIAL.map((s) => ({ name: s.name, url: s.url }));
  if (!p) return appJson({ account, face: null, links, social });
  // One photo, straight on; side photos taken before that are listed until it's retaken, as on the site.
  const photos = (
    [
      ["Front", p.photo_front],
      ["Left side", p.photo_left],
      ["Right side", p.photo_right],
    ] as const
  ).flatMap(([label, id]) => (id ? [{ label, url: `/api/media/${id}` }] : []));
  const many = photos.length > 1;
  const shades = toShades(p.skin_depth, p.skin_depth_2);
  const undertone = knownUndertone(p.undertone);
  const stored = parseJson<PartialFeatureSet>(p.features, {});
  return appJson({
    account,
    face: {
      privacy:
        side === "artist"
          ? `${many ? "These photos are" : "This photo is"} only for matching: learners never see ${many ? "them" : "it"}.`
          : user.teaches
            ? `${many ? "These photos are" : "This photo is"} private to you, and both your learner and artist profiles use ${many ? "them" : "it"}.`
            : `Your ${many ? "photos are" : "photo is"} private to you.`,
      photos,
      skin: {
        summary: describeSkin(shades, p.undertone),
        shades: shades.map((depth) => ({ depth, name: depthName(depth), hex: skinHex(depth, p.undertone) })),
        undertone: undertone ? { value: undertone, label: UNDERTONES.find((u) => u.value === undertone)!.label } : null,
        type: isSkinType(p.skin_type) ? { value: p.skin_type, label: skinTypeInfo(p.skin_type).label, tip: skinTypeInfo(p.skin_type).tip } : null,
        sensitive: !!p.skin_sensitive,
      },
      features: FEATURE_KEYS.flatMap((key) => (stored[key] ? [{ key, label: FEATURES[key].label, value: sentence(stored[key]!) }] : [])),
      deleteDetail: faceDeleteDetail(user, many),
      updatedAt: p.updated_at,
    },
    links,
    social,
  });
}
