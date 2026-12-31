import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { filterCounts, heardAboutCounts, peopleList, peopleStats, PEOPLE_FILTERS, type ArtistRow, type LearnerRow, type PeopleSide } from "@/lib/admin-people";
import { formatUsd } from "@/lib/money";
import { heardAboutLabel } from "@/lib/heard-about";
import { adminZone, formatInZone } from "@/lib/zones";
import { PageSkeleton } from "@/components/ui";
import { PageIntro, Pills, SearchBox, Segmented, Stats } from "@/components/admin/Dash";

export const metadata = { title: "Admin: People" };

/** "Dec 12, 2026" in our team's zone, or a dash. */
const day = (iso: string | null, tz: string) => (iso ? formatInZone(iso, tz, { month: "short", day: "numeric", year: "numeric" }) : "–");

/**
 * A short state for the row: deleted (and when), hidden from learners (since when, and why: the user, 2026-12-13, "hidden
 * artists should be indicated under 'artists' under 'people'"), email not confirmed, or active.
 */
function State({ r, tz, hidden }: { r: LearnerRow | ArtistRow; tz: string; hidden?: boolean }) {
  if (!r.on_side) {
    return <span className="chip bg-paper-2 text-ink-2">{r.left_at ? `Deleted ${day(r.left_at, tz)}` : "Deleted (date not recorded)"}</span>;
  }
  if (hidden) {
    const a = r as ArtistRow;
    return (
      <span className="inline-flex flex-col items-start gap-1">
        <span className="chip bg-danger-soft text-danger">Hidden</span>
        <span className="text-tag text-ink-2">
          From learners since {day(a.hidden_at, tz)},{" "}
          {a.hidden_missed ? "after missing a session" : a.hidden_note?.startsWith("Account suspended:") ? "while their account is suspended" : a.hidden_note ? "after a report" : "by our team"}
        </span>
      </span>
    );
  }
  if (!r.email_verified_at) return <span className="chip bg-amber-soft text-ink">Email not confirmed</span>;
  return <span className="chip bg-sage-soft text-ink">Active</span>;
}

/** Name and email, linked to their file; a deleted account says so. */
function Who({ r, side }: { r: LearnerRow | ArtistRow; side: PeopleSide }) {
  return (
    <>
      <Link href={`/admin/people/${r.id}?side=${side}`} className="font-semibold text-ink underline decoration-rose-700/40 underline-offset-4 hover:decoration-rose-700">
        {r.deleted ? "Deleted account" : r.name}
      </Link>
      <span className="block text-tag break-all text-ink-2">{r.deleted ? `Account ${r.id.slice(0, 8)}` : r.email}</span>
    </>
  );
}

async function AdminPeople({ searchParams }: { searchParams: PageProps<"/admin/people">["searchParams"] }) {
  const me = await requireUser(["admin"], "/admin/people");
  const tz = adminZone(me.timezone);
  const sp = await searchParams;
  const side: PeopleSide = sp.side === "artist" ? "artist" : "learner";
  const filters = PEOPLE_FILTERS[side];
  // It opens on the first filter, Current, which is left out of addresses.
  const first = filters[0].key;
  const filter = filters.some((f) => f.key === sp.show) ? String(sp.show) : first;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const rows = await peopleList(side, filter, q);
  const counts = await filterCounts(side);
  const heard = await heardAboutCounts(side);
  const href = (o: { side?: PeopleSide; show?: string; q?: string }) => {
    const p = new URLSearchParams();
    const s = o.side ?? side;
    if (s === "artist") p.set("side", "artist");
    const show = o.show ?? (o.side ? first : filter);
    if (show !== first) p.set("show", show);
    const query = o.q ?? (o.side ? "" : q);
    if (query) p.set("q", query);
    const str = p.toString();
    return `/admin/people${str ? `?${str}` : ""}`;
  };

  const stats = await (
    side === "learner"
      ? (async () => {
          const s = await peopleStats("learner") as Awaited<ReturnType<typeof peopleStats>> & { active: number; buyers: number; spent: number };
          return [
            { label: "Learners", value: String(s.total), note: `${s.fresh} new in the last 30 days` },
            { label: "Visited in 30 days", value: String(s.active), note: s.total ? `${Math.round((s.active / s.total) * 100)}% of learners` : "No learners yet" },
            { label: "Have bought", value: String(s.buyers), note: `${formatUsd(s.spent)} spent, after refunds` },
            { label: "Deleted", value: String(s.deleted), note: "learner profiles or whole accounts" },
          ];
        })()
      : (async () => {
          const s = await peopleStats("artist") as Awaited<ReturnType<typeof peopleStats>> & { teaching: number; sellers: number; tutorial_cents: number; live_cents: number };
          return [
            { label: "Artists", value: String(s.total), note: `${s.fresh} new in the last 30 days` },
            { label: "Teaching", value: String(s.teaching), note: "with a tutorial or live session up" },
            { label: "Have sold", value: String(s.sellers), note: `${formatUsd(s.tutorial_cents)} in tutorials, ${formatUsd(s.live_cents)} in live sessions` },
            { label: "Deleted", value: String(s.deleted), note: "artist profiles or whole accounts" },
          ];
        })()
  );

  return (
    <div className="container-page pt-8">
      <PageIntro
        title="People"
        aside={
          <SearchBox
            action="/admin/people"
            q={q}
            keep={{ ...(side === "artist" ? { side } : {}), ...(filter !== first ? { show: filter } : {}) }}
            clearHref={href({ q: "" })}
            label="Find someone"
            placeholder="Name, email or account number"
          />
        }
      >
        Everyone who has signed up, opening on current accounts: deleted ones are under Deleted. Switch between learners and artists, filter or search, then open anyone for their full file: what they bought, uploaded, sold and booked.
        An artist hidden from learners, after missing a session, after a report or while suspended, is marked Hidden: open their file to show them again.
      </PageIntro>

      <div className="mt-6">
        <Segmented
          label="Learners or artists"
          items={[
            { label: "Learners", href: href({ side: "learner" }), current: side === "learner" },
            { label: "Artists", href: href({ side: "artist" }), current: side === "artist" },
          ]}
        />
      </div>

      <Stats label={side === "learner" ? "Learners in figures" : "Artists in figures"} items={stats} />

      {/* "How did you hear about us?" at sign-up (the user, 2026-12-30), counted by answer, most first. */}
      {heard.length > 0 && (
        <section aria-labelledby="heard-h" className="card mt-4 p-5">
          <h2 id="heard-h" className="text-title font-semibold text-ink">
            How {side === "learner" ? "learners" : "artists"} heard about us
          </h2>
          <ul role="list" className="mt-3 flex flex-wrap gap-2">
            {heard.map((h) => (
              <li key={h.heard_about ?? "none"} className="chip bg-paper-2 text-ink">
                {heardAboutLabel(h.heard_about) ?? "Didn’t say"}: <span className="font-semibold">{Number(h.n)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mt-8">
        <Pills label={`Show ${side === "learner" ? "learners" : "artists"}`} items={filters.map((f) => ({ label: f.label, count: counts[f.key], href: href({ show: f.key }), current: f.key === filter }))} />
      </div>

      {q && (
        <p role="status" className="mt-3 text-small text-ink-2">
          {rows.length === 0 ? "Nobody" : `${rows.length} ${rows.length === 1 ? "person" : "people"}`} matching “{q}”.
        </p>
      )}

      {rows.length === 0 ? (
        <p className="card mt-4 p-6 text-ink-2">
          {q ? "Nobody matches that search. Try part of a name or an email address." : `No ${side === "learner" ? "learners" : "artists"} here yet.`}
          {/* A deleted account isn't under Current. */}
          {q && filter === first && (
            <>
              {" "}
              <Link href={href({ show: "all" })} className="link font-semibold">
                Search everyone
              </Link>
              , deleted accounts too.
            </>
          )}
        </p>
      ) : side === "learner" ? (
        <LearnerTable rows={rows as LearnerRow[]} tz={tz} />
      ) : (
        <ArtistTable rows={rows as ArtistRow[]} tz={tz} />
      )}
    </div>
  );
}

function LearnerTable({ rows, tz }: { rows: LearnerRow[]; tz: string }) {
  // The user, 2026-12-13: "include Live sessions booked and held in separate columns" (lib/admin-people.ts says which count).
  const liveWords = (r: LearnerRow) =>
    r.live_booked
      ? `${r.live_booked} booked${r.live_coming ? ` (${r.live_coming} coming up)` : ""}, ${r.live_held} held${r.live_recorded ? ` (${r.live_recorded} recorded for them)` : ""}`
      : "none booked";
  const th = "px-4 font-semibold whitespace-nowrap";
  return (
    <>
      {/* Phones get one block per learner; wider screens get the table. Both carry the same facts. */}
      <ul role="list" className="card mt-4 divide-y divide-line lg:hidden">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-col gap-2 p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Who r={r} side="learner" />
              </div>
              <State r={r} tz={tz} />
            </div>
            <p className="text-small text-ink-2">
              Signed up {day(r.joined, tz)}, last visit {day(r.last_seen_at, tz)}
            </p>
            <p className="text-small text-ink-2">
              {r.bought} tutorial{r.bought === 1 ? "" : "s"} bought, {formatUsd(r.spent)} spent
              {r.on_side && !r.face ? ", no face photo" : ""}
            </p>
            <p className="text-small text-ink-2">Live sessions: {liveWords(r)}</p>
          </li>
        ))}
      </ul>
      <div className="relative card mt-4 hidden overflow-x-auto lg:block">
        <table className="w-full text-small">
          <colgroup span={4} />
          <colgroup span={2} />
          <colgroup span={2} />
          <thead className="border-b border-line text-left align-bottom text-label text-ink-2">
            <tr>
              <th scope="col" rowSpan={2} className="py-3 pr-4 pl-5 font-semibold whitespace-nowrap">Learner</th>
              <th scope="col" rowSpan={2} className={`py-3 ${th}`}>Signed up</th>
              <th scope="col" rowSpan={2} className={`py-3 ${th}`}>Last visit</th>
              <th scope="col" rowSpan={2} className={`py-3 ${th}`}>Tutorials bought</th>
              {/* Booked and Held sit under the name, underlined across both, as on the artists list. */}
              <th scope="colgroup" colSpan={2} className={`pt-3 ${th}`}>
                <span className="block border-b border-line pb-1.5">Live sessions</span>
              </th>
              <th scope="col" rowSpan={2} className={`py-3 ${th}`}>Spent</th>
              <th scope="col" rowSpan={2} className="py-3 pr-5 pl-4 font-semibold whitespace-nowrap">Status</th>
            </tr>
            <tr>
              <th scope="col" className={`pt-1.5 pb-3 ${th}`}>Booked</th>
              <th scope="col" className={`pt-1.5 pb-3 ${th}`}>Held</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-line align-top last:border-0">
                <td className="py-3.5 pr-4 pl-5">
                  <Who r={r} side="learner" />
                </td>
                <td className="py-3.5 px-4 whitespace-nowrap">{day(r.joined, tz)}</td>
                <td className="py-3.5 px-4 whitespace-nowrap">{day(r.last_seen_at, tz)}</td>
                <td className="py-3.5 px-4 tabular-nums">{r.bought}</td>
                <td className="py-3.5 px-4 tabular-nums">
                  {r.live_booked}
                  {r.live_coming > 0 && <span className="block text-tag whitespace-nowrap text-ink-2">{r.live_coming} coming up</span>}
                </td>
                <td className="py-3.5 px-4 tabular-nums">
                  {r.live_held}
                  {r.live_recorded > 0 && <span className="block text-tag whitespace-nowrap text-ink-2">{r.live_recorded} recorded for them</span>}
                </td>
                <td className="py-3.5 px-4 font-semibold tabular-nums">{formatUsd(r.spent)}</td>
                <td className="py-3.5 pr-5 pl-4">
                  <State r={r} tz={tz} />
                  {/* Everyone takes one to sign up, so only the exceptions are shown: left before the photo step, or ours deleted it. */}
                  {!!r.on_side && !r.face && <span className="mt-1 block text-tag text-ink-2">No face photo</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 max-w-3xl text-tag text-ink-2">
        Booked counts live sessions the artist confirmed, including ones cancelled or missed later. Requests still waiting for an artist aren’t
        counted. Held counts the ones that went ahead, including those recorded for a learner who wasn’t there.
      </p>
    </>
  );
}

/**
 * What an artist has put up to pay and be paid: the card fees they owe are charged to, and the account Wise sends their
 * pay to. Learners save no card yet: they enter one at checkout each time.
 */
function PayMethods({ r }: { r: ArtistRow }) {
  if (!r.on_side) return <span className="text-small text-ink-3">–</span>;
  return (
    <span className="flex flex-col text-small whitespace-nowrap">
      <span className={r.card_last4 ? "text-ink" : "text-ink-3"}>{r.card_last4 ? `Card: ${r.card_brand ?? "card"} ending ${r.card_last4}` : "No card saved"}</span>
      <span className={r.payout_last4 ? (r.payout_problem ? "text-danger" : "text-ink") : "text-ink-3"}>
        {r.payout_last4
          ? `Paid to: ${r.payout_method === "wise" ? "Wise" : r.payout_method === "local" ? `${r.payout_currency ?? ""} bank` : "bank"} ending ${r.payout_last4}${r.payout_problem ? ", needs new details" : ""}`
          : "No payout account"}
      </span>
    </span>
  );
}

/** What one kind sold for, at the artist's prices, over how many sales; a dash while nothing has sold. */
function Sold({ n, cents, unit }: { n: number; cents: number; unit: string }) {
  if (!n) return <span className="text-ink-3">–</span>;
  return (
    <>
      <span className="font-semibold">{formatUsd(cents)}</span>
      <span className="block text-tag text-ink-2">
        {n} {unit}
        {n === 1 ? "" : "s"}
      </span>
    </>
  );
}

const draftWords = (n: number) => `+${n} draft${n === 1 ? "" : "s"}`;

function ArtistTable({ rows, tz }: { rows: ArtistRow[]; tz: string }) {
  // The user, 2026-12-13: "how many tutorials and live sessions up and how much either has been sold for". A look sold
  // both ways counts in each; each look taught live has its own length and price (the person file lists them).
  const soldWords = (n: number, cents: number) => (n ? `${n} sold for ${formatUsd(cents)}` : "none sold");
  const th = "px-4 font-semibold whitespace-nowrap";
  return (
    <>
      <ul role="list" className="card mt-4 divide-y divide-line lg:hidden">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-col gap-2 p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Who r={r} side="artist" />
              </div>
              <State r={r} tz={tz} hidden={!!r.hidden_at} />
            </div>
            <p className="text-small text-ink-2">
              Signed up {day(r.joined, tz)}, last visit {day(r.last_seen_at, tz)}
            </p>
            <p className="text-small text-ink-2">
              Tutorials: {r.tutorials_up} up{r.tutorial_drafts ? ` (${draftWords(r.tutorial_drafts)})` : ""}, {soldWords(r.tutorial_sales, r.tutorial_cents)}
            </p>
            <p className="text-small text-ink-2">
              Live sessions: {r.live_enabled ? `${r.live_up} up` : "turned off"}
              {r.live_drafts ? ` (${draftWords(r.live_drafts)})` : ""}, {soldWords(r.live_sales, r.live_cents)}
            </p>
            <PayMethods r={r} />
          </li>
        ))}
      </ul>
      <div className="relative card mt-4 hidden overflow-x-auto lg:block">
        <table className="w-full text-small">
          <colgroup span={3} />
          <colgroup span={2} />
          <colgroup span={2} />
          <colgroup span={2} />
          <thead className="border-b border-line text-left align-bottom text-label text-ink-2">
            <tr>
              <th scope="col" rowSpan={2} className="py-3 pr-4 pl-5 font-semibold whitespace-nowrap">Artist</th>
              <th scope="col" rowSpan={2} className={`py-3 ${th}`}>Signed up</th>
              <th scope="col" rowSpan={2} className={`py-3 ${th}`}>Last visit</th>
              {/* Each kind's two figures sit under its name, underlined across both. */}
              <th scope="colgroup" colSpan={2} className={`pt-3 ${th}`}>
                <span className="block border-b border-line pb-1.5">Tutorials</span>
              </th>
              <th scope="colgroup" colSpan={2} className={`pt-3 ${th}`}>
                <span className="block border-b border-line pb-1.5">Live sessions</span>
              </th>
              <th scope="col" rowSpan={2} className={`py-3 ${th}`}>Payment methods</th>
              <th scope="col" rowSpan={2} className="py-3 pr-5 pl-4 font-semibold whitespace-nowrap">Status</th>
            </tr>
            <tr>
              <th scope="col" className={`pt-1.5 pb-3 ${th}`}>Up</th>
              <th scope="col" className={`pt-1.5 pb-3 ${th}`}>Sold for</th>
              <th scope="col" className={`pt-1.5 pb-3 ${th}`}>Up</th>
              <th scope="col" className={`pt-1.5 pb-3 ${th}`}>Sold for</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-line align-top last:border-0">
                <td className="py-3.5 pr-4 pl-5">
                  <Who r={r} side="artist" />
                </td>
                <td className="py-3.5 px-4 whitespace-nowrap">{day(r.joined, tz)}</td>
                <td className="py-3.5 px-4 whitespace-nowrap">{day(r.last_seen_at, tz)}</td>
                <td className="py-3.5 px-4 tabular-nums">
                  {r.tutorials_up}
                  {r.tutorial_drafts > 0 && <span className="block text-tag whitespace-nowrap text-ink-2">{draftWords(r.tutorial_drafts)}</span>}
                </td>
                <td className="py-3.5 px-4 tabular-nums whitespace-nowrap">
                  <Sold n={r.tutorial_sales} cents={r.tutorial_cents} unit="sale" />
                </td>
                <td className="py-3.5 px-4 tabular-nums">
                  {r.live_enabled ? r.live_up : <span className="text-ink-2">Off</span>}
                  {r.live_drafts > 0 && <span className="block text-tag whitespace-nowrap text-ink-2">{draftWords(r.live_drafts)}</span>}
                </td>
                <td className="py-3.5 px-4 tabular-nums whitespace-nowrap">
                  <Sold n={r.live_sales} cents={r.live_cents} unit="session" />
                </td>
                <td className="py-3.5 px-4">
                  <PayMethods r={r} />
                </td>
                <td className="py-3.5 pr-5 pl-4">
                  <State r={r} tz={tz} hidden={!!r.hidden_at} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 max-w-3xl text-tag text-ink-2">
        Sold for is at the artist’s own prices, before fees. It leaves out tutorials refunded in full, live sessions that were cancelled or that the artist
        didn’t join, and cards still reserved for an artist to confirm.
      </p>
    </>
  );
}

export default function AdminPeoplePage(props: PageProps<"/admin/people">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AdminPeople searchParams={props.searchParams} />
    </Suspense>
  );
}
