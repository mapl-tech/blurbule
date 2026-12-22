import Link from "next/link";
import { Suspense } from "react";
import { requireArtist } from "@/lib/artist-gate";
import { one, parseJson } from "@/lib/db";
import { STYLE_TAGS } from "@/lib/queries";
import { hasArtistProfile } from "@/lib/studio";
import { ExpertProfileForm } from "@/components/StudioForms";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Your artist profile" };

async function Profile({ searchParams }: { searchParams: PageProps<"/studio/profile">["searchParams"] }) {
  const user = await requireArtist("/studio/profile");
  const sp = await searchParams;
  const p = (await one<{ bio: string; years_experience: number; specialties: string }>(
    "SELECT bio, years_experience, specialties FROM expert_profiles WHERE user_id = ?",
    user.id,
  ))!;
  return (
    <div className="container-page max-w-[760px] pt-8 md:pt-14">
      {sp.welcome && (
        <p className="notice notice-success mb-8" role="status">
          Face profile saved. Now tell learners who’s behind the brush.
        </p>
      )}
      <header>
        <h1 className="display display-2 text-ink">Your artist profile</h1>
        {/* Finger-sized targets on a phone (44px tall), as the dashboard's links (design review, 2026-12-19). */}
        <p className="mt-2 flex flex-wrap gap-x-6 text-base">
          <Link href={`/experts/${user.id}`} className="link inline-flex min-h-11 items-center">
            See your profile as learners do
          </Link>
          <Link href="/studio/onboarding?retake=1" className="link inline-flex min-h-11 items-center">
            Update your face profile
          </Link>
        </p>
      </header>
      <div className="mt-10 border-t border-line pt-8 md:pt-10">
        <ExpertProfileForm firstName={user.display_name} bio={p.bio} years={await hasArtistProfile(user.id) ? p.years_experience : null} specialties={parseJson(p.specialties, [])} tags={STYLE_TAGS} />
      </div>
      {sp.welcome && (
        <p className="mt-8 text-small text-ink-2">
          Next,{" "}
          <Link href="/studio/looks" className="link">
            create your first look
          </Link>
          .
        </p>
      )}
    </div>
  );
}

export default function ProfilePage(props: PageProps<"/studio/profile">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Profile searchParams={props.searchParams} />
    </Suspense>
  );
}
