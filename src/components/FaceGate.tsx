import Link from "next/link";
import { Face, Lock } from "./icons";
import { HeroCtaWatch } from "./HeroCtaWatch";

/**
 * What an artist's page or a look's page shows someone without a face photo (lib/face-gate.ts), on the same address:
 * the artist's name or the look's title, so the link still makes sense, and the way into the selfie step, which brings
 * them back here once their photo is saved. Nothing else of the page: no photos, prices or details. One card in the
 * middle of the page, and its button is the page's one main action: the header's "Find my matches" steps back while
 * it shows (HeroCtaWatch), as both lead to the same step.
 */
export function FaceGate({
  kind,
  heading,
  path,
  signedIn,
  teachesOnly = false,
}: {
  kind: "artist" | "look";
  heading: string;
  path: string;
  signedIn: boolean;
  /**
   * Someone who only teaches: artists' pages and looks are for learners (the user, 2026-12-18: artist-only accounts don't
   * see other artists' pages). They already have their photo, so they're asked to add learning, which uses it.
   */
  teachesOnly?: boolean;
}) {
  const back = encodeURIComponent(path);
  return (
    <div className="container-page pt-8 pb-12 md:pt-16 md:pb-20">
      <div className="card mx-auto flex max-w-[44rem] flex-col items-center px-6 py-10 text-center md:px-14 md:py-14">
        <span aria-hidden className="mb-5 flex size-14 items-center justify-center rounded-full bg-blush-100 text-rose-700">
          <Face className="size-7" />
        </span>
        <p className="s-label s-label-peach mb-4">{teachesOnly ? "For learners" : "Face photo first"}</p>
        <h1 className="display display-2 text-balance text-ink">{heading}</h1>
        <p className="lede mt-4 max-w-[34rem]">
          {teachesOnly
            ? kind === "artist"
              ? `Artists’ pages are for learners. Start learning with your account, using the photo you already took, and we’ll show you ${heading}’s looks and how well you match.`
              : "Looks are for learners. Start learning with your account, using the photo you already took, and we’ll show you this look and how well you match its artist."
            : kind === "artist"
              ? `Add your face photo, and we’ll show you ${heading}’s looks and how well you match.`
              : "Add your face photo, and we’ll show you this look and how well you match its artist."}
        </p>
        <div className="mt-8 flex w-full flex-col justify-center gap-3 sm:w-auto sm:flex-row">
          <Link id="hero-cta" href={teachesOnly ? `/learn?next=${back}` : `/start?next=${back}`} className="btn btn-primary">
            {teachesOnly ? "Start learning" : "Add my face photo"}
          </Link>
          {!signedIn && (
            <Link href={`/login?next=${back}`} className="btn btn-secondary">
              Log in
            </Link>
          )}
        </div>
        <p className="mt-6 flex max-w-[30rem] items-start gap-2 text-left text-small text-ink-2">
          <Lock className="mt-0.5 size-4 shrink-0 text-rose-700" />
          Your photo stays private: artists and other learners never see it.
        </p>
      </div>
      <HeroCtaWatch target="hero-cta" />
    </div>
  );
}
