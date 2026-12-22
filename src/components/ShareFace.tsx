import Link from "next/link";
import { shareFacePhoto } from "@/app/actions/sides";
import { faceShareText } from "@/lib/legal";
import { mediaUrl, photoSrcSet } from "@/lib/media";
import type { Side } from "@/lib/sides";

/**
 * /studio/onboarding and /start for someone adding their second profile who already has a face photo: everyone has one
 * photo, however many profiles they have (the user, 2026-12-14: "only one picture will be taken whether they have 1 or 2
 * profiles"). They agree to how it's used for the new profile and carry on; a new photo instead replaces it on both.
 */
export function ShareFace({ to, photo, next = null }: { to: Side; photo: string | null; next?: string | null }) {
  const from = to === "artist" ? "learner" : "artist";
  const src = mediaUrl(photo);
  return (
    <div className="container-page py-12 md:py-20">
      <div className="mx-auto w-full max-w-[600px]">
        <h1 className="display display-2 text-ink">{to === "artist" ? "Your face photo, for teaching too" : "Your face photo, for learning too"}</h1>
        <p className="lede mt-4">
          {to === "artist"
            ? "The photo you took as a learner can match you with learners as well. There’s nothing to take again: just agree to how it’s used."
            : "The photo you took as an artist can find your matches as well. There’s nothing to take again: just agree to how it’s used."}
        </p>
        {src && (
          <figure className="mt-8 flex items-center gap-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} srcSet={photoSrcSet(src)} sizes="96px" alt="Your face photo" className="aspect-[3/4] w-24 shrink-0 rounded-[12px] bg-blush-100 object-cover" />
            <figcaption className="text-small text-ink-2">Your face photo, from your {from} profile. {to === "artist" ? "Learners and other artists" : "Artists and other learners"} never see it.</figcaption>
          </figure>
        )}
        <form action={shareFacePhoto.bind(null, to)} className="mt-8">
          {/* Sent from a page that needs a face photo first (components/FaceGate.tsx): back there after. */}
          {next ? <input type="hidden" name="next" value={next} /> : null}
          <div className="card p-4 md:p-5">
            <label className="flex cursor-pointer items-start gap-3">
              <input type="checkbox" name="consent" value="yes" required className="mt-1 size-5 shrink-0 accent-[var(--berry)]" />
              <span className="text-small">{faceShareText(to === "artist" ? "expert" : "learner")}</span>
            </label>
            <p className="mt-3 ml-8 text-label">
              <Link href="/privacy#biometric-data" target="_blank" className="link">
                How we handle face data<span className="sr-only"> (opens in a new tab)</span>
              </Link>
            </p>
          </div>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <button className="btn btn-primary">{to === "artist" || next ? "Use my photo and continue" : "Use my photo and see my matches"}</button>
            <Link
              href={to === "artist" ? "/studio/onboarding?retake=1" : `/start?retake=1${next ? `&next=${encodeURIComponent(next)}` : ""}`}
              className="btn btn-secondary"
            >
              Take a new photo instead
            </Link>
          </div>
          <p className="mt-4 text-small text-ink-2">A new photo replaces the one on your {from} profile too, so you always have just one.</p>
        </form>
      </div>
    </div>
  );
}
