import Link from "next/link";
import { Suspense } from "react";
import { DateTime } from "luxon";
import { requireUser } from "@/lib/auth";
import { all, one } from "@/lib/db";
import { PROCESSOR, formatUsd } from "@/lib/money";
import { APPLE_COMMISSION } from "@/lib/app-store";
import { adminZone, formatInZone } from "@/lib/zones";
import { PageIntro, Pills, Stats } from "@/components/admin/Dash";
import { appTestSql, cashFigures as figures, signedUsd as signed } from "@/lib/cash-figures";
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
/** What Apple keeps of each sale in the app (lib/app-store.ts). */
const APPLE_RATE = `${+(APPLE_COMMISSION * 100).toFixed(2)}%`;

/**
 * Where each dollar went, in a fixed order with fixed colours (the user, 2026-12-13): the reference palette, with card
 * processing a darker orange so it stands apart from the yellow beside it (checked for colour blindness on cream).
 * Sales in the app (the user, 2026-12-30) use the same colours for the same parts, and a plum of its own for Apple's
 * commission where the website has card processing (checked beside its neighbours on cream: worst ΔE 18.1); the months'
 * chart shows them in violet beside the website's coral (ΔE 30.3).
 */
const COLOUR = { artists: "#257de0", kept: "#00b894", card: "#d4561c", apple: "#a33a8f", refunded: "#f2a600", gstHst: "#7c8189", app: "#6a4ce2" } as const;
const PARTS = [
  { key: "artists", label: "Artists’ share", colour: COLOUR.artists },
  { key: "kept", label: "Blurbule kept", colour: COLOUR.kept },
  { key: "card", label: "Card processing", colour: COLOUR.card },
  { key: "refunded", label: "Refunded", colour: COLOUR.refunded },
  // Owed to the Canada Revenue Agency (cash-figures.gstHst): shown once Blurbule charges it.
  { key: "gstHst", label: "GST/HST", colour: COLOUR.gstHst },
] as const;
const APP_PARTS = [
  { key: "artists", label: "Artists’ share", colour: COLOUR.artists },
  { key: "kept", label: "Blurbule’s share", colour: COLOUR.kept },
  { key: "apple", label: "Apple’s commission", colour: COLOUR.apple },
  { key: "refunded", label: "Refunded by Apple", colour: COLOUR.refunded },
  { key: "gstHst", label: "GST/HST", colour: COLOUR.gstHst },
] as const;

/** One payment in the table: what it was for, how it was paid, and where its money went. */
type TxRow = {
  id: string; user_id: string; kind: string; ref_id: string; paid_at: string; total_cents: number; price_cents: number; user_fee_cents: number; expert_fee_cents: number; expert_net_cents: number;
  refunded_cents: number; learner: string; artist: string; title: string | null; settle_side: string | null; provider: string | null;
  share: number; card: number; apple: number; kept: number; gstHst: number;
};

/** The table's money columns, in the same order and colours as the bars above it. */
type TxPart = "share" | "kept" | "card" | "apple" | "refunded" | "gstHst";
const TX_PARTS: { key: TxPart; label: string; colour: string }[] = [
  { key: "share", label: "Artists’ share", colour: COLOUR.artists },
  { key: "kept", label: "Blurbule kept", colour: COLOUR.kept },
  { key: "card", label: "Card processing", colour: COLOUR.card },
  { key: "apple", label: "Apple’s commission", colour: COLOUR.apple },
  { key: "refunded", label: "Refunded", colour: COLOUR.refunded },
  { key: "gstHst", label: "GST/HST", colour: COLOUR.gstHst },
];

/** Paid in the iPhone app, through Apple. */
const inApp = (r: Pick<TxRow, "provider">) => r.provider === "apple";

/** The table's filters. */
const TX_SHOWS = {
  all: { label: "Everything", test: () => true },
  app: { label: "In the app", test: (r: TxRow) => inApp(r) },
  video: { label: "Tutorials", test: (r: TxRow) => r.kind === "video" },
  live: { label: "Live sessions", test: (r: TxRow) => r.kind === "live" },
  refunded: { label: "With a refund", test: (r: TxRow) => r.refunded_cents > 0 },
  settle: { label: "Debts paid back", test: (r: TxRow) => r.kind === "settle" },
  spots: { label: "Look spots", test: (r: TxRow) => r.kind === "spots" || r.kind === "room" },
  check: { label: "Tutorial checks", test: (r: TxRow) => r.kind === "check" },
} as const satisfies Record<string, { label: string; test: (r: TxRow) => boolean }>;
type TxShow = keyof typeof TX_SHOWS;

const KIND: Record<string, { label: string; tone: string }> = {
  video: { label: "Tutorial", tone: "bg-blush-200 text-rose-800" },
  live: { label: "Live session", tone: "bg-tint-olive text-olive-ink" },
  settle: { label: "Debt paid back", tone: "bg-paper-2 text-ink-2" },
  spots: { label: "Look spots", tone: "bg-amber-soft text-amber" },
  room: { label: "Look spots", tone: "bg-amber-soft text-amber" },
  check: { label: "Tutorial check", tone: "bg-amber-soft text-amber" },
};

/** How it was paid: through Apple in the iPhone app, or by card on the website (PayPal before 2026-12-12). */
const paidBy = (r: Pick<TxRow, "provider">) => (inApp(r) ? "App Store" : r.provider === "paypal" ? "PayPal" : "Card");

/** "3 tutorial sales, 2 look spot payments and 1 tutorial check". */
const listed = (parts: string[]) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`);
const many = (n: number, one: string, more: string) => (n === 1 ? `1 ${one}` : `${n} ${more}`);

/** What a payment was for, who paid, how, and its case file. */
function TxWhat({ r }: { r: TxRow }) {
  const kind = KIND[r.kind] ?? KIND.settle;
  const own = r.kind === "spots" || r.kind === "room" || r.kind === "check";
  return (
    <span className="flex min-w-0 flex-col gap-1">
      {r.kind === "settle" ? (
        <span className="font-semibold text-ink">{r.learner} paid back what they owed</span>
      ) : own ? (
        <Link href={`/admin/people/${r.user_id}`} className="font-semibold text-ink underline decoration-rose-700/30 underline-offset-4 hover:decoration-rose-700">
          {r.learner} paid for {r.kind === "check" ? "a check of a tutorial" : "look spots"}
        </Link>
      ) : (
        <Link href={`/admin/cases/${r.kind === "live" ? r.ref_id : r.id}`} className="font-semibold text-ink underline decoration-rose-700/30 underline-offset-4 hover:decoration-rose-700">
          {r.kind === "video" ? `“${r.title ?? "A tutorial"}”` : `Session with ${r.artist}`}
        </Link>
      )}
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-tag text-ink-2">
        <span className={`rounded-full px-2 py-0.5 font-semibold ${kind.tone}`}>{kind.label}</span>
        <span className="rounded-full px-2 py-0.5 font-semibold ring-1 ring-line ring-inset">{paidBy(r)}</span>
        {r.kind === "video" ? `By ${r.artist}, bought by ${r.learner}` : r.kind === "live" ? `Booked by ${r.learner}` : own ? "An artist" : r.settle_side === "learner" ? "A learner" : "An artist"}
      </span>
    </span>
  );
}

/** One of a payment's money columns: nothing shows muted, money Blurbule lost shows red, a fee the payment can't have says None. */
function TxCell({ r, part }: { r: TxRow; part: TxPart }) {
  if (part === "kept") return <span className={`font-semibold ${r.kept < 0 ? "text-danger" : "text-ink"}`}>{signed(r.kept)}</span>;
  if (part === "share") return <span className={r.share ? "text-ink" : "text-ink-2"}>{signed(r.share)}</span>;
  if (part === "card") return inApp(r) ? <span className="text-ink-2">None</span> : <span className={r.card ? "text-ink" : "text-ink-2"}>{formatUsd(r.card)}</span>;
  if (part === "apple") return inApp(r) ? <span className={r.apple ? "text-ink" : "text-ink-2"}>{formatUsd(r.apple)}</span> : <span className="text-ink-2">None</span>;
  if (part === "gstHst") return <span className={r.gstHst ? "text-ink" : "text-ink-2"}>{signed(r.gstHst)}</span>;
  if (!r.refunded_cents) return <span className="text-ink-2">None</span>;
  return (
    <span className="text-ink">
      {formatUsd(r.refunded_cents)} <span className="text-tag text-ink-2">{r.refunded_cents >= r.total_cents ? "in full" : "in part"}</span>
    </span>
  );
}

/** A bar split into its parts, with every part's amount and share printed below it, so nothing lives in the colours alone. */
function SplitBar({ parts, values, label }: { parts: readonly { key: string; label: string; colour: string }[]; values: Record<string, number>; label: string }) {
  const whole = Math.max(1, parts.reduce((s, p) => s + Math.max(0, values[p.key] ?? 0), 0));
  return (
    <>
      <div className="mt-4 flex h-6 w-full gap-[2px] overflow-hidden rounded-[6px]" role="img" aria-label={`${label}: ${parts.map((p) => `${p.label} ${formatUsd(values[p.key] ?? 0)}`).join(", ")}`}>
        {parts.map((p) =>
          (values[p.key] ?? 0) > 0 ? <span key={p.key} className="h-full first:rounded-l-[4px] last:rounded-r-[4px]" style={{ width: `${(values[p.key] / whole) * 100}%`, background: p.colour }} title={`${p.label}: ${formatUsd(values[p.key])}`} /> : null,
        )}
      </div>
      <ul role="list" className="mt-4 grid gap-x-8 gap-y-2 text-small sm:grid-cols-2 lg:grid-cols-4">
        {parts.map((p) => (
          <li key={p.key} className="flex items-center gap-2">
            <span className="size-3 shrink-0 rounded-[3px]" style={{ background: p.colour }} aria-hidden />
            <span className="text-ink-2">{p.label}</span>
            <span className="ml-auto font-semibold tabular-nums text-ink sm:ml-0">
              {formatUsd(values[p.key] ?? 0)} <span className="font-normal text-ink-2">({Math.round((Math.max(0, values[p.key] ?? 0) / whole) * 100)}%)</span>
            </span>
          </li>
        ))}
      </ul>
    </>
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
  // What Blurbule kept on the website and its share of the app's sales, together.
  const diff = b ? f.keptAll - b.keptAll : 0;
  const ap = f.app;

  // Collected and kept, month by month, for the last twelve months (in our team's time zone).
  const start12 = thisMonth.minus({ months: 11 });
  const months = Array.from({ length: 12 }, (_, i) => start12.plus({ months: i }));
  const byMonth = await Promise.all(months.map(async (m) => ({ m, f: await figures(iso(m), iso(m.plus({ months: 1 }))) })));
  // Sales and sessions, as the website's Collected counts them: on the website, and tutorial sales in the app.
  const top = Math.max(1, ...byMonth.map((x) => x.f.collected + x.f.app.tutorials));
  const appMonths = byMonth.some((x) => x.f.app.n > 0);

  const rows: TxRow[] = (await all<{
    id: string; user_id: string; kind: string; ref_id: string; paid_at: string; total_cents: number; price_cents: number; user_fee_cents: number; expert_fee_cents: number; expert_net_cents: number;
    refunded_cents: number; learner: string; artist: string; title: string | null; share: number | null; settle_side: string | null; tax_cents: number; tax_artist_cents: number;
    tax_back: number | null; fee_tax: number | null; charge_tax: number | null; provider: string | null; apple_cents: number;
  }>(
    `SELECT p.id, p.user_id, p.kind, p.ref_id, p.paid_at, p.total_cents, p.price_cents, p.user_fee_cents, p.expert_fee_cents, p.expert_net_cents, p.refunded_cents, p.settle_side,
            lu.name AS learner, au.name AS artist, l.title, p.tax_cents, p.tax_artist_cents, p.provider, p.apple_cents,
            (SELECT SUM(amount_cents) FROM ledger WHERE payment_id = p.id AND type IN ('earning','reversal')) AS share,
            (SELECT SUM(tax_cents) FROM refunds WHERE payment_id = p.id) AS tax_back,
            (SELECT -SUM(amount_cents) FROM ledger WHERE payment_id = p.id AND charge_key LIKE 'gst-fee:%') AS fee_tax,
            (SELECT -SUM(amount_cents) FROM ledger WHERE payment_id = p.id AND charge_key LIKE 'gst-charge:%') AS charge_tax
       FROM payments p JOIN users lu ON lu.id = p.user_id LEFT JOIN users au ON au.id = p.expert_id
       LEFT JOIN looks l ON p.kind = 'video' AND l.id = p.ref_id
      WHERE p.status IN ('paid','refunded') AND p.paid_at >= ? AND p.paid_at < ? AND NOT ${appTestSql("p.")}
      ORDER BY p.paid_at DESC LIMIT 300`,
    iso(from),
    iso(to),
  )).map((r) => {
    const app = r.provider === "apple";
    // A registered artist's own GST/HST is in what the learner paid and in the artist's share (their earning), not the card's.
    // Look spots: the card fee on top (what's paid less their price and the GST/HST on it). In the app, no card fee:
    // Apple's commission instead, on what it didn't refund.
    const card = app
      ? 0
      : r.kind === "settle"
        ? r.total_cents - r.price_cents
        : r.kind === "spots" || r.kind === "check"
          ? r.total_cents - r.price_cents - r.tax_cents
          : r.total_cents - r.tax_cents - r.tax_artist_cents - r.user_fee_cents - r.expert_fee_cents - r.expert_net_cents;
    const apple = app && r.refunded_cents < r.total_cents ? Number(r.apple_cents) : 0;
    const share = r.share ?? 0;
    // GST/HST, as cash-figures counts it: the learner's less refunds, on our fees while the sale stands, and on the
    // artist's cancellation or no-show fee for it.
    const gstHst = Number(r.tax_cents) - Number(r.tax_back ?? 0) + (share > 0 ? Number(r.fee_tax ?? 0) : 0) + Number(r.charge_tax ?? 0);
    return { ...r, card, apple, share, gstHst, kept: r.total_cents - card - apple - r.refunded_cents - share - gstHst };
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
    (t, r) => ({ total: t.total + r.total_cents, card: t.card + r.card, apple: t.apple + r.apple, share: t.share + r.share, refunded: t.refunded + r.refunded_cents, kept: t.kept + r.kept, gstHst: t.gstHst + r.gstHst }),
    { total: 0, card: 0, apple: 0, share: 0, refunded: 0, kept: 0, gstHst: 0 },
  );
  const totalOf: Record<TxPart, number> = { share: totals.share, kept: totals.kept, card: totals.card, apple: totals.apple, refunded: totals.refunded, gstHst: totals.gstHst };

  // GST/HST shows once Blurbule charges it, or once there's some in what's shown. With Quebec's QST or a provincial
  // sales tax in it too (lib/sales-tax.ts PROVINCIAL_TAX), it's called sales tax: Tax reports splits it.
  const taxShown =
    chargesGstHst() || chargesProvincialTax() || f.gstHst !== 0 || ap.gstHst !== 0 || byMonth.some((x) => x.f.gstHst !== 0 || x.f.app.gstHst !== 0) || rows.some((r) => r.gstHst !== 0);
  const withPtax = chargesProvincialTax() || !!(await one("SELECT 1 FROM payments WHERE ptax_cents > 0 LIMIT 1"));
  const taxWord = withPtax ? "Sales tax" : "GST/HST";
  const named = <P extends { key: string; label: string }>(p: P) => ({ ...p, label: p.key === "gstHst" ? taxWord : p.label });
  const shownParts = PARTS.filter((p) => p.key !== "gstHst" || taxShown).map(named);
  const appParts = APP_PARTS.filter((p) => p.key !== "gstHst" || taxShown).map(named);
  // The app's column only once there's a sale in the app among these payments.
  const anyApp = rows.some(inApp);
  const txParts = TX_PARTS.filter((p) => (p.key !== "gstHst" || taxShown) && (p.key !== "apple" || anyApp)).map(named);
  const day = (s: string) => formatInZone(s, tz, { month: "short", day: "numeric", year: "numeric" });
  const periodWords = PERIODS[period].toLowerCase();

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
        Sales in the iPhone app have their own part, since Apple takes its commission and pays Blurbule later.
      </PageIntro>

      <div className="mt-6">
        <Pills label="Period" items={(Object.keys(PERIODS) as Period[]).map((p) => ({ label: PERIODS[p], href: p === "month" ? "/admin/cash-flow" : `/admin/cash-flow?period=${p}`, current: p === period }))} />
      </div>

      <section aria-label="Blurbule kept" className="mt-8">
        <p className="text-label font-semibold text-ink-2">Blurbule kept, {periodWords} (estimated)</p>
        <p className="display mt-1 text-[56px] leading-none tabular-nums text-ink">{signed(f.keptAll)}</p>
        {b && (
          <p className={`mt-2 text-small font-semibold ${diff < 0 ? "text-rose-700" : "text-sage"}`}>
            {diff === 0 ? `The same as ${beforeWords}` : `${diff < 0 ? "Down" : "Up"} ${formatUsd(Math.abs(diff))} ${beforeWords}`}
            <span className="font-normal text-ink-2"> ({signed(b.keptAll)} then)</span>
          </p>
        )}
        {(ap.n > 0 || ap.kept !== 0) && (
          <p className="mt-1 text-small text-ink-2">
            {signed(f.kept)} on the website and {signed(ap.kept)} from the app.
          </p>
        )}
      </section>

      <section aria-labelledby="web-h" className="mt-12">
        <h3 id="web-h" className="display display-4 text-ink">
          On the website
        </h3>
        <p className="mt-1 text-small text-ink-2">Paid by card.</p>
        <Stats
          label="Money in and out on the website"
          items={[
            { label: "Collected", value: formatUsd(f.collected), note: `${f.sales === 1 ? "1 sale or session" : `${f.sales} sales and sessions`}${f.debts ? `, plus ${formatUsd(f.debts)} of debts paid back` : ""}${f.spots ? `${f.debts ? " and" : ", plus"} ${formatUsd(f.spots)} for look spots (${f.spotsN} payment${f.spotsN === 1 ? "" : "s"})` : ""}${f.checks ? `${f.debts || f.spots ? " and" : ", plus"} ${formatUsd(f.checks)} for tutorial checks (${f.checksN} payment${f.checksN === 1 ? "" : "s"})` : ""}` },
            { label: "Card processing", value: formatUsd(f.card), note: `Estimated: ${CARD_RATE} a payment. Stripe keeps its fees even on refunds` },
            { label: "Artists’ share", value: signed(f.artists), note: `Earned, less what was taken back` },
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
        <h4 className="mt-8 font-semibold text-ink">Where the money went</h4>
        {f.collected + f.debts + f.spots + f.checks === 0 ? (
          <p className="mt-3 border-y border-line py-5 text-small text-ink-2">Nothing came in on the website {periodWords}.</p>
        ) : (
          <>
            <SplitBar
              parts={shownParts}
              label="Where the website’s money went"
              values={{ artists: Math.max(0, f.artists), card: f.card, refunded: f.refunded, kept: Math.max(0, f.kept), gstHst: Math.max(0, f.gstHst) }}
            />
            {f.kept < 0 && <p className="mt-3 text-label text-rose-700">Blurbule paid out more than it kept on the website: {signed(f.kept)}.</p>}
          </>
        )}
      </section>

      <section aria-labelledby="app-h" className="mt-12">
        <h3 id="app-h" className="display display-4 text-ink">
          In the app
        </h3>
        <p className="mt-1 max-w-[48rem] text-small text-ink-2">
          Paid through Apple in the iPhone app. Apple keeps {APPLE_RATE} and pays Blurbule within about 45 days of the end of its month, so these are estimates until its statement.
        </p>
        {ap.n === 0 ? (
          <p className="mt-4 border-y border-line py-5 text-small text-ink-2">Nothing was paid in the app {periodWords}.</p>
        ) : (
          <>
            <Stats
              label="Money in the app"
              items={[
                {
                  label: "Paid in the app",
                  value: formatUsd(ap.paid),
                  note: listed([
                    ...(ap.tutorialsN ? [many(ap.tutorialsN, "tutorial sale", "tutorial sales")] : []),
                    ...(ap.spotsN ? [many(ap.spotsN, "look spot payment", "look spot payments")] : []),
                    ...(ap.checksN ? [many(ap.checksN, "tutorial check", "tutorial checks")] : []),
                  ]),
                },
                { label: "Apple’s commission", value: formatUsd(ap.apple), note: `${APPLE_RATE} of each sale${ap.refunded ? `. Apple refunded ${formatUsd(ap.refunded)}` : ""}` },
                { label: "Artists’ share", value: signed(ap.artists), note: "Sent once Apple pays Blurbule" },
                { label: "Blurbule’s share", value: signed(ap.kept), note: "Estimated until Apple’s statement" },
              ]}
            />
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3">
              <p className="text-small text-ink-2">
                Apple has paid <span className="font-semibold tabular-nums text-ink">{formatUsd(ap.applePaid)}</span> for these and still owes{" "}
                <span className="font-semibold tabular-nums text-ink">{formatUsd(ap.appleOwes)}</span>.
              </p>
              {ap.appleOwes > 0 && (
                <Link href="/admin/payments#apple-paid" className="btn btn-secondary btn-sm">
                  Record Apple’s payment
                </Link>
              )}
            </div>
            <h4 className="mt-8 font-semibold text-ink">Where the money went</h4>
            <SplitBar
              parts={appParts}
              label="Where the app’s money went"
              values={{ artists: Math.max(0, ap.artists), kept: Math.max(0, ap.kept), apple: ap.apple, refunded: ap.refunded, gstHst: Math.max(0, ap.gstHst) }}
            />
          </>
        )}
        {ap.tests > 0 && (
          <p className="mt-3 text-label text-ink-2">
            {ap.tests === 1 ? "1 test purchase" : `${ap.tests} test purchases`} in the app (TestFlight, App Review or Xcode) {ap.tests === 1 ? "isn’t" : "aren’t"} counted.
          </p>
        )}
      </section>

      <section aria-labelledby="out-h" className="mt-12">
        <h3 id="out-h" className="display display-4 text-ink">
          Paid out to artists
        </h3>
        <p className="display mt-3 text-[32px] leading-none tabular-nums text-ink">{formatUsd(f.payouts)}</p>
        <p className="mt-2 text-small text-ink-2">
          {many(f.payoutsN, "Wise transfer", "Wise transfers")} {periodWords}, for sales on the website and in the app. Artists paid {formatUsd(f.payoutFees)} in Wise’s fees.
        </p>
      </section>

      <section aria-labelledby="months-h" className="mt-12">
        <h3 id="months-h" className="display display-4 text-ink">
          Collected by month
        </h3>
        <p className="mt-1 text-small text-ink-2">Sales and sessions, the last twelve months. Point at a month to see it.</p>
        {appMonths && (
          <ul role="list" className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-small text-ink-2">
            <li className="flex items-center gap-2">
              <span className="size-3 shrink-0 rounded-[3px] bg-rose-700" aria-hidden />
              On the website
            </li>
            <li className="flex items-center gap-2">
              <span className="size-3 shrink-0 rounded-[3px]" style={{ background: COLOUR.app }} aria-hidden />
              In the app
            </li>
          </ul>
        )}
        <div className="mt-6 flex h-48 items-end gap-2 border-b border-line-strong" role="list" aria-label="Collected each month">
          {byMonth.map(({ m, f: mf }) => {
            const web = mf.collected;
            const app = mf.app.tutorials;
            const total = web + app;
            return (
              <div
                key={m.toISODate()}
                role="listitem"
                tabIndex={0}
                aria-label={`${m.toFormat("LLLL yyyy")}: ${formatUsd(web)} collected on the website${appMonths ? `, ${formatUsd(app)} in the app` : ""}, ${signed(mf.keptAll)} kept`}
                className="group relative flex h-full flex-1 items-end justify-center rounded-t-[4px] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rose-700)]"
              >
                {/* Stacked: the website's at the bottom, the app's above it, a 2px gap between, the top end rounded. */}
                <span className="flex w-full max-w-[44px] flex-col justify-end gap-[2px] transition-opacity group-hover:opacity-80" style={{ height: `${Math.max(total ? 2 : 0, (total / top) * 100)}%` }}>
                  {app > 0 && <span className="min-h-[2px] w-full rounded-t-[4px]" style={{ flexGrow: app, flexBasis: 0, background: COLOUR.app }} />}
                  {web > 0 && <span className={`min-h-[2px] w-full bg-rose-700 ${app > 0 ? "" : "rounded-t-[4px]"}`} style={{ flexGrow: web, flexBasis: 0 }} />}
                </span>
                <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 hidden -translate-x-1/2 rounded-[10px] bg-ink px-3 py-2 text-[12px] whitespace-nowrap text-white group-hover:block group-focus-visible:block">
                  <span className="block font-semibold">{m.toFormat("LLLL yyyy")}</span>
                  <span className="block">{formatUsd(web)} on the website</span>
                  {appMonths && <span className="block">{formatUsd(app)} in the app</span>}
                  <span className="block">{signed(mf.keptAll)} kept</span>
                </span>
              </div>
            );
          })}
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
            <table className={`w-full border-separate border-spacing-0 text-small ${appMonths ? "min-w-[52rem]" : "min-w-[40rem]"}`}>
              <thead className="text-left align-bottom text-label text-ink-2">
                {appMonths && (
                  <tr>
                    <td className="py-0" />
                    <th scope="colgroup" colSpan={1 + shownParts.length} className="px-4 pt-3 pb-1 font-semibold text-ink">
                      On the website
                    </th>
                    <th scope="colgroup" colSpan={2} className="border-l border-line px-4 pt-3 pb-1 pr-5 font-semibold text-ink">
                      In the app
                    </th>
                  </tr>
                )}
                <tr className="[&>th]:border-b [&>th]:border-line">
                  <th scope="col" className="py-3 pr-4 pl-5 font-semibold">Month</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">Collected</th>
                  {shownParts.map((p, i) => (
                    <th key={p.key} scope="col" className={`px-4 py-3 text-right font-semibold whitespace-nowrap ${!appMonths && i === shownParts.length - 1 ? "pr-5" : ""}`}>
                      <span className="inline-flex items-center gap-1.5">
                        <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: p.colour }} />
                        {p.label}
                      </span>
                    </th>
                  ))}
                  {appMonths && (
                    <>
                      <th scope="col" className="border-l border-line px-4 py-3 text-right font-semibold whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: COLOUR.app }} />
                          Tutorial sales
                        </span>
                      </th>
                      <th scope="col" className="px-4 py-3 pr-5 text-right font-semibold whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: COLOUR.kept }} />
                          Blurbule’s share
                        </span>
                      </th>
                    </>
                  )}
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
                    <td className={`px-4 py-3 ${taxShown || appMonths ? "" : "pr-5"} text-right ${mf.refunded ? "text-ink" : "text-ink-2"}`}>{formatUsd(mf.refunded)}</td>
                    {taxShown && <td className={`px-4 py-3 ${appMonths ? "" : "pr-5"} text-right ${mf.gstHst ? "text-ink" : "text-ink-2"}`}>{signed(mf.gstHst)}</td>}
                    {appMonths && (
                      <>
                        <td className={`border-l border-line px-4 py-3 text-right ${mf.app.tutorials ? "text-ink" : "text-ink-2"}`}>{formatUsd(mf.app.tutorials)}</td>
                        <td className={`px-4 py-3 pr-5 text-right font-semibold ${mf.app.kept < 0 ? "text-danger" : mf.app.kept ? "text-ink" : "text-ink-2"}`}>{signed(mf.app.kept)}</td>
                      </>
                    )}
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
          card processing (estimated) or Apple’s commission, and refunds. Open one for its case file.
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
          <p className="mt-4 border-y border-line py-5 text-small text-ink-2">{rows.length ? "None of these in this period." : `No payments ${periodWords}.`}</p>
        ) : (
          <>
            {/* Phone and tablet: a card per payment, with its parts (a card payment has no Apple commission, a sale in the app no card processing). */}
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
                    {txParts
                      .filter((part) => (inApp(r) ? part.key !== "card" : part.key !== "apple"))
                      .map((part) => (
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
                    {txParts.map((part, i) => (
                      <td
                        key={part.key}
                        className={`px-4 py-3.5 text-right ${i === 0 ? "border-l border-line" : ""} ${i === txParts.length - 1 ? "pr-5" : ""} ${part.key === "kept" && totals.kept < 0 ? "text-danger" : ""}`}
                      >
                        {part.key === "card" || part.key === "apple" || part.key === "refunded" ? formatUsd(totalOf[part.key]) : signed(totalOf[part.key])}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        )}
        {ap.tests > 0 && (
          <p className="mt-3 text-label text-ink-2">
            {ap.tests === 1 ? "1 test purchase" : `${ap.tests} test purchases`} in the app {ap.tests === 1 ? "isn’t" : "aren’t"} listed.
          </p>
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
