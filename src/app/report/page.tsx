import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { openReportBy, reportTarget } from "@/lib/moderation";
import { ReportForm } from "@/components/ReportForm";
import { BackLink, PageSkeleton } from "@/components/ui";

export const metadata = { title: "Report", robots: { index: false } };

const whenReported = (iso: string, timezone: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "long", day: "numeric" }).format(new Date(iso));

/** Reporting a look (/report?look=…) or an artist (/report?artist=…) to our team (lib/moderation.ts). */
async function Report({ searchParams }: { searchParams: PageProps<"/report">["searchParams"] }) {
  const sp = await searchParams;
  const q = { look: typeof sp.look === "string" ? sp.look : undefined, artist: typeof sp.artist === "string" ? sp.artist : undefined };
  const user = await requireUser(undefined, `/report?${q.look ? `look=${encodeURIComponent(q.look)}` : `artist=${encodeURIComponent(q.artist ?? "")}`}`);
  const target = await reportTarget(user.id, q);
  if (!target) notFound();
  const own = target.artistId === user.id;
  const back = target.kind === "look" ? { href: `/looks/${target.lookId}`, label: "Back to the look" } : { href: `/experts/${target.artistId}`, label: `Back to ${target.artistName}’s page` };
  const already = own ? undefined : await openReportBy(user.id, target);

  return (
    <div className="container-page max-w-[760px] pt-6 pb-6 md:pt-10">
      <BackLink href={back.href}>{target.kind === "look" ? target.title : target.artistName}</BackLink>
      <h1 className="display display-2 text-ink">{target.kind === "look" ? "Report this look" : `Report ${target.artistName}`}</h1>
      <p className="lede mt-4 max-w-[36rem]">
        {target.kind === "look"
          ? `“${target.title}” by ${target.artistName}. Tell us what’s wrong and our team will look into it.`
          : `Tell us what’s wrong with ${target.artistName}’s page, its photos or words, and our team will look into it.`}{" "}
        It stays between you and us.
      </p>
      {/* An artist's page is reported for what's on it (the user, 2026-12-17): what happened in a tutorial or a live
          session is reported from there, with the tutorial or session it was in (components/LearnerCheckSection.tsx). */}
      {target.kind === "artist" && (
        <p className="mt-3 max-w-[36rem] text-small text-ink-2">
          Something about a tutorial you bought or a live session you had? Tell us from that tutorial’s or session’s page,
          or write to us on our{" "}
          <Link href="/contact" className="link font-semibold">
            Contact us page
          </Link>
          .
        </p>
      )}
      <div className="mt-10 border-t border-line pt-8 md:pt-10">
        {own ? (
          <p className="notice notice-info">{target.kind === "look" ? "This is your own look, so you can’t report it." : "This is your own page, so you can’t report it."}</p>
        ) : already ? (
          <p className="notice notice-info" role="status">
            You reported this on {whenReported(already.created_at, user.timezone)}. Our team will look into it.
          </p>
        ) : (
          <ReportForm kind={target.kind} look={q.look} artist={q.look ? undefined : q.artist} backHref={back.href} backLabel={back.label} />
        )}
      </div>
    </div>
  );
}

export default function ReportPage(props: PageProps<"/report">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Report searchParams={props.searchParams} />
    </Suspense>
  );
}
