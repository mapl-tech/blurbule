import { Suspense } from "react";
import type { ReactNode } from "react";
import { requireUser } from "@/lib/auth";
import { STORE_NOTE_MAX, storeLabel, storeRecord, type StoreCode, type StoreRow } from "@/lib/affiliate-stores";
import { adminZone, formatInZone } from "@/lib/zones";
import { NextStep, PageIntro, Pager, Pills, SearchBox, Stats, pageOf, type PerPage } from "@/components/admin/Dash";
import { StoreNote } from "@/components/admin/StoreNote";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Admin: Affiliates" };

// The stores artists link products to (lib/affiliate-stores.ts), with a note from our team on each (the user, 2026-12-13:
// "keep notes of which stores people are listing products from so we can aim to get and add affiliate codes"), and how
// to set up a code for the 12 stores Blurbule has a programme with.

type Show = "all" | "nocode" | "set";
const SHOWS: Record<Show, string> = { all: "All", nocode: "No code yet", set: "Set up" };

/** Blurbule's code for a store, as its chip says it. */
const CODE: Record<StoreCode, { label: string; tone: string }> = {
  set: { label: "Set up", tone: "bg-sage-soft text-sage" },
  unset: { label: "Not set up", tone: "bg-paper-2 text-ink-2" },
  broken: { label: "Needs fixing", tone: "bg-danger-soft text-danger" },
  none: { label: "No programme yet", tone: "text-ink-2 ring-1 ring-line ring-inset" },
};

const Chip = ({ code }: { code: StoreCode }) => (
  <span className={`inline-block rounded-full px-2.5 py-0.5 text-tag font-semibold whitespace-nowrap ${CODE[code].tone}`}>{CODE[code].label}</span>
);

/** A setting's name, as it's typed into .env.local. */
const Env = ({ name }: { name: string }) => <code className="rounded-[6px] bg-paper-2 px-1.5 py-0.5 text-[13px] text-ink [overflow-wrap:anywhere]">{name}</code>;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "Dec 13, 2026" in our team's zone, or a dash. */
const day = (iso: string | null, tz: string) => (iso ? formatInZone(iso, tz, { month: "short", day: "numeric", year: "numeric" }) : "–");

/** The store's name and its web address, or just the address when that's all there is to call it. */
function StoreName({ s }: { s: StoreRow }) {
  const sites = s.sites.join(", ");
  return (
    <>
      <span className="block font-semibold text-ink [overflow-wrap:anywhere]">{s.name}</span>
      {sites !== s.name && <span className="block text-tag text-ink-2 [overflow-wrap:anywhere]">{sites}</span>}
    </>
  );
}

/** How many links go to the store, and how many of them are checked, still being checked, or not working. */
function Links({ s }: { s: StoreRow }) {
  if (!s.links) return <span className="text-ink-2">None yet</span>;
  return (
    <span className="flex flex-col gap-0.5">
      <span className="font-semibold tabular-nums text-ink">{s.links}</span>
      {s.checked > 0 && <span className="text-tag text-ink-2">{s.checked} checked</span>}
      {s.checking > 0 && <span className="text-tag text-ink-2">{s.checking} being checked</span>}
      {s.notWorking > 0 && <span className="text-tag font-semibold text-danger">{s.notWorking} not working</span>}
    </span>
  );
}

function Tutorials({ s }: { s: StoreRow }) {
  return (
    <span className="flex flex-col gap-0.5">
      <span className="tabular-nums">{s.tutorials}</span>
      {s.drafts > 0 && <span className="text-tag text-ink-2">{s.drafts} not on sale</span>}
    </span>
  );
}

/** Blurbule's code, and for a store with a programme and no working code, a way to its setting-up steps below. */
function Code({ s }: { s: StoreRow }) {
  return (
    <span className="flex flex-col items-start gap-1">
      <Chip code={s.code} />
      {s.partner && s.code !== "set" && (
        <a href={`#setup-${s.partner.id}`} className="link text-tag">
          How to set it up
        </a>
      )}
    </span>
  );
}

/** What to do for a store with a programme: nothing, fix its setting, or join and add the code. */
function SetupStep({ s }: { s: StoreRow }) {
  const p = s.partner!;
  if (s.code === "set") return <NextStep tone="done">Nothing: its links carry Blurbule’s code.</NextStep>;
  if (s.code === "broken") {
    return (
      <NextStep tone="warn">
        Fix <Env name={p.env} />: the link template needs {"{url}"} where the product’s address goes.
      </NextStep>
    );
  }
  // Links buyers can open now earn nothing until it's done.
  const tone = s.shown ? "warn" : "plain";
  return p.mode === "param" ? (
    <NextStep tone={tone}>
      Join its programme, then add your tag as <Env name={p.env} />.
    </NextStep>
  ) : (
    <NextStep tone={tone}>
      Join its programme, then add its link template as <Env name={p.env} />, with {"{url}"} where the product’s address goes.
    </NextStep>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-2">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}

const th = "border-b border-line px-4 py-3 text-left text-label font-semibold whitespace-nowrap text-ink-2";
const td = "border-b border-line px-4 py-3.5 align-top";

function StoreTable({ rows, tz }: { rows: StoreRow[]; tz: string }) {
  return (
    <>
      {/* Phones and tablets: a card each. */}
      <ul role="list" className="card mt-4 divide-y divide-line lg:hidden">
        {rows.map((s) => (
          <li key={s.key} className="flex flex-col gap-3 p-4 text-small">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <StoreName s={s} />
              </div>
              <Chip code={s.code} />
            </div>
            {s.links ? (
              <dl className="grid grid-cols-[minmax(7rem,9rem)_1fr] gap-x-4 gap-y-2.5">
                <Field label="Product links">
                  <Links s={s} />
                </Field>
                <Field label="Tutorials">
                  <Tutorials s={s} />
                </Field>
                <Field label="Artists">{s.artists}</Field>
                <Field label="First added">{day(s.firstAt, tz)}</Field>
                <Field label="Last added">{day(s.lastAt, tz)}</Field>
              </dl>
            ) : (
              <p className="text-ink-2">No product links yet</p>
            )}
            {s.partner && s.code !== "set" && (
              <a href={`#setup-${s.partner.id}`} className="link self-start text-tag">
                How to set up its code
              </a>
            )}
            <div>
              <p className="mb-1.5 text-label font-semibold text-ink-2">Notes</p>
              <StoreNote store={s.key} label={storeLabel(s)} note={s.note} max={STORE_NOTE_MAX} />
            </div>
          </li>
        ))}
      </ul>

      {/* Wider screens: the table. */}
      <div role="region" aria-label="Table of stores, scrolls sideways" tabIndex={0} className="card mt-4 hidden overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rose-700)] lg:block">
        <table className="w-full min-w-[70rem] border-separate border-spacing-0 text-small">
          <thead>
            <tr>
              <th scope="col" className={`${th} pl-5`}>Store</th>
              <th scope="col" className={th}>Product links</th>
              <th scope="col" className={th}>Tutorials</th>
              <th scope="col" className={th}>Artists</th>
              <th scope="col" className={th}>First added</th>
              <th scope="col" className={th}>Last added</th>
              <th scope="col" className={th}>Blurbule’s code</th>
              <th scope="col" className={`${th} pr-5`}>Notes</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.key}>
                <th scope="row" className={`${td} w-[15rem] pl-5 text-left font-normal`}>
                  <StoreName s={s} />
                </th>
                <td className={`${td} w-[10rem]`}>
                  <Links s={s} />
                </td>
                <td className={`${td} whitespace-nowrap`}>
                  <Tutorials s={s} />
                </td>
                <td className={`${td} tabular-nums`}>{s.artists}</td>
                <td className={`${td} whitespace-nowrap`}>{day(s.firstAt, tz)}</td>
                <td className={`${td} whitespace-nowrap`}>{day(s.lastAt, tz)}</td>
                <td className={`${td} w-[10rem]`}>
                  <Code s={s} />
                </td>
                <td className={`${td} w-[24rem] min-w-[18rem] pr-5`}>
                  <StoreNote store={s.key} label={storeLabel(s)} note={s.note} max={STORE_NOTE_MAX} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

async function AdminAffiliates({ searchParams }: { searchParams: PageProps<"/admin/affiliates">["searchParams"] }) {
  const me = await requireUser(["admin"], "/admin/affiliates");
  const tz = adminZone(me.timezone);
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  // "unset": older links to the stores without a code.
  const show: Show = str("show") === "set" ? "set" : str("show") === "nocode" || str("show") === "unset" ? "nocode" : "all";
  const q = str("q").trim().slice(0, 100);

  const record = await storeRecord();
  const partners = record.filter((s) => s.partner).sort((a, b) => a.name.localeCompare(b.name));
  const working = partners.filter((s) => s.code === "set");
  // Links buyers can open now (checked, in published tutorials), and those carrying Blurbule's code.
  const allShown = record.reduce((n, s) => n + s.shown, 0);
  const coded = working.reduce((n, s) => n + s.shown, 0);
  // The store with a programme whose code would earn the most now, and the most-linked store without a code at all.
  const best = partners.filter((s) => s.code !== "set" && s.shown > 0).sort((a, b) => b.shown - a.shown || a.name.localeCompare(b.name))[0];
  const topNoCode = record.find((s) => s.code !== "set" && s.links > 0);

  // The search: a store's name, or its web address, in part ("spacenk") or whole, from any of its sites (a pasted link
  // to "uk.spacenk.com/…" finds spacenk.com).
  const needle = q.toLowerCase();
  const site = needle.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#\s]/)[0];
  const atSite = (d: string) => d.includes(site) || site.endsWith(`.${d}`);
  const matches = needle
    ? record.filter((s) => s.name.toLowerCase().includes(needle) || s.key.toLowerCase().includes(needle) || (!!site && [...s.sites, ...(s.partner?.domains ?? [])].some(atSite)))
    : record;
  const counts: Record<Show, number> = { all: matches.length, nocode: matches.filter((s) => s.code !== "set").length, set: matches.filter((s) => s.code === "set").length };
  const shown = show === "set" ? matches.filter((s) => s.code === "set") : show === "nocode" ? matches.filter((s) => s.code !== "set") : matches;
  const at = pageOf(str("per"), str("page"), shown.length);
  const per: PerPage = at.per;
  const rows = shown.slice(at.offset, at.offset + at.per);

  const href = (o: { show?: Show; q?: string; page?: number; per?: PerPage }) => {
    const u = new URLSearchParams();
    const s = o.show ?? show;
    if (s !== "all") u.set("show", s);
    const qq = o.q ?? q;
    if (qq) u.set("q", qq);
    if ((o.per ?? per) === 50) u.set("per", "50");
    const p = o.page ?? 1;
    if (p > 1) u.set("page", String(p));
    const t = u.toString();
    return `/admin/affiliates${t ? `?${t}` : ""}#stores`;
  };

  return (
    <div className="container-page pt-10 pb-20">
      <PageIntro
        title="Affiliates"
        aside={
          <SearchBox
            action="/admin/affiliates"
            q={q}
            keep={{ ...(show !== "all" ? { show } : {}), ...(per === 50 ? { per: "50" } : {}) }}
            placeholder="Store name or web address"
            clearHref={href({ q: "" })}
            label="Find a store"
          />
        }
      >
        Every store artists link products to, and whether Blurbule earns a commission when a learner buys through one. Add a store’s code and every
        checked link to it carries the code, including links checked before you added it. Artists’ own codes are always taken out.
      </PageIntro>

      <Stats
        label="Affiliate codes at a glance"
        items={[
          {
            label: "Stores with a code",
            value: `${working.length} of ${partners.length}`,
            note: working.length ? "Their links earn a commission" : "No link earns anything yet",
            href: href({ show: "set", q: "", page: 1 }),
          },
          { label: "Checked store links", value: String(allShown), note: "In published tutorials, shown to buyers" },
          {
            label: "Carrying a code",
            value: String(coded),
            note: allShown ? `${Math.round((coded / allShown) * 100)}% of checked links` : "No checked links yet",
            tone: allShown && !coded ? "warn" : "plain",
          },
          {
            label: "Most linked, no code",
            value: topNoCode ? topNoCode.name : "None",
            note: topNoCode
              ? `${plural(topNoCode.links, "link")}, ${topNoCode.code === "none" ? "no programme yet" : topNoCode.code === "broken" ? "its code needs fixing" : "code not set up"}`
              : "Every store artists link to has a code",
            href: topNoCode ? href({ show: "nocode", q: "", page: 1 }) : undefined,
          },
        ]}
      />

      {best && (
        <div className="mt-8 rounded-[24px] bg-ink p-6 text-white">
          <p className="text-label font-semibold text-white/70">Next up</p>
          {best.code === "broken" ? (
            <>
              <p className="display mt-2 text-[24px] leading-tight sm:text-[26px]">Fix {best.name}’s code</p>
              <p className="mt-1 text-white/80 [overflow-wrap:anywhere]">
                Its link template in .env.local, {best.partner!.env}, needs {"{url}"} where the product’s address goes. Fix it and restart the site, and{" "}
                {plural(best.shown, "checked link")} will carry Blurbule’s code.
              </p>
            </>
          ) : (
            <>
              <p className="display mt-2 text-[24px] leading-tight sm:text-[26px]">Join {best.name}’s affiliate programme</p>
              <p className="mt-1 text-white/80 [overflow-wrap:anywhere]">
                {plural(best.shown, "checked link")} would carry Blurbule’s code. Then put the code in .env.local as {best.partner!.env} and restart the site.
              </p>
            </>
          )}
        </div>
      )}

      <section id="stores" aria-labelledby="stores-h" className="mt-10 scroll-mt-24">
        <h3 id="stores-h" className="display display-4 text-ink">
          Stores artists link to
        </h3>
        <p className="mt-2 max-w-[48rem] text-small text-ink-2">
          Every store in a product link, the most links first. Links in published and draft tutorials count, not ones taken down or deleted. The{" "}
          {partners.length} stores Blurbule can carry a code for are always here. Note where getting each store’s code stands, like “Applied 14 Dec,
          waiting”.
        </p>
        <div className="mt-5">
          <Pills label="Show stores" items={(Object.keys(SHOWS) as Show[]).map((s) => ({ label: SHOWS[s], count: counts[s], href: href({ show: s, page: 1 }), current: s === show }))} />
        </div>
        {q && (
          <p role="status" className="mt-3 text-small text-ink-2">
            {shown.length === 0 ? "No stores" : plural(shown.length, "store")} matching “{q}”.
          </p>
        )}

        {rows.length === 0 ? (
          <p className="mt-4 border-y border-line py-5 text-small text-ink-2">
            {q
              ? "Nothing matches that search. Try part of the store’s name or web address."
              : show === "set"
                ? "No store has a code yet. Start with the one with the most links."
                : "Every store has a code."}
          </p>
        ) : (
          <StoreTable rows={rows} tz={tz} />
        )}
        <p className="mt-3 max-w-[60rem] text-tag text-ink-2">
          Checked: the page matches the product, so buyers see the link (in a draft, once it’s published). Being checked: not checked yet, or the store
          turned the check away and it’s tried again. Not working: the wrong product, no page, or a link that can’t be used.
        </p>

        <Pager page={at.page} per={per} total={shown.length} href={(o) => href(o)} noun="stores" label="Pages of stores" />
      </section>

      <div className="mt-14 grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section id="setup" aria-labelledby="setup-h" className="min-w-0 scroll-mt-24">
          <h3 id="setup-h" className="display display-4 text-ink">
            Setting up a code
          </h3>
          <p className="mt-2 max-w-[44rem] text-small text-ink-2">
            The {partners.length} stores Blurbule can carry a code for. Join a store’s affiliate programme, put what it gives you in .env.local under the
            name shown, then restart the site.
          </p>
          <ul role="list" className="mt-4 grid border-t border-line md:grid-cols-2 md:gap-x-8">
            {partners.map((s) => (
              <li key={s.key} id={`setup-${s.partner!.id}`} className="flex scroll-mt-24 items-start justify-between gap-4 border-b border-line py-3.5">
                <div className="min-w-0">
                  <p className="font-semibold text-ink">{s.name}</p>
                  <div className="mt-0.5">
                    <SetupStep s={s} />
                  </div>
                </div>
                <Chip code={s.code} />
              </li>
            ))}
          </ul>
        </section>

        <aside aria-labelledby="how-h" className="card h-fit p-5">
          <h3 id="how-h" className="font-semibold text-ink">
            How codes work
          </h3>
          <ul role="list" className="mt-3 flex list-disc flex-col gap-2 pl-5 text-small text-ink-2 marker:text-rose-700">
            <li>Codes go in .env.local, then restart the site. Nothing here shows a code itself.</li>
            <li>Each code goes on links as they’re opened, so links checked before you added it carry it too.</li>
            <li>What you earn shows in each programme’s own dashboard: Blurbule doesn’t count clicks.</li>
            <li>The site doesn’t mention affiliate codes while no link carries one. Before you add a code, ask for the line telling buyers that store links may earn Blurbule a commission to go back on look pages, the FAQ, the terms and the privacy policy.</li>
            <li>A store with no programme yet earns nothing. To change that, join its affiliate programme, then ask for the store to be added here.</li>
          </ul>
        </aside>
      </div>
    </div>
  );
}

export default function AdminAffiliatesPage({ searchParams }: PageProps<"/admin/affiliates">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AdminAffiliates searchParams={searchParams} />
    </Suspense>
  );
}
