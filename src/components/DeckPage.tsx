import { createHash } from "node:crypto";
import Link from "next/link";
import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { openedByApp, requireUser } from "@/lib/auth";
import { parseJson } from "@/lib/db";
import { allArtists, deckLooks, getFaceProfile, getPicks, shortlist, toMatchProfile, STYLE_TAGS } from "@/lib/queries";
import { knownUndertone, lidPhrase, shadesName, toShades, type PartialFeatureSet } from "@/lib/face";
import { formatUsd } from "@/lib/money";
import { cap } from "@/lib/text";
import { tutorialPriceCents } from "@/components/ui";
import { DeckCard } from "@/components/DeckCard";
import { SwipeDeck } from "@/components/SwipeDeck";
import { TourDeck } from "@/components/TourDeck";
import { Dropdown } from "@/components/Dropdown";
import { Bell, Bookmark } from "@/components/icons";
import { PushToggle } from "@/components/PushToggle";
import { vapidKeys } from "@/lib/notifications";
import { livePosts } from "@/lib/blog";
import { SiteTour } from "@/components/SiteTour";

const PRICE_CAPS = [15, 25, 40, 60];

type Filters = { style: string; maxPrice: number; live: boolean };

/**
 * The two decks: "matches", the artists whose features work like the learner's (above the shortlist line), and "all",
 * every artist teaching on Blurbule (the user, 2026-12-12: "people should be able to browse all artists if they want once
 * theyve created their learner profile"), closest match first with the match shown. One save or pass answers both.
 */
export type DeckMode = "matches" | "all";
const PATH: Record<DeckMode, "/matches" | "/browse"> = { matches: "/matches", all: "/browse" };

/** Style, price and live sessions. A plain form, so the choice is in the address and survives a reload. */
function FilterForm({ f, id, mode }: { f: Filters; id: string; mode: DeckMode }) {
  const filtered = !!f.style || f.live || !Number.isNaN(f.maxPrice);
  return (
    <form action={PATH[mode]} className="flex flex-col gap-4" aria-label={mode === "all" ? "Filter all artists" : "Filter your matches"}>
      <div>
        <label htmlFor={`${id}-style`} className="field-label">
          Style
        </label>
        <select id={`${id}-style`} name="style" defaultValue={f.style} className="input">
          <option value="">Any style</option>
          {STYLE_TAGS.map((t) => (
            <option key={t} value={t}>
              {cap(t)}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={`${id}-max`} className="field-label">
          Tutorials up to
        </label>
        <select id={`${id}-max`} name="max" defaultValue={Number.isNaN(f.maxPrice) ? "" : String(f.maxPrice)} className="input">
          <option value="">Any price</option>
          {PRICE_CAPS.map((p) => (
            <option key={p} value={p}>
              {formatUsd(p * 100)}
            </option>
          ))}
        </select>
      </div>
      <label className="flex min-h-12 cursor-pointer items-center gap-3 text-small font-medium text-ink">
        <input type="checkbox" name="live" value="1" defaultChecked={f.live} className="size-5 shrink-0 accent-[var(--berry)]" />
        Offers live sessions
      </label>
      <div className="flex gap-2">
        <button className="btn btn-primary flex-1">{mode === "all" ? "Show artists" : "Show matches"}</button>
        {filtered && (
          <Link href={PATH[mode]} className="btn btn-ghost">
            Clear
          </Link>
        )}
      </div>
    </form>
  );
}

/** What the deck shows once it has no cards left: what happened, and the one or two things to do next. */
function DeckEnd({ title, body, icon, children }: { title: string; body: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-[24px] bg-blush-100/70 px-6 py-12 text-center">
      <span aria-hidden className="mb-2 grid size-14 place-items-center rounded-full bg-card text-rose-700 shadow-lift">
        {icon ?? <Bookmark className="size-6" />}
      </span>
      <h2 tabIndex={-1} className="display display-4 text-balance text-ink">
        {title}
      </h2>
      <p className="max-w-[30rem] text-pretty text-ink-2">{body}</p>
      <div className="mt-3 flex flex-wrap justify-center gap-3">{children}</div>
    </div>
  );
}

export async function DeckPage({ mode, searchParams }: { mode: DeckMode; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const path = PATH[mode];
  const user = await requireUser(["learner"], path);
  const profile = await getFaceProfile(user.id, "learner");
  if (!profile) redirect("/start");
  // The first-time tour (SiteTour), on the matches, in a browser of the learner's own: a page the app opened has the
  // app's tour. "Seen it" is kept under a fingerprint of the account, never the account itself.
  const tourKey = mode === "matches" && !(await openedByApp()) ? createHash("sha256").update(`tour:${user.id}`).digest("hex").slice(0, 16) : null;
  const sp = await searchParams;
  const f: Filters = {
    style: typeof sp.style === "string" && STYLE_TAGS.includes(sp.style) ? sp.style : "",
    live: sp.live === "1",
    maxPrice: typeof sp.max === "string" ? parseInt(sp.max, 10) : NaN,
  };
  const filtered = !!f.style || f.live || !Number.isNaN(f.maxPrice);

  const everyone = await (mode === "all" ? allArtists : shortlist)(toMatchProfile(profile), user.id);
  const picks = await getPicks(user.id);
  // The deck: matches not yet saved or passed. Prices here are what you'd pay, fee included, so the filter compares
  // like with like.
  const unanswered = everyone.filter((m) => !picks.has(m.id));
  const deck = unanswered.filter(
    (m) =>
      (!f.style || m.specialties.includes(f.style)) &&
      (!f.live || m.live_enabled) &&
      (Number.isNaN(f.maxPrice) || (m.min_price !== null && tutorialPriceCents(m.min_price) <= f.maxPrice * 100)),
  );
  // Each card's full looks, the starred one first, to tap through on the card (DeckLooks).
  const looks = await deckLooks(deck.map((m) => m.id));

  const features = parseJson<PartialFeatureSet>(profile.features, {});
  const you = [`${shadesName(toShades(profile.skin_depth, profile.skin_depth_2))} skin`, knownUndertone(profile.undertone) && `${profile.undertone} undertone`, features.lidType && lidPhrase(features.lidType), features.eyeShape && `${features.eyeShape} eyes`].filter(Boolean).join(", ");

  // No one matches yet, which is most likely while Blurbule is new. Each artist is checked against this face when
  // they publish their first tutorial (notifyNewMatch), and a match lands on the Notifications page and as an alert.
  const hasPosts = everyone.length === 0 && (await livePosts()).length > 0;
  const pushKey = vapidKeys()?.publicKey;
  const end =
    everyone.length === 0 && mode === "all" ? (
      <DeckEnd
        icon={<Bell className="size-6" />}
        title="Hang tight, we’re brand new here"
        body="Keep an eye on your notifications: the moment an artist who matches you starts teaching, you’ll be the first to know."
      >
        {pushKey && <PushToggle publicKey={pushKey} variant="prompt" />}
      </DeckEnd>
    ) : everyone.length === 0 ? (
      <DeckEnd
        icon={<Bell className="size-6" />}
        title="Hang tight, we’re brand new here"
        body="We’re so new that we don’t have a close match for your face just yet. Every time an artist starts teaching, we check them against your features. Keep an eye on your notifications: the moment a close match rolls in, you’ll be the first to know."
      >
        <div className="flex w-full flex-col items-center gap-3">
          {pushKey && <PushToggle publicKey={pushKey} variant="prompt" />}
          {hasPosts && (
            <p className="mt-3 max-w-[30rem] text-small text-pretty text-ink-2">
              While you wait,{" "}
              <Link href="/blog" className="link">
                read up on shades, undertones and eye shapes
              </Link>{" "}
              on our blog.
            </p>
          )}
        </div>
      </DeckEnd>
    ) : filtered && unanswered.length > 0 ? (
      <DeckEnd
        title={mode === "all" ? "No more artists with these filters" : "No more matches with these filters"}
        body={mode === "all" ? "Try other filters. The other artists are still waiting in your deck." : "Try other filters. The rest of your matches are still waiting in your deck."}
      >
        <Link href={path} className="btn btn-primary">
          {mode === "all" ? "Show all artists" : "Show all my matches"}
        </Link>
        <Link href="/saved" className="btn btn-secondary">
          Open my saved artists
        </Link>
      </DeckEnd>
    ) : mode === "all" ? (
      <DeckEnd title="You’ve seen every artist" body="Anyone you saved is waiting on your Saved page. Check back soon for new artists.">
        <Link href="/saved" className="btn btn-primary">
          Open my saved artists
        </Link>
        <Link href="/saved?view=passed" className="btn btn-secondary">
          See who I passed on
        </Link>
      </DeckEnd>
    ) : (
      <DeckEnd
        title="You’ve met all your matches"
        body="Anyone you saved is waiting on your Saved page. We’ll let you know when a new artist matches you. Curious about the rest? Browse every artist on Blurbule."
      >
        <Link href="/browse" className="btn btn-primary">
          Browse all artists
        </Link>
        <Link href="/saved" className="btn btn-secondary">
          Open my saved artists
        </Link>
      </DeckEnd>
    );

  const filterLabel = (
    <>
      <svg viewBox="0 0 20 20" aria-hidden className="size-[18px] text-rose-700">
        <path d="M3.5 5.5h13M6 10h8M8.5 14.5h3" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
      </svg>
      Filter
      {filtered && (
        <>
          <span aria-hidden className="size-2 rounded-full bg-rose-700" />
          <span className="sr-only">(on)</span>
        </>
      )}
    </>
  );

  return (
    <div className="container-page pt-5 md:pt-12">
      <div className="matches-layout mx-auto max-w-[440px] lg:max-w-none">
        <header className="[grid-area:head]">
          <div className="flex items-center justify-between gap-4">
            {/* Smaller than other pages' titles on a phone, so more of the deck shows on the first screen; from
                1024px the size of every portal page's title (display-2), so it doesn't jump between tabs (design review,
                2026-12-19: 60px there wrapped "Browse all artists" onto two lines). */}
            <h1 className="display display-3 text-ink lg:text-[clamp(2rem,1.55rem+1.8vw,2.875rem)] lg:leading-[1.08] lg:tracking-[-0.03em]">
              {mode === "all" ? "Browse all artists" : "Your matches"}
            </h1>
            {everyone.length > 0 && (
              <Dropdown label={filterLabel} className="lg:hidden">
                <FilterForm f={f} id="fm" mode={mode} />
              </Dropdown>
            )}
          </div>
          <p className="mt-2 text-small text-pretty text-ink-2 lg:mt-4 lg:max-w-[30rem] lg:text-body">
            {mode === "all" ? (
              <>
                <span className="lg:hidden">Artists teaching whole-face looks, closest match first.</span>
                <span className="hidden lg:inline">Artists teaching whole-face looks, closest match to your face first. Save the ones you love and they&rsquo;ll wait on your Saved page.</span>
              </>
            ) : everyone.length === 0 ? (
              "Artists whose features work like yours will show up here, closest match first."
            ) : (
              <>
                <span className="lg:hidden">Closest match first. Save your crushes, pass on the rest.</span>
                <span className="hidden lg:inline">Closest match first. Save your makeup crushes and they&rsquo;ll wait for you on your Saved page.</span>
              </>
            )}
          </p>
          {filtered && (
            <p className="mt-2 text-small text-ink-2" role="status">
              {mode === "all" ? "Showing artists that fit your filters." : "Showing matches that fit your filters."}{" "}
              <Link href={path} className="link">
                Show all
              </Link>
            </p>
          )}
        </header>

        <section aria-label={mode === "all" ? "All artists, one at a time" : "Your matches, one at a time"} data-tour="deck" className="mt-5 [grid-area:deck] lg:mt-0">
          {/* The tour's two made-up artists in place of these while it's open (TourDeck). */}
          <TourDeck>
            <SwipeDeck
              key={`${f.style}|${f.maxPrice}|${f.live}`}
              end={end}
              items={deck.map((m, i) => ({
                id: m.id,
                name: m.name,
                score: m.score,
                card: <DeckCard m={m} looks={looks.get(m.id)} first={i === 0} from={mode === "all" ? "browse" : undefined} />,
              }))}
            />
          </TourDeck>
        </section>

        <div className="mt-10 flex flex-col gap-6 [grid-area:side] lg:mt-10">
          {everyone.length > 0 && (
            <div className="hidden lg:block lg:max-w-[22rem]">
              <h2 className="mb-3 text-small font-semibold text-ink">{mode === "all" ? "Filter all artists" : "Filter your matches"}</h2>
              <FilterForm f={f} id="fd" mode={mode} />
            </div>
          )}
          <p className="text-small text-ink-2">
            <span className="font-semibold text-ink">Your face:</span> {you}.{" "}
            <Link href="/profile" className="link">
              Edit your face profile
            </Link>
          </p>
          {(everyone.length > 0 || picks.size > 0) && (
            <p className="flex flex-wrap gap-x-6 gap-y-1 text-small">
              <Link href="/saved" className="link inline-flex min-h-11 items-center">
                Your saved artists
              </Link>
              <Link href="/saved?view=passed" className="link inline-flex min-h-11 items-center">
                Artists you passed on
              </Link>
              {mode === "matches" ? (
                <Link href="/browse" className="link inline-flex min-h-11 items-center">
                  Browse all artists
                </Link>
              ) : (
                <Link href="/matches" className="link inline-flex min-h-11 items-center">
                  Just my matches
                </Link>
              )}
            </p>
          )}
        </div>
      </div>
      {tourKey && <SiteTour seenKey={tourKey} />}
    </div>
  );
}
