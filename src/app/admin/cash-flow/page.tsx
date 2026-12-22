import Link from "next/link";
import { Suspense } from "react";
import { DateTime } from "luxon";
import { requireUser } from "@/lib/auth";
import { all, one } from "@/lib/db";
import { PROCESSOR, formatUsd } from "@/lib/money";
import { adminZone, formatInZone } from "@/lib/zones";
import { PageIntro, Pills, Stats } from "@/components/admin/Dash";
import { cashFigures as figures, signedUsd as signed } from "@/lib/cash-figures";
import { chargesGstHst, chargesProvincialTax } from "@/lib/sales-tax";
import { PageSkeleton } from "@/components/ui";

export const metadata = { title: "Admin: Cash flow" };

const PERIODS = { month: "This month", last: "Last month", "90d": "Last 90 days", all: "All time" } as const;
type Period = keyof typeof PERIODS;

/**
 * Card processing here is the card fee charged on each payment (lib/money.ts: 3.7% + 30¢ of what was paid), not what
 * Stripe took, which only Stripe's dashboard has: so it, and what Blurbule kept, are estimates.
 */
const CARD_RATE = `${+(PROCESSOR.percent * 100).toFixed(2)}% + ${PROCESSOR.fixedCents}¢`;

/**
 * Where each dollar went, in a fixed order with fixed colours (the user, 2026-12-13): the reference palette, with card
 * processing a darker orange so it stands apart from the yellow beside it (checked for colour blindness on cream).
 */
const PARTS = [
  { key: "artists", label: "Artists’ share", colour: "#257de0" },
  { key: "kept", label: "Blurbule kept", colour: "#00b894" },
  { key: "card", label: "Card processing", colour: "#d4561c" },
  { key: "refunded", label: "Refunded", colour: "#f2a600" },
  // Owed to the Canada Revenue Agency (cash-figures.gstHst): shown once Blurbule charges it.
  { key: "gstHst", label: "GST/HST", colour: "#7c8189" },
] as const;

/** One payment in the table: what it was for, and where its money went. */
type TxRow = {
  id: string; user_id: string; kind: string; ref_id: string; paid_at: string; total_cents: number; price_cents: number; user_fee_cents: number; expert_fee_cents: number; expert_net_cents: number;
  refunded_cents: number; learner: string; artist: string; title: string | null; settle_side: string | null; share: number; card: number; kept: number; gstHst: number;
};

/** The table's money columns, in the same order and colours as the bar above it. */
type TxPart = "share" | "kept" | "card" | "refunded" | "gstHst";
const TX_PARTS: { key: TxPart; label: string; colour: string }[] = PARTS.map((p) => ({ key: p.key === "artists" ? "share" : p.key, label: p.label, colour: p.colour }));

/** The table's filters. */
const TX_SHOWS = {
  all: { label: "Everything", test: () => true },
  video: { label: "Tutorials", test: (r: TxRow) => r.kind === "video" },
  live: { label: "Live sessions", test: (r: TxRow) => r.kind === "live" },
  refunded: { label: "With a refund", test: (r: TxRow) => r.refunded_cents > 0 },
  settle: { label: "Debts paid back", test: (r: TxRow) => r.kind === "settle" },
  spots: { label: "Look spots", test: (r: TxRow) => r.kind === "spots" },
  check: { label: "Tutorial checks", test: (r: TxRow) => r.kind === "check" },
} as const satisfies Record<string, { label: string; test: (r: TxRow) => boolean }>;
type TxShow = keyof typeof TX_SHOWS;

const KIND: Record<string, { label: string; tone: string }> = {
  video: { label: "Tutorial", tone: "bg-blush-200 text-rose-800" },
  live: { label: "Live session", tone: "bg-tint-olive text-olive-ink" },
  settle: { label: "Debt paid back", tone: "bg-paper-2 text-ink-2" },
  spots: { label: "Look spots", tone: "bg-amber-soft text-amber" },
  check: { label: "Tutorial check", tone: "bg-amber-soft text-amber" },
};

/** What a payment was for, who paid, and its case file. */
function TxWhat({ r }: { r: TxRow }) {
  const kind = KIND[r.kind] ?? KIND.settle;
  return (
    <span className="flex min-w-0 flex-col gap-1">
      {r.kind === "settle" ? (
        <span className="font-semibold text-ink">{r.learner} paid back what they owed</span>
      ) : r.kind === "spots" || r.kind === "check" ? (
        <Link href={`/admin/people/${r.user_id}`} className="font-semibold text-ink underline decoration-rose-700/30 underline-offset-4 hover:decoration-rose-700">
          {r.learner} paid for {r.kind === "spots" ? "look spots" : "a check of a tutorial"}
        </Link>
      ) : (
        <Link href={`/admin/cases/${r.kind === "live" ? r.ref_id : r.id}`} className="font-semibold text-ink underline decoration-rose-700/30 underline-offset-4 hover:decoration-rose-700">
          {r.kind === "video" ? `“${r.title ?? "A tutorial"}”` : `Session with ${r.artist}`}
        </Link>
      )}
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-tag text-ink-2">
        <span className={`rounded-full px-2 py-0.5 font-semibold ${kind.tone}`}>{kind.label}</span>
        {r.kind === "video" ? `By ${r.artist}, bought by ${r.learner}` : r.kind === "live" ? `Booked by ${r.learner}` : r.kind === "spots" || r.kind === "check" ? "An artist" : r.settle_side === "learner" ? "A learner" : "An artist"}
      </span>
    </span>
  );
}

/** One of a payment's money columns: nothing shows muted, money Blurbule lost shows red. */
function TxCell({ r, part }: { r: TxRow; part: TxPart }) {
  if (part === "kept") return <span className={`font-semibold ${r.kept < 0 ? "text-danger" : "text-ink"}`}>{signed(r.kept)}</span>;
  if (part === "share") return <span className={r.share ? "text-ink" : "text-ink-2"}>{signed(r.share)}</span>;
  if (part === "card") return <span className={r.card ? "text-ink" : "text-ink-2"}>{formatUsd(r.card)}</span>;
  if (part === "gstHst") return <span className={r.gstHst ? "text-ink" : "text-ink-2"}>{signed(r.gstHst)}</span>;
  if (!r.refunded_cents) return <span className="text-ink-2">None</span>;
  return (
    <span className="text-ink">
      {formatUsd(r.refunded_cents)} <span className="text-tag text-ink-2">{r.refunded_cents >= r.total_cents ? "in full" : "in part"}</span>
    </span>
  );
}

async function CashFlow({ searchParams }: { searchParams: PageProps<"/admin/cash-flow">["searchParams"] }) {
  const me = await requireUser(["admin"], "/admin/cash-flow");
  const tz = adminZone(me.timezone);
  const sp = await searchParams;
  const period: Period = typeof sp.period === "string" && Object.hasOwn(PERIODS, sp.period) ? (sp.period as Period) : "month";
  const now = DateTime.now().setZone(tz);
  const iso = (d: DateTime) => d.toUTC().toISO()!;
  const thisMonth = now.startOf("month");

  // The period, and the same stretch before it to compare with.
  let from: DateTime, to: DateTime, before: [DateTime, DateTime] | null, beforeWords = "";
  if (period === "month") {
    from = thisMonth;
    to = now;
    before = [thisMonth.minus({ months: 1 }), thisMonth.minus({ months: 1 }).plus(now.diff(thisMonth))];
    beforeWords = "on the same days last month";
  } else if (period === "last") {
    from = thisMonth.minus({ months: 1 });
    to = thisMonth;
    before = [thisMonth.minus({ months: 2 }), thisMonth.minus({ months: 1 })];
    beforeWords = "on the month before";
  } else if (period === "90d") {
    from = now.minus({ days: 90 });
    to = now;
    before = [now.minus({ days: 180 }), now.minus({ days: 90 })];
    beforeWords = "on the 90 days before";
  } else {
    from = DateTime.fromISO("2000-01-01T00:00:00Z");
    to = now.plus({ minutes: 1 });
    before = null;
  }
  const f = await figures(iso(from), iso(to));
  const b = before ? await figures(iso(before[0]), iso(before[1])) : null;
  const diff = b ? f.kept - b.kept : 0;

  // Collected and kept, month by month, for the last twelve months (in our team's time zone).
  const start12 = thisMonth.minus({ months: 11 });
  const months = Array.from({ length: 12 }, (_, i) => start12.plus({ months: i }));
  const byMonth = await Promise.all(months.map(async (m) => ({ m, f: await figures(iso(m), iso(m.plus({ months: 1 }))) })));
  const top = Math.max(1, ...byMonth.map((x) => x.f.collected));

  const rows: TxRow[] = (await all<{
    id: string; user_id: string; kind: string; ref_id: string; paid_at: string; total_cents: number; price_cents: number; user_fee_cents: number; expert_fee_cents: number; expert_net_cents: number;
    refunded_cents: number; learner: string; artist: string; title: string | null; share: number | null; settle_side: string | null; tax_cents: number; tax_artist_cents: number;
    tax_back: number | null; fee_tax: number | null; charge_tax: number | null;
  }>(
    `SELECT p.id, p.user_id, p.kind, p.ref_id, p.paid_at, p.total_cents, p.price_cents, p.user_fee_cents, p.expert_fee_cents, p.expert_net_cents, p.refunded_cents, p.settle_side,
            lu.name AS learner, au.name AS artist, l.title, p.tax_cents, p.tax_artist_cents,
            (SELECT SUM(amount_cents) FROM ledger WHERE payment_id = p.id AND type IN ('earning','reversal')) AS share,
            (SELECT SUM(tax_cents) FROM refunds WHERE payment_id = p.id) AS tax_back,
            (SELECT -SUM(amount_cents) FROM ledger WHERE payment_id = p.id AND charge_key LIKE 'gst-fee:%') AS fee_tax,
            (SELECT -SUM(amount_cents) FROM ledger WHERE payment_id = p.id AND charge_key LIKE 'gst-charge:%') AS charge_tax
       FROM payments p JOIN users lu ON lu.id = p.user_id LEFT JOIN users au ON au.id = p.expert_id
       LEFT JOIN looks l ON p.kind = 'video' AND l.id = p.ref_id
      WHERE p.status IN ('paid','refunded') AND p.paid_at >= ? AND p.paid_at < ?
      ORDER BY p.paid_at DESC LIMIT 300`,
    iso(from),
    iso(to),
  )).map((r) => {
    // A registered artist's own GST/HST is in what the learner paid and in the artist's share (their earning), not the card's.
    // Look spots: the card fee on top (what's paid less their price and the GST/HST on it).
    const card =
      r.kind === "settle"
        ? r.total_cents - r.price_cents
        : r.kind === "spots" || r.kind === "check"
          ? r.total_cents - r.price_cents - r.tax_cents
          : r.total_cents - r.tax_cents - r.tax_artist_cents - r.user_fee_cents - r.expert_fee_cents - r.expert_net_cents;
    const share = r.share ?? 0;
    // GST/HST, as cash-figures counts it: the learner's less refunds, on our fees while the sale stands, and on the
    // artist's cancellation or no-show fee for it.
    const gstHst = Number(r.tax_cents) - Number(r.tax_back ?? 0) + (share > 0 ? Number(r.fee_tax ?? 0) : 0) + Number(r.charge_tax ?? 0);
    return { ...r, card, share, gstHst, kept: r.total_cents - card - r.refunded_cents - share - gstHst };
  });
  const txShow: TxShow = typeof sp.show === "string" && Object.hasOwn(TX_SHOWS, sp.show) ? (sp.show as TxShow) : "all";
  const txCounts = Object.fromEntries((Object.keys(TX_SHOWS) as TxShow[]).map((k) => [k, rows.filter(TX_SHOWS[k].test).length])) as Record<TxShow, number>;
  const shown = rows.filter(TX_SHOWS[txShow].test);
  const txHref = (k: TxShow) => {
    const u = new URLSearchParams();
    if (period !== "month") u.set("period", period);
    if (k !== "all") u.set("show", k);
    const t = u.toString();
    return `/admin/cash-flow${t ? `?${t}` : ""}#payments`;
  };
  const totals = shown.reduce(
    (t, r) => ({ total: t.total + r.total_cents, card: t.card + r.card, share: t.share + r.share, refunded: t.refunded + r.refunded_cents, kept: t.kept + r.kept, gstHst: t.gstHst + r.gstHst }),
    { total: 0, card: 0, share: 0, refunded: 0, kept: 0, gstHst: 0 },
  );

  // GST/HST shows once Blurbule charges it, or once there's some in what's shown. With Quebec's QST or a provincial
  // sales tax in it too (lib/sales-tax.ts PROVINCIAL_TAX), it's called sales tax: Tax reports splits it.
  const taxShown = chargesGstHst() || chargesProvincialTax() || f.gstHst !== 0 || byMonth.some((x) => x.f.gstHst !== 0) || rows.some((r) => r.gstHst !== 0);
  const withPtax = chargesProvincialTax() || !!(await one("SELECT 1 FROM payments WHERE ptax_cents > 0 LIMIT 1"));
  const taxWord = withPtax ? "Sales tax" : "GST/HST";
  const shownParts = PARTS.filter((p) => p.key !== "gstHst" || taxShown).map((p) => ({ ...p, label: p.key === "gstHst" ? taxWord : p.label }));
  const txParts = TX_PARTS.filter((p) => p.key !== "gstHst" || taxShown).map((p) => ({ ...p, label: p.key === "gstHst" ? taxWord : p.label }));
  const parts = { artists: Math.max(0, f.artists), card: f.card, refunded: f.refunded, kept: Math.max(0, f.kept), gstHst: Math.max(0, f.gstHst) };
  const whole = Math.max(1, parts.artists + parts.card + parts.refunded + parts.kept + parts.gstHst);
  const day = (s: string) => formatInZone(s, tz, { month: "short", day: "numeric", year: "numeric" });

  return (
    <div className="container-page pt-10 pb-20">
      <PageIntro
        title="Cash flow"
        aside={
          <Link href="/admin/cash-flow/tax" className="btn btn-secondary btn-sm">
            Tax reports
          </Link>
        }
      >
        What came in and where it went: artists’ shares, card processing, refunds, and what Blurbule kept. Each payment counts in the period it was paid, with its refunds; months are in your time zone.
        Card processing is the {CARD_RATE} a payment we charge for it, an estimate of Stripe’s fees, so what Blurbule kept is an estimate too. Stripe’s dashboard has the fees it actually took.
      </PageIntro>

      <div className="mt-6">
        <Pills label="Period" items={(Object.keys(PERIODS) as Period[]).map((p) => ({ label: PERIODS[p], href: p === "month" ? "/admin/cash-flow" : `/admin/cash-flow?period=${p}`, current: p === period }))} />
      </div>

      <section aria-label="Blurbule kept" className="mt-8">
        <p className="text-label font-semibold text-ink-2">Blurbule kept, {PERIODS[period].toLowerCase()} (estimated)</p>
        <p className="display mt-1 text-[56px] leading-none tabular-nums text-ink">{signed(f.kept)}</p>
        {b && (
          <p className={`mt-2 text-small font-semibold ${diff < 0 ? "text-rose-700" : "text-sage"}`}>
            {diff === 0 ? `The same as ${beforeWords}` : `${diff < 0 ? "Down" : "Up"} ${formatUsd(Math.abs(diff))} ${beforeWords}`}
            <span className="font-normal text-ink-2"> ({signed(b.kept)} then)</span>
          </p>
        )}
      </section>

      <Stats
        label="Money in and out"
        items={[
          { label: "Collected", value: formatUsd(f.collected), note: `${f.sales === 1 ? "1 sale or session" : `${f.sales} sales and sessions`}${f.debts ? `, plus ${formatUsd(f.debts)} of debts paid back` : ""}${f.spots ? `${f.debts ? " and" : ", plus"} ${formatUsd(f.spots)} for look spots (${f.spotsN} payment${f.spotsN === 1 ? "" : "s"})` : ""}${f.checks ? `${f.debts || f.spots ? " and" : ", plus"} ${formatUsd(f.checks)} for tutorial checks (${f.checksN} payment${f.checksN === 1 ? "" : "s"})` : ""}` },
          { label: "Card processing", value: formatUsd(f.card), note: `Estimated: ${CARD_RATE} a payment. Stripe keeps its fees even on refunds` },
          { label: "Artists’ share", value: signed(f.artists), note: `Earned, less what was taken back` },
          { label: "Paid out to artists", value: formatUsd(f.payouts), note: `${f.payoutsN} Wise transfer${f.payoutsN === 1 ? "" : "s"}, ${formatUsd(f.payoutFees)} in fees paid by artists` },
          ...(taxShown
            ? [
                {
                  label: taxWord,
                  value: signed(f.gstHst),
                  note: withPtax
                    ? "GST/HST, QST and provincial sales tax charged to learners in Canada, and GST/HST on our fees to artists there, less refunds. Owed to the Canada Revenue Agency and the provinces: Tax reports splits it"
                    : "Charged to learners in Canada and on our fees to artists there, less refunds. Owed to the Canada Revenue Agency",
                },
              ]
            : []),
        ]}
      />

      <section aria-labelledby="split-h" className="mt-12">
        <h3 id="split-h" className="display display-4 text-ink">
          Where the money went
        </h3>
        {f.collected + f.debts + f.spots + f.checks === 0 ? (
          <p className="mt-4 border-y border-line py-5 text-small text-ink-2">Nothing came in {PERIODS[period].toLowerCase()}.</p>
        ) : (
          <>
            <div className="mt-4 flex h-6 w-full gap-[2px] overflow-hidden rounded-[6px]" role="img" aria-label={shownParts.map((p) => `${p.label} ${formatUsd(parts[p.key])}`).join(", ")}>
              {shownParts.map((p) =>
                parts[p.key] > 0 ? <span key={p.key} className="h-full first:rounded-l-[4px] last:rounded-r-[4px]" style={{ width: `${(parts[p.key] / whole) * 100}%`, background: p.colour }} title={`${p.label}: ${formatUsd(parts[p.key])}`} /> : null,
              )}
            </div>
            <ul role="list" className="mt-4 grid gap-x-8 gap-y-2 text-small sm:grid-cols-2 lg:grid-cols-4">
              {shownParts.map((p) => (
                <li key={p.key} className="flex items-center gap-2">
                  <span className="size-3 shrink-0 rounded-[3px]" style={{ background: p.colour }} aria-hidden />
                  <span className="text-ink-2">{p.label}</span>
                  <span className="ml-auto font-semibold tabular-nums text-ink sm:ml-0">
                    {formatUsd(parts[p.key])} <span className="font-normal text-ink-2">({Math.round((parts[p.key] / whole) * 100)}%)</span>
                  </span>
                </li>
              ))}
            </ul>
            {f.kept < 0 && <p className="mt-3 text-label text-rose-700">Blurbule paid out more than it kept: {signed(f.kept)}.</p>}
          </>
        )}
      </section>

      <section aria-labelledby="months-h" className="mt-12">
        <h3 id="months-h" className="display display-4 text-ink">
          Collected by month
        </h3>
        <p className="mt-1 text-small text-ink-2">The last twelve months. Point at a month to see it.</p>
        <div className="mt-6 flex h-48 items-end gap-2 border-b border-line-strong" role="list" aria-label="Collected each month">
          {byMonth.map(({ m, f: mf }) => (
            <div key={m.toISODate()} role="listitem" tabIndex={0} aria-label={`${m.toFormat("LLLL yyyy")}: ${formatUsd(mf.collected)} collected, ${signed(mf.kept)} kept`} className="group relative flex h-full flex-1 items-end justify-center outline-none">
              <span className="w-full max-w-[44px] rounded-t-[4px] bg-rose-700 transition-opacity group-hover:opacity-80" style={{ height: `${Math.max(mf.collected ? 2 : 0, (mf.collected / top) * 100)}%` }} />
              <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 hidden -translate-x-1/2 rounded-[10px] bg-ink px-3 py-2 text-[12px] whitespace-nowrap text-white group-hover:block group-focus-visible:block">
                <span className="block font-semibold">{m.toFormat("LLLL yyyy")}</span>
                {formatUsd(mf.collected)} collected · {signed(mf.kept)} kept
              </span>
            </div>
          ))}
        </div>
        {/* Under each bar, in columns as wide as the bars': three letters, centred, a widest name like "May" spilling a pixel or
            two into the gap; when the row is narrower than 20rem (a 320px phone) three letters would touch, so one letter. */}
        <div className="@container mt-2 flex gap-2 text-[12px] text-ink-2" aria-hidden>
          {byMonth.map(({ m }) => (
            <span key={m.toISODate()} className="flex min-w-0 flex-1 justify-center whitespace-nowrap">
              <span className="@min-[20rem]:hidden">{m.toFormat("LLLLL")}</span>
              <span className="@max-[20rem]:hidden">{m.toFormat("LLL")}</span>
            </span>
          ))}
        </div>
        <details className="mt-4">
          <summary className="inline-flex min-h-11 cursor-pointer items-center text-small font-semibold text-rose-700">Show the months as a table</summary>
          <div className="relative card mt-3 overflow-x-auto">
            <table className="w-full min-w-[40rem] border-separate border-spacing-0 text-small">
              <thead className="text-left text-label text-ink-2 [&_th]:border-b [&_th]:border-line">
                <tr>
                  <th scope="col" className="py-3 pr-4 pl-5 font-semibold">Month</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">Collected</th>
                  {shownParts.map((p, i) => (
                    <th key={p.key} scope="col" className={`px-4 py-3 text-right font-semibold whitespace-nowrap ${i === shownParts.length - 1 ? "pr-5" : ""}`}>
                      <span className="inline-flex items-center gap-1.5">
                        <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: p.colour }} />
                        {p.label}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="tabular-nums [&_td]:border-b [&_td]:border-line [&_th]:border-b [&_th]:border-line">
                {byMonth.map(({ m, f: mf }) => (
                  <tr key={m.toISODate()}>
                    <th scope="row" className="py-3 pr-4 pl-5 text-left font-normal whitespace-nowrap text-ink">
                      {m.toFormat("LLLL yyyy")}
                    </th>
                    <td className="px-4 py-3 text-right font-semibold text-ink">{formatUsd(mf.collected)}</td>
                    <td className={`px-4 py-3 text-right ${mf.artists ? "text-ink" : "text-ink-2"}`}>{signed(mf.artists)}</td>
                    <td className={`px-4 py-3 text-right font-semibold ${mf.kept < 0 ? "text-danger" : "text-ink"}`}>{signed(mf.kept)}</td>
                    <td className={`px-4 py-3 text-right ${mf.card ? "text-ink" : "text-ink-2"}`}>{formatUsd(mf.card)}</td>
                    <td className={`px-4 py-3 ${taxShown ? "" : "pr-5"} text-right ${mf.refunded ? "text-ink" : "text-ink-2"}`}>{formatUsd(mf.refunded)}</td>
                    {taxShown && <td className={`px-4 py-3 pr-5 text-right ${mf.gstHst ? "text-ink" : "text-ink-2"}`}>{signed(mf.gstHst)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </section>

      <section aria-labelledby="tx-h" id="payments" className="mt-12 scroll-mt-24">
        <h3 id="tx-h" className="display display-4 text-ink">
          Every payment
        </h3>
        <p className="mt-1 max-w-[48rem] text-small text-ink-2">
          {PERIODS[period]}, the latest first{rows.length === 300 ? " (the latest 300)" : ""}. What Blurbule kept on each is what’s left after the artist’s share,
          card processing (estimated) and refunds. Open one for its case file.
        </p>
        {rows.length > 0 && (
          <div className="mt-5">
            <Pills
              label="Show payments"
              items={(Object.keys(TX_SHOWS) as TxShow[])
                .filter((k) => k === "all" || txCounts[k] > 0 || k === txShow)
                .map((k) => ({ label: TX_SHOWS[k].label, count: txCounts[k], href: txHref(k), current: k === txShow }))}
            />
          </div>
        )}
        {shown.length === 0 ? (
          <p className="mt-4 border-y border-line py-5 text-small text-ink-2">{rows.length ? "None of these in this period." : `No payments ${PERIODS[period].toLowerCase()}.`}</p>
        ) : (
          <>
            {/* Phone and tablet: a card per payment, with the same parts. */}
            <ul role="list" className="card mt-4 divide-y divide-line lg:hidden">
              {shown.map((r) => (
                <li key={r.id} className="flex flex-col gap-3 p-4 text-small">
                  <div className="flex items-start justify-between gap-3">
                    <TxWhat r={r} />
                    <span className="shrink-0 text-right">
                      <span className="block font-semibold tabular-nums text-ink">{formatUsd(r.total_cents)}</span>
                      <span className="block text-tag text-ink-2">{day(r.paid_at)}</span>
                    </span>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-4">
                    {txParts.map((part) => (
                      <div key={part.key} className="flex flex-col gap-0.5">
                        <dt className="flex items-center gap-1.5 text-tag text-ink-2">
                          <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: part.colour }} />
                          {part.label}
                        </dt>
                        <dd>
                          <TxCell r={r} part={part.key} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>

            {/* Wider screens: the table, the sale kept in view while it scrolls sideways. */}
            <div
              role="region"
              aria-label="Table of payments, scrolls sideways"
              tabIndex={0}
              className="relative card scroll-shadows-x mt-4 hidden overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rose-700)] lg:block"
            >
              <table className="w-max min-w-full border-separate border-spacing-0 text-small">
                <thead className="text-left align-bottom text-label text-ink-2">
                  <tr>
                    <th scope="col" rowSpan={2} className="sticky left-0 z-10 border-b border-line bg-card py-3 pr-4 pl-5 font-semibold whitespace-nowrap shadow-[1px_0_0_var(--line)]">
                      Sale or session
                    </th>
                    <th scope="colgroup" colSpan={2} className="px-4 pt-3 pb-1 font-semibold text-ink">
                      Payment
                    </th>
                    <th scope="colgroup" colSpan={txParts.length} className="border-l border-line px-4 pt-3 pb-1 font-semibold text-ink">
                      Where it went
                    </th>
                  </tr>
                  <tr className="[&>th]:border-b [&>th]:border-line">
                    <th scope="col" className="px-4 pt-1 pb-3 font-semibold whitespace-nowrap">
                      Paid on
                    </th>
                    <th scope="col" className="px-4 pt-1 pb-3 text-right font-semibold whitespace-nowrap">
                      Total
                    </th>
                    {txParts.map((part, i) => (
                      <th key={part.key} scope="col" className={`px-4 pt-1 pb-3 text-right font-semibold whitespace-nowrap ${i === 0 ? "border-l border-line" : ""} ${i === txParts.length - 1 ? "pr-5" : ""}`}>
                        <span className="inline-flex items-center gap-1.5">
                          <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: part.colour }} />
                          {part.label}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="align-top tabular-nums">
                  {shown.map((r) => (
                    <tr key={r.id} className="[&>*]:border-b [&>*]:border-line">
                      <th scope="row" className="sticky left-0 z-10 w-[22rem] max-w-[22rem] bg-card py-3.5 pr-4 pl-5 text-left font-normal shadow-[1px_0_0_var(--line)]">
                        <TxWhat r={r} />
                      </th>
                      <td className="px-4 py-3.5 whitespace-nowrap text-ink">{day(r.paid_at)}</td>
                      <td className="px-4 py-3.5 text-right font-semibold whitespace-nowrap text-ink">{formatUsd(r.total_cents)}</td>
                      {txParts.map((part, i) => (
                        <td key={part.key} className={`px-4 py-3.5 text-right whitespace-nowrap ${i === 0 ? "border-l border-line" : ""} ${i === txParts.length - 1 ? "pr-5" : ""}`}>
                          <TxCell r={r} part={part.key} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                <tfoot className="align-top font-semibold tabular-nums text-ink">
                  <tr>
                    <th scope="row" className="sticky left-0 z-10 bg-card py-3.5 pr-4 pl-5 text-left shadow-[1px_0_0_var(--line)]">
                      {shown.length === 1 ? "1 payment" : `${shown.length} payments`}
                    </th>
                    <td className="px-4 py-3.5" />
                    <td className="px-4 py-3.5 text-right">{formatUsd(totals.total)}</td>
                    <td className="border-l border-line px-4 py-3.5 text-right">{signed(totals.share)}</td>
                    <td className={`px-4 py-3.5 text-right ${totals.kept < 0 ? "text-danger" : ""}`}>{signed(totals.kept)}</td>
                    <td className="px-4 py-3.5 text-right">{formatUsd(totals.card)}</td>
                    <td className={`px-4 py-3.5 ${taxShown ? "" : "pr-5"} text-right`}>{formatUsd(totals.refunded)}</td>
                    {taxShown && <td className="px-4 py-3.5 pr-5 text-right">{signed(totals.gstHst)}</td>}
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

export default function CashFlowPage({ searchParams }: PageProps<"/admin/cash-flow">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <CashFlow searchParams={searchParams} />
    </Suspense>
  );
}
