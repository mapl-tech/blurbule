import { appJson, appUser } from "@/lib/app-auth";
import { canSeeLookPage } from "@/lib/face-gate";
import { one, run, nowIso, parseJson } from "@/lib/db";
import { PAUSED_SQL } from "@/lib/card-sql";
import { artistShown, artistWait, getFaceProfile, getLook, getProducts, hasPurchased, lookStats, toMatchProfile } from "@/lib/queries";
import { knownUndertone, lidPhrase, matchScore, shadesName, toShades, type PartialFeatureSet } from "@/lib/face";
import { mediaUrl } from "@/lib/media";
import { aPercent, cap } from "@/lib/text";
import { formatUsd, splitFees } from "@/lib/money";
import { appPrice } from "@/lib/app-store";
import { tutorialProductId } from "@/lib/app-tutorials";
import { appProduct } from "@/lib/app-products";
import { videoLength, videoLengthWords, videoTime } from "@/lib/video";
import { APP_LIVE_GIVES } from "@/lib/app-words";
import { formatWhen } from "@/components/ui";
import { skinTypeInfo } from "@/lib/skin-types";
import { checkDue, learnerCheck } from "@/lib/learner-checks";
import { reportFor, reportStage } from "@/lib/problem-reports";
import { getPayment } from "@/lib/payments";
import { suspendedNote } from "@/lib/admin-moderate";
import { liveLook } from "@/lib/bookings";
import { hasBadge } from "@/lib/badge";
import { lookCoverage, isFullLook } from "@/lib/look-kinds";
import { lengthShort, lengthWords } from "@/lib/booking-rules";
import { changedSince, getSnapshot, tutorialFor } from "@/lib/snapshots";
import { appFees } from "@/lib/app-studio";
import { showsCard } from "@/lib/studio-overview";
import { waitCta, waitHref, waitThey, waitYou } from "@/lib/artist-wait";

// A look's page in the iPhone app: what the site's /looks/[id] shows (app/looks/[id]/page.tsx), in the same order and
// words. Two differences, both the user's (2026-12-22): a tutorial is bought in the app through Apple, at the app's own
// price (lib/app-store.ts), and the artist's own fees (look spots) are never offered for payment in the app.

// A live session is paid by card, as on the website: the card fee and taxes come at checkout (the user, 2026-12-24).
const PRICE_NOTE = "The card processing fee and any applicable taxes are added at checkout.";
// A tutorial bought in the app is paid through Apple, which adds any taxes itself: there's no card fee.
const APP_PRICE_NOTE = "Any applicable taxes are added at checkout.";

/**
 * What came of a bought tutorial's checklist or a problem the learner reported, as the website's look page says under
 * the tutorial (components/LearnerCheckSection.tsx), in the app's short words: shown in place of a plain "Tell us", so
 * nobody reports the same thing twice (2026-12-30). Its receipt has the whole story.
 */
async function checkedLine(paymentId: string) {
  const report = await reportFor(paymentId);
  const check = await learnerCheck(paymentId);
  if (report) {
    const stage = await reportStage(report);
    const fromCheck = !!check && check.items.some((i) => !i.ticked);
    const text =
      stage === "decided"
        ? report.outcome === "refunded"
          ? "It’s settled: you were refunded."
          : "It’s settled. We’ve written to you about it."
        : { looking: "We’re looking into it.", fixing: "We’ve asked the artist to fix it.", checking: "The artist sent a fix, and we’re checking it." }[stage];
    return { lead: fromCheck ? "You told us something was missing." : "You reported a problem.", text, payment: paymentId, reported: true };
  }
  return check ? { lead: "Checklist sent.", text: "It had everything. Thank you!", payment: paymentId, reported: false } : null;
}

/** "Same skin tone (Deep), warm undertone and hooded eyes": match reasons as one readable phrase (as on the site). */
function listReasons(labels: string[]) {
  const parts = labels.map((l, i) => (i === 0 ? l : l.charAt(0).toLowerCase() + l.slice(1)));
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "");
}

/** A product as the site's ProductRow shows it (lib/app-products.ts). */
const product = appProduct;

export async function GET(req: Request, ctx: RouteContext<"/api/app/looks/[id]">) {
  const { id } = await ctx.params;
  const viewer = await appUser();
  if (!viewer) return appJson({ error: "Log in again to see this look." }, 401);
  const gone = () => appJson({ error: "We couldn’t find that look. Its artist may have stopped selling it." }, 404);
  const suspended = await suspendedNote(viewer.id);
  const look = await getLook(id);
  if (!look) return gone();
  const isOwner = look.expert_id === viewer.id;
  const owned = await hasPurchased(viewer.id, look.id);
  const hidden = !(await artistShown(look.expert_id));
  // Published while its artist's tax information or card isn't in: learners can't find or buy it yet (lib/artist-wait.ts).
  const wait = look.status === "published" ? await artistWait(look.expert_id) : null;
  const unlisted = !!wait;
  const staff = viewer.role === "admin";
  if ((look.deleted_at && !owned && !staff) || ((look.status !== "published" || hidden) && !isOwner && !owned && !staff)) return gone();
  if (!(await canSeeLookPage(viewer, look)))
    return appJson(
      {
        error:
          viewer.teaches && !viewer.learns
            ? "Looks are for learners. Start learning with your account, using the photo you already took, and we’ll show you this look and how well you match its artist."
            : "Add your face photo, and we’ll show you this look and how well you match its artist.",
        setUp: true,
        title: look.title,
      },
      409,
    );

  const expert = (await one<{ name: string }>(
    "SELECT u.display_name AS name FROM users u JOIN expert_profiles e ON e.user_id = u.id WHERE u.id = ?",
    look.expert_id,
  ))!;
  const first = expert.name;
  const face = await getFaceProfile(look.expert_id, "artist");
  const lids = face ? parseJson<PartialFeatureSet>(face.features, {}).lidType : undefined;
  const stats = await lookStats(look.id);
  if (owned) await run("UPDATE purchases SET last_viewed_at = ? WHERE user_id = ? AND look_id = ?", nowIso(), viewer.id, look.id);
  const boughtWith = owned ? ((await one<{ payment_id: string | null }>("SELECT payment_id FROM purchases WHERE user_id = ? AND look_id = ?", viewer.id, look.id))?.payment_id ?? null) : null;
  const paused = !!boughtWith && !isOwner && !!(await one(`SELECT 1 AS x WHERE ${PAUSED_SQL("?")}`, boughtWith));
  const unlocked = (owned && !paused) || isOwner || staff;
  const due = boughtWith ? await checkDue(boughtWith, viewer.id) : null;
  const checked = boughtWith && !isOwner && !due ? await checkedLine(boughtWith) : null;
  const bought = boughtWith && !isOwner ? await getPayment(boughtWith) : null;
  const boughtVersion = bought ? await getSnapshot(bought.snapshot_id) : undefined;
  const changedSinceBought = !!boughtVersion && (await changedSince(boughtVersion));

  const learnerFace = viewer.learns && !isOwner ? await getFaceProfile(viewer.id, "learner") : undefined;
  const match = learnerFace && face ? matchScore(toMatchProfile(learnerFace), toMatchProfile(face)) : null;

  const tutorial = await tutorialFor(viewer.id, look);
  const chapters = tutorial.chapters;
  const products = await getProducts(look.id);
  const endedSession = !isOwner
    ? await one<{ snapshot_id: string | null }>(
        "SELECT snapshot_id FROM bookings WHERE user_id = ? AND look_id = ? AND status IN ('completed','no_show_user') ORDER BY starts_at DESC LIMIT 1",
        viewer.id,
        look.id,
      )
    : undefined;
  const sessionProducts = endedSession ? ((await getSnapshot(endedSession.snapshot_id))?.products ?? products) : null;

  const tutorialOn = !!look.sell_tutorial && !!look.video_file;
  const tutorialShown = !!tutorial.video_file && (tutorialOn || owned);
  const badge = tutorialOn && (await hasBadge(look.id));
  const live = look.status === "published" && !hidden ? await liveLook(look.id) : undefined;
  const canBook = !!live && !isOwner && viewer.learns;
  const canBuy = tutorialOn && !unlocked && !paused && !hidden && viewer.learns;
  const needsEmail = canBuy && !viewer.email_verified_at;
  const linked = !(hidden && !isOwner && !staff);

  const facts = [
    ["Level", cap(look.difficulty)],
    ["Video", tutorialShown && tutorial.video_seconds ? videoLength(tutorial.video_seconds) : null],
    ["Steps", tutorialShown && chapters.length ? String(chapters.length) : null],
    ["Live", live ? lengthShort(live.live_minutes) : null],
    ["Products", String(stats.products)],
  ].filter((f): f is [string, string] => !!f[1]);

  // The one red bubble under the title, as on the site. A link in the site's sentence is `link` here, with the page it
  // opens; paying for look spots is never offered in the app, so that sentence ends without one.
  const KEEP = "You bought it, so it’s still yours to rewatch.";
  const ONLY = "Only you, our team and learners who bought it can see it.";
  type Status = { label: string; text: string | null; link?: { label: string; path: string } };
  let status: Status | null = null;
  if (look.status !== "published") {
    if (owned && !isOwner)
      status = look.removed_at
        ? { label: "No longer on sale", text: KEEP }
        : look.held_at || (look.hidden_at && !look.left_at)
          ? { label: "Off sale for now", text: KEEP }
          : look.left_at
            ? { label: "No longer on sale", text: `This artist no longer teaches on Blurbule. ${KEEP}` }
            : look.unpaid_at
              ? { label: "Off sale for now", text: KEEP }
              : { label: "No longer on sale", text: `${first} has stopped selling this look. ${KEEP}` };
    else if (look.removed_at)
      status = { label: "Taken down", text: isOwner ? `By our team. ${ONLY}` : `By our team${look.removed_note ? `: ${look.removed_note}` : "."}` };
    else if (look.held_at) status = { label: "Off sale until fixed", text: isOwner ? ONLY : look.review_note };
    else if (look.hidden_at && !look.left_at) status = { label: "Hidden by our team", text: isOwner ? ONLY : look.hidden_note };
    else if (look.deleted_at) status = { label: "Deleted by its artist", text: "Only learners who bought it can see this look." };
    else if (look.unpaid_at && isOwner) status = { label: "Hidden until paid", text: `Your look spots aren’t paid for yet. ${ONLY}` };
    else if (isOwner)
      status = {
        label: "Not published",
        text: stats.buyers > 0 ? "Only you, our team and learners who bought it can see this look until you publish it." : "Only you can see this look until you publish it.",
      };
    else status = { label: "Not published", text: "Only the artist and learners who bought it can see this look." };
  } else if (wait && (isOwner || staff || owned)) {
    // The card only where the card on file may be shown (studio-overview.showsCard), as the site's Looks page: elsewhere,
    // that it isn't on sale yet, without why.
    const cardShown = !wait.card || showsCard(appFees(req));
    status = isOwner
      ? cardShown
        ? { label: wait.card ? "Waiting for your card" : "Not on sale yet", text: `Learners can’t find or buy this look until you ${waitYou(wait)}.`, link: { label: waitCta(wait), path: waitHref(wait) } }
        : { label: "Not on sale yet", text: "Learners can’t find or buy this look yet." }
      : owned
        ? { label: "Off sale for now", text: KEEP }
        : { label: "Off sale", text: `Learners can’t find or buy this look until its artist ${waitThey(wait)}.` };
  } else if (!tutorialShown && !live && !hidden) {
    status = isOwner
      ? { label: "No live sessions", text: "Learners can’t book this look right now.", link: { label: "Check your live sessions", path: "/studio/live" } }
      : { label: "No live sessions", text: `${first} isn’t taking bookings right now.` };
  }

  const inside = [
    `The full ${tutorial.video_seconds ? `${videoLengthWords(tutorial.video_seconds)} ` : ""}video${chapters.length ? " with a timestamp for every step" : ""}`,
    tutorial.transcript ? ", captions" : "",
    ", and every product with its shade and where to buy it.",
  ].join("");

  // What this viewer has of the tutorial: theirs (or the artist's, or our team's), paused, or to buy.
  const yours =
    !tutorialShown
      ? isOwner || staff
        ? {
            title: isOwner ? "This is your look." : "You’re viewing this as an admin.",
            body: isOwner ? "Taught live only. Learners get the products below once their session is completed." : "Taught live only. Learners get its products once their session is completed.",
            button: null,
          }
        : null
      : unlocked
        ? {
            title: isOwner ? "This is your look." : staff ? "You’re viewing this as an admin." : "It’s all yours!",
            body: isOwner ? "Learners see the full tutorial below once they unlock it." : staff ? "The full tutorial is below." : "Rewatch it anytime from your library.",
            button: isOwner || staff ? "Go to the tutorial" : "Start the tutorial",
          }
        : null;

  const price = appPrice(look.price_cents);
  const used = (chapter: string) => products.filter((p) => p.chapter_id === chapter).map((p) => `${p.brand} ${p.name}${p.shade ? ` in ${p.shade}` : ""}`);
  const notices: string[] = [];
  if (new URL(req.url).searchParams.get("purchased") && owned) notices.push("Payment complete, and it’s all yours. The full tutorial is below and saved in your library.");

  return appJson({
    id: look.id,
    title: look.title,
    kind: lookCoverage(look.kind),
    full: isFullLook(look.kind),
    artist: { id: look.expert_id, name: expert.name, linked },
    verified: badge && look.status === "published",
    // Shown as a video tutorial (on sale as one, or bought); otherwise it's taught live only.
    hasTutorial: tutorialShown,
    status,
    notices,
    // Changed since this learner bought it: the site's notice, with its link to the receipt.
    changed:
      (changedSinceBought || tutorial.older) && bought
        ? {
            text: tutorial.older
              ? `${look.left_at ? "A new video was put up for this look" : `${first} has put up a new video for this look`} since you bought it. You keep the one you bought, below, and your receipt keeps the look as it was then.`
              : `${look.left_at ? "This look has changed" : `${first} has changed this look`} since you bought it. Your receipt keeps it as it was then.`,
            payment: bought.id,
          }
        : null,
    before: mediaUrl(look.photo_before),
    after: mediaUrl(look.photo_front),
    caption: face
      ? `${shadesName(toShades(face.skin_depth, face.skin_depth_2))} skin${knownUndertone(face.undertone) ? `, ${face.undertone} undertone` : ""}${face.skin_type ? `, ${face.skin_type} skin type` : ""}${lids ? `, ${lidPhrase(lids)}` : ""}.`
      : null,
    facts: facts.map(([label, value]) => ({ label, value })),
    match: match ? { lead: `${aPercent(match.score)} Blurbule match with your features.`, reasons: match.reasons.length ? `${listReasons(match.reasons.map((r) => r.label))}.` : null } : null,
    skin: learnerFace
      ? learnerFace.skin_type
        ? {
            title: face?.skin_type === learnerFace.skin_type ? `Made on ${learnerFace.skin_type} skin, like yours` : `A tip for your ${learnerFace.skin_type} skin`,
            body:
              face?.skin_type === learnerFace.skin_type
                ? `The products in this look should behave on you much as they do on ${first}.`
                : face?.skin_type
                  ? `${first} has ${face.skin_type} skin, so this look may wear a little differently on you. ${skinTypeInfo(learnerFace.skin_type).tip}`
                  : skinTypeInfo(learnerFace.skin_type).tip,
            addYours: false,
          }
        : face?.skin_type
          ? { title: null, body: `${first} has ${face.skin_type} skin.`, addYours: true }
          : null
      : null,
    yours,
    paused: tutorialShown && paused
      ? {
          title: "This tutorial is paused",
          body: "Your bank took back what you paid for it, so it’s paused until you pay what you owe. Once it’s paid, it’s yours again.",
          // To the website's Payments page only from the US App Store: elsewhere the app can't point to the website for
          // payments (the user, 2026-12-28: "A"; lib/app-tutorials.ts cantBuy says the same). `store` comes with the
          // request; an app that sends none gets no button, the safe side.
          button: appFees(req) === "app-link" ? "Pay what you owe" : null,
        }
      : null,
    buy:
      tutorialShown && !unlocked && !paused
        ? {
            title: `Steal ${first}’s tricks`,
            inside,
            price: formatUsd(price.totalCents),
            priceCents: price.totalCents,
            // The App Store product it's sold as: the app shows Apple's own price for it, in the learner's currency.
            productId: tutorialProductId(price.totalCents),
            priceNote: APP_PRICE_NOTE,
            needsEmail: needsEmail ? { text: "Confirm your email to unlock this tutorial. Open the link we sent to", email: viewer.email } : null,
            blocked: needsEmail
              ? null
              : suspended
                ? suspended
                : canBuy
                  ? null
                  : staff
                    ? "Team accounts can’t buy tutorials."
                    : "To unlock it, start learning with this account.",
            agree: "I want to watch it straight away, and I understand I can’t cancel for a refund once it’s unlocked.",
            agreeMissing: "Tick the box to unlock the tutorial.",
            button: `Unlock for ${formatUsd(price.totalCents)}`,
            // Ad-free (the user, 2026-12-30: "across the site, where appropriate, include that the videos unlocked are
            // uninterrupted, ad-free"), as the website's checkout says it.
            small: "One payment, no subscription. Uninterrupted and ad-free, yours to rewatch.",
            buyers: stats.buyers > 0 ? `${stats.buyers} ${stats.buyers === 1 ? "person has" : "people have"} unlocked this look` : null,
          }
        : null,
    live:
      live && !isOwner
        ? {
            title: `Learn it live with ${first}`,
            body: `${lengthWords(live.live_minutes)}, just you and ${first} on a video call. Ask anything as you watch.`,
            gives: APP_LIVE_GIVES.map(([lead, line]) => ({ lead, line })),
            price: formatUsd(splitFees(live.live_price_cents).shownCents),
            priceLine: `Live session, ${lengthWords(live.live_minutes)}`,
            priceNote: PRICE_NOTE,
            canBook: canBook && !suspended,
            secondary: tutorialOn && canBuy,
            button: "Choose a time",
            notice: suspended ? suspended : canBook ? null : staff ? "Team accounts can’t book sessions." : "To book it, start learning with this account.",
          }
        : null,
    // The tutorial itself, once it's theirs: the video (its id; the player asks the site for it), its steps with the
    // products used in each, and the shopping list.
    tutorial:
      tutorialShown && unlocked
        ? {
            video: tutorial.video_file,
            poster: mediaUrl(look.photo_front),
            seconds: tutorial.video_seconds,
            captions: !!tutorial.transcript,
            track: owned && !isOwner,
            chapters: chapters.map((c) => ({ id: c.id, start: c.start_sec, time: videoTime(c.start_sec), title: c.title, products: used(c.id) })),
            products: products.map(product),
            productsTitle: `Shopping list (${products.length})`,
            verifiedNote: "“Link verified” means we checked the link goes to the product named.",
            check: due ? { text: `Once you’ve watched it, tick its checklist below by ${formatWhen(due.until, viewer.timezone)}, so we know it had everything.`, payment: boughtWith } : null,
            checked: checked ? { lead: checked.lead, text: checked.text, payment: checked.payment } : null,
            // Reported already: where it stands, above, and no second report. Its checklist sent: anything else.
            tellUs: isOwner || due || checked?.reported ? null : checked ? "Anything else?" : "Video won’t play, or something’s missing?",
          }
        : null,
    // Before buying: the shape of the tutorial, with the video and products held back.
    preview:
      tutorialShown && !unlocked && (chapters.length || products.length)
        ? {
            title: "What’s inside",
            chapters: chapters.map((c) => ({ id: c.id, time: videoTime(c.start_sec), title: c.title })),
            locked: "The video and every product unlock with the tutorial.",
            shadesTitle: `The shades ${first} wears`,
            // "The shades … wears" removed (the user, 2026-12-31: "remove this"); kept empty for the app that reads it.
            shades: [],
            // A sneak peek at the shopping list, as on the website (the user, 2026-12-31): the first product in full
            // (with three or more), the rest only as colours for blurred rows; no words of theirs are sent.
            peek: products.length
              ? (() => {
                  const shown = products.length >= 3 ? products[0] : null;
                  const held = shown ? products.slice(1) : products;
                  return {
                    title: `Shopping list (${products.length})`,
                    shown: shown ? { id: shown.id, category: shown.category, brand: shown.brand, name: shown.name, shade: shown.shade || null, hex: shown.shade_hex, glossy: shown.category === "Lipstick" } : null,
                    rows: held.slice(0, 3).map((p) => ({ id: p.id, hex: p.shade_hex, glossy: p.category === "Lipstick" })),
                    more: `${held.length} more ${held.length === 1 ? "product" : "products"}${shown ? "" : " inside"}`,
                    unlock: "Unlock",
                  };
                })()
              : null,
          }
        : null,
    // Taught live: the products as its artist sees them, or a learner's from their session once it's over; never before
    // (the user, 2026-12-31: "for live sessions, shopping list again shouldnt show until after the live session is
    // done"), our team's accounts included, which check products in the admin pages.
    liveProducts:
      !tutorialShown && isOwner
        ? { title: `Shopping list (${products.length})`, note: null, products: products.map(product) }
        : sessionProducts && !(tutorialShown && unlocked)
          ? { title: `Shopping list (${sessionProducts.length})`, note: `From your live session with ${first}, as you booked it.`, products: sessionProducts.map(product) }
          : null,
    canReport: !isOwner && !staff && !look.removed_at && (look.status === "published" || owned),
    // The look's Share (the user, 2026-12-31), as the site's: only on a look anyone may open (published, not deleted, its
    // artist on show with their tax information in). Its link opens with the site's "A friend shared this look" welcome.
    share:
      look.status === "published" && !look.deleted_at && !hidden && !unlisted
        ? { path: `/looks/${look.id}?shared=1`, title: look.title, text: `${look.title} by ${first} on Blurbule` }
        : null,
    // Tries (lib/tries.ts; the user, 2026-12-30): on a look anyone may open, as the site's page. The app's own screens
    // load them (api/app/looks/<id>/tries), with the site's report, block and word rules.
    tries: look.status === "published" && !look.deleted_at && !hidden && !unlisted,
  });
}
