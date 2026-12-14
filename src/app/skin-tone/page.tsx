import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { parseShades, shadesQuery, toShades } from "@/lib/face";
import { getCurrentUser, profileSide } from "@/lib/auth";
import { getFaceProfile } from "@/lib/queries";
import { SkinToneFinder, type FinderAccount } from "@/components/SkinToneFinder";

export const metadata = { title: "Find your skin tone" };

export default function SkinTonePage(props: PageProps<"/skin-tone">) {
  return (
    <div className="container-page pt-8 pb-16 md:pt-14 md:pb-24">
      <header className="max-w-[44rem]">
        <h1 className="display display-2 text-ink">
          What&apos;s <span className="grad-words">your shade</span>?
        </h1>
        <p className="lede mt-4">
          Add a photo and we&apos;ll find it, or pick it yourself. Skin tone counts most when we match you with artists.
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
    <div className="mt-16 flex flex-col items-start gap-5 border-t border-line pt-10 md:mt-20 md:flex-row md:items-end md:justify-between md:gap-12 md:pt-12">
      <div className="max-w-[38rem]">
        <h2 className="display display-3 text-ink">Your shade is just the start</h2>
        <p className="mt-3 text-body text-ink-2">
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
    <div className="mt-10 grid gap-12 md:mt-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,25rem)] lg:gap-14" aria-busy="true" aria-label="Loading">
      <div className="min-h-[340px] animate-pulse rounded-[16px] bg-blush-100" />
      <div className="flex flex-col gap-4">
        <div className="h-5 w-32 animate-pulse rounded bg-blush-100" />
        <div className="h-48 animate-pulse rounded-[14px] bg-blush-100" />
      </div>
    </div>
  );
}
