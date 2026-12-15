import Link from "next/link";
import { Lock } from "./icons";

/**
 * What an artist's page or a look's page shows someone without a face photo (lib/face-gate.ts), on the same address:
 * the artist's name or the look's title, so the link still makes sense, and the way into the selfie step, which brings
 * them back here once their photo is saved. Nothing else of the page: no photos, prices or details.
 */
export function FaceGate({ kind, heading, path, signedIn }: { kind: "artist" | "look"; heading: string; path: string; signedIn: boolean }) {
  const back = encodeURIComponent(path);
  return (
    <div className="container-page pt-10 pb-12 md:pt-16">
      <div className="max-w-[640px]">
        <p className="s-label s-label-peach mb-4">Face photo first</p>
        <h1 className="display display-2 text-balance text-ink">{heading}</h1>
        <p className="lede mt-4">
          {kind === "artist"
            ? `Add your face photo, and we’ll show you ${heading}’s looks and how well you match.`
            : "Add your face photo, and we’ll show you this look and how well you match its artist."}
        </p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <Link href={`/start?next=${back}`} className="btn btn-primary">
            Add my face photo
          </Link>
          {!signedIn && (
            <Link href={`/login?next=${back}`} className="btn btn-secondary">
              Log in
            </Link>
          )}
        </div>
        <p className="mt-6 flex items-start gap-2 text-small text-ink-2">
          <Lock className="mt-0.5 size-4 text-rose-700" />
          Your photo stays private: artists and other learners never see it.
        </p>
      </div>
    </div>
  );
}
