import Link from "next/link";
import { Suspense } from "react";
import { openedByApp, requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { getFaceProfile, pickedArtists, toMatchProfile } from "@/lib/queries";
import { EmptyState, PageSkeleton } from "@/components/ui";
import { MatchCard } from "@/components/MatchCard";
import { PickedList } from "@/components/PickedList";
import { InstallApp } from "@/components/InstallApp";

export const metadata = { title: "Saved artists" };

async function Saved({ searchParams }: { searchParams: PageProps<"/saved">["searchParams"] }) {
  const user = await requireUser(["learner"], "/saved");
  // Opened from the iPhone app: the person is in the app already, so no offer to add the site to the home screen.
  const inApp = await openedByApp();
  const view = (await searchParams).view === "passed" ? "passed" : "saved";
  const profile = await getFaceProfile(user.id, "learner");
  const artists = await pickedArtists(profile ? toMatchProfile(profile) : null, user.id, view);
  const owned = new Map(
    (await all<{ expert_id: string; n: number }>(
      "SELECT l.expert_id, COUNT(*) AS n FROM purchases p JOIN looks l ON l.id = p.look_id WHERE p.user_id = ? GROUP BY l.expert_id",
      user.id,
    )).map((r) => [r.expert_id, r.n]),
  );

  return (
    <div className="container-page pt-8 md:pt-14">
      <header className="max-w-[760px]">
        <h1 tabIndex={-1} className="display display-2 text-ink">
          {view === "saved" ? "Your saved artists" : "Artists you passed on"}
        </h1>
        <p className="lede mt-4">
          {view === "saved"
            ? `Your makeup crushes${profile ? ", closest match first" : ""}. Open one to see their looks.`
            : "Swiped too fast? Save them here."}
        </p>
      </header>

      <nav aria-label="Saved and passed artists" className="mt-8 inline-flex rounded-full bg-blush-100 p-1">
        <Link href="/saved" aria-current={view === "saved" ? "page" : undefined} className="segment">
          Saved
        </Link>
        <Link href="/saved?view=passed" aria-current={view === "passed" ? "page" : undefined} className="segment">
          Passed
        </Link>
      </nav>

      <div className="mt-8 md:mt-10">
        {/* One list a view: Saved and Passed are the same page, so without the key they'd share one list's state. */}
        <PickedList
          key={view}
          view={view}
          items={artists.map((m) => ({ id: m.id, name: m.name, card: <MatchCard m={m} owned={owned.get(m.id) ?? 0} scored={!!profile} from={view} /> }))}
          empty={
            view === "saved" ? (
              <EmptyState
                title="Nothing saved yet"
                body="Swipe right on someone you like and they’ll wait here."
                action={{ href: "/matches", label: "Start swiping" }}
              />
            ) : (
              <EmptyState
                title="You haven’t passed on anyone"
                body="Artists you pass on are kept here, so you can change your mind later."
                action={{ href: "/matches", label: "Go to my matches" }}
              />
            )
          }
        />
      </div>

      {!inApp && <InstallApp className="mt-16" />}
    </div>
  );
}

export default function SavedPage(props: PageProps<"/saved">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Saved searchParams={props.searchParams} />
    </Suspense>
  );
}
