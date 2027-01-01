import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { profileSide, requireUser } from "@/lib/auth";
import { parseJson } from "@/lib/db";
import { toShades } from "@/lib/face";
import { getFaceProfile } from "@/lib/queries";
import { mediaUrl, photoSrcSet } from "@/lib/media";
import { deleteFaceData } from "@/app/actions/profile";
import { CONFIRM_LINK_MINUTES, faceDeleteDetail } from "@/lib/confirmations";
import { CONTACT_EMAIL } from "@/lib/contact";
import { FaceDetailsForm } from "@/components/FaceDetailsForm";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Face profile" };

async function Profile({ searchParams }: { searchParams: PageProps<"/profile">["searchParams"] }) {
  const user = await requireUser(undefined, "/profile");
  // Deleting waits for the link we email them (lib/confirmations.ts): where it went, or why it didn't.
  const { link } = await searchParams;
  // Their face: one photo and one set of answers, which both profiles share for someone on both (lib/queries.ts).
  const side = profileSide(user);
  const p = await getFaceProfile(user.id, side);
  if (!p) redirect(side === "artist" ? "/studio/onboarding" : "/start");
  // One photo, straight on. Side photos taken before that are shown until it's retaken, so nothing kept is hidden.
  const shots = (
    [
      ["Front", p.photo_front],
      ["Left side", p.photo_left],
      ["Right side", p.photo_right],
    ] as const
  ).flatMap(([label, id]) => (id ? [{ label, id }] : []));
  const many = shots.length > 1;
  return (
    <div className="container-page flex max-w-[820px] flex-col gap-12 pt-8 md:pt-14">
      <header>
        <h1 className="display display-2 text-ink">Your face profile</h1>
        <p className="lede mt-4">
          What your matches are made of.{" "}
          {side === "artist"
            ? `${many ? "These photos are" : "This photo is"} only for matching: learners never see ${many ? "them" : "it"}.`
            : user.teaches
              ? `${many ? "These photos are" : "This photo is"} private to you, and both your learner and artist profiles use ${many ? "them" : "it"}.`
              : `Your ${many ? "photos are" : "photo is"} private to you.`}
        </p>
        {/* Moved here from the Artist profile page once Face profile was in the artist menu (the user, 2026-12-31: "move
            'update your face profile' from artist profile to face profile"). Finger-sized on a phone, as there. */}
        <p className="mt-2 text-base">
          <Link href={side === "artist" ? "/studio/onboarding?retake=1" : "/start?retake=1"} className="link inline-flex min-h-11 items-center">
            Update your face profile
          </Link>
        </p>
      </header>
      <section aria-labelledby="photos-h">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 id="photos-h" className="display display-4 text-ink">
            {many ? "Photos" : "Photo"}
          </h2>
          <Link href={side === "artist" ? "/studio/onboarding?retake=1" : "/start?retake=1"} className="btn btn-secondary btn-sm">
            Retake photo
          </Link>
        </div>
        <ul role="list" className="grid max-w-[560px] grid-cols-3 gap-3">
          {shots.map(({ label, id }) => (
            <li key={label}>
              <figure>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={mediaUrl(id)!}
                  srcSet={photoSrcSet(mediaUrl(id))}
                  sizes="(min-width: 600px) 180px, 30vw"
                  alt={many ? `Your ${label.toLowerCase()} photo` : "Your photo"}
                  className="aspect-[3/4] w-full rounded-[12px] bg-blush-100 object-cover"
                />
                {many && <figcaption className="mt-2 text-label font-semibold text-ink">{label}</figcaption>}
              </figure>
            </li>
          ))}
        </ul>
      </section>
      {/* On phones the questions' own cards sit straight on the page, as in the face-profile steps: inside this card too
          they'd be too narrow for their names. */}
      <section className="card p-6 max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent max-sm:p-0 md:p-8" aria-labelledby="details-h">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h2 id="details-h" className="display display-4 text-ink">
            Skin and features
          </h2>
          <Link href="/skin-tone?check=1" className="link inline-flex min-h-11 items-center text-small">
            Check my shade with a photo
          </Link>
        </div>
        <FaceDetailsForm
          initial={{
            shades: toShades(p.skin_depth, p.skin_depth_2),
            undertone: p.undertone,
            skinType: p.skin_type,
            features: parseJson(p.features, {}),
            detected: parseJson(p.detected, {}),
          }}
        />
      </section>
      <section id="delete" className="scroll-mt-24 border-t border-line pt-8" aria-labelledby="del-h">
        <h2 id="del-h" className="text-title font-semibold text-ink">
          Delete my face data
        </h2>
        <p className="mt-2 mb-5 max-w-[40rem] text-small text-ink-2">{faceDeleteDetail(user, many)}</p>
        {link === "sent" && (
          <p className="notice notice-success mb-5" role="status">
            Almost done: open the link we sent to {user.email} within {CONFIRM_LINK_MINUTES} minutes and press “Delete my face data”. Until then, nothing is
            deleted.
          </p>
        )}
        {link === "failed" && (
          <p className="notice notice-error mb-5" role="alert">
            The email didn’t go through just now, so nothing has changed. Try again in a few minutes, or write to us at {CONTACT_EMAIL} if it keeps happening.
          </p>
        )}
        {link === "limit" && (
          <p className="notice notice-error mb-5" role="alert">
            We’ve sent you three links in the last hour. Check your spam folder, or try again later.
          </p>
        )}
        <form action={deleteFaceData} className="flex flex-col items-start gap-5">
          <label className="-my-2.5 flex cursor-pointer gap-3 py-2.5 text-small text-ink">
            <input type="checkbox" name="confirm" value="yes" required className="mt-0.5 size-5 shrink-0 accent-[var(--danger)]" />
            I understand this can’t be undone.
          </label>
          <button className="btn btn-danger">Delete face data</button>
        </form>
      </section>
    </div>
  );
}

export default function ProfilePage(props: PageProps<"/profile">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Profile searchParams={props.searchParams} />
    </Suspense>
  );
}
