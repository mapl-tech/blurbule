import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { parseShades, shadesQuery, toShades } from "@/lib/face";
import { getCurrentUser, profileSide } from "@/lib/auth";
import { getFaceProfile } from "@/lib/queries";
import { SkinToneFinder, type FinderAccount } from "@/components/SkinToneFinder";

export const metadata = { title: "Find your shade", alternates: { canonical: "/skin-tone" } };

export default function SkinTonePage(props: PageProps<"/skin-tone">) {
  return (
    // No bottom padding of its own: the 96px every page ends with is the space above the footer.
    <div className="container-page pt-8 md:pt-14">
      <header className="max-w-[44rem]">
        {/* The words in the skin gradient the home page's "fair to very deep" wears, not the coral one: on a page about
            shade, one quiet accent (the user, 2026-12-20: "award winning and not distracting"). */}
        <h1 className="display display-2 text-ink">
          What’s <span className="grad-words grad-words-skin">your shade</span>?
        </h1>
        <p className="lede mt-4">
          Add a photo and we’ll find it, or pick it yourself. Skin tone counts most when we match you with artists.
        </p>
      </header>
      <Suspense fallback={<FinderSkeleton />}>
        <Finder searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}

async function Finder({ searchParams }: { searchParams: PageProps<"/skin-tone">["searchParams"] }) {
  const sp = await searchParams;
  const user = await getCurrentUser();
  const profile = user ? await getFaceProfile(user.id, profileSide(user)) : undefined;
  // "Find my shade" for a learner who has a face profile: where their shade is. The finder is still theirs to use from
  // there ("Check my shade with a photo"), or from any link that carries shades.
  if (profile && profileSide(user!) === "learner" && sp.check !== "1" && !sp.depth) redirect("/profile");
  // Shades someone has saved open the page already found; shades in the address (a link, or a choice here) win.
  const saved = profile ? toShades(profile.skin_depth, profile.skin_depth_2) : null;
  const shades = parseShades(sp.depth) ?? saved;
  const account: FinderAccount = !user ? "guest" : profile ? "profile" : profileSide(user) === "artist" ? "artist-setup" : "learner-setup";
  return (
    <>
      <SkinToneFinder shades={shades} saved={saved} account={account} />
      {shades && (!user || user.learns) && <MoreThanShade shades={shades} matched={account === "profile"} />}
    </>
  );
}

/**
 * Shade is one of the things matching reads. For a learner, the way on to the rest: their matches if they have a face
 * profile, otherwise the full match, carrying the shades they chose here.
 */
function MoreThanShade({ shades, matched }: { shades: number[]; matched: boolean }) {
  return (
    <div className="sf-more">
      <div className="max-w-[38rem]">
        <h2 className="display display-3 text-ink">Your shade is just the start</h2>
        <p className="mt-2 text-body text-ink-2">
          Matching also reads your eyelids, eye shape, face shape, lips, brows and more.
        </p>
      </div>
      {matched ? (
        <Link href="/matches" className="btn btn-primary w-full shrink-0 sm:w-auto">
          See my matches
        </Link>
      ) : (
        <Link href={`/start?${shadesQuery(shades)}`} className="btn btn-primary w-full shrink-0 sm:w-auto">
          Find my matches
        </Link>
      )}
    </div>
  );
}

function FinderSkeleton() {
  return (
    <div className="sf mt-10 md:mt-12" aria-busy="true" aria-label="Loading">
      <div className="sf-panes">
        <div className="sf-photo animate-pulse" />
        <div className="sf-shades flex flex-col gap-4">
          <div className="h-6 w-36 animate-pulse rounded-full bg-blush-100" />
          <div className="h-40 animate-pulse rounded-[18px] bg-blush-100" />
        </div>
      </div>
    </div>
  );
}
