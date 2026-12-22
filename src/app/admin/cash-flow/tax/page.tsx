import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { requireUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { formatUsd } from "@/lib/money";
import { BackLink, PageSkeleton } from "@/components/ui";
import { PageIntro, Pills } from "@/components/admin/Dash";
import { gstByProvince, partXxSellers, provincialByProvince, PROVINCIAL_TAXES, t4aArtists } from "@/lib/tax-reports";
import { countryName } from "@/lib/countries";
import { gstHstNumber, gstHstNumberMistyped, provincialNumber, provincialNumbersMistyped } from "@/lib/sales-tax";

export const metadata = { title: "Tax reports" };

/** Cents as dollars, and the same in Canadian dollars at the rate given (US$1 = rate C$). */
const cad = (cents: number, rate: number | null) => (rate ? `C$${(Math.round(cents * rate) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "");

/** A table with no rows shows only its one line: its headings would run off a phone's screen for nothing. */
const Empty = ({ children }: { children: ReactNode }) => <p className="card mt-4 p-5 text-small text-ink-2">{children}</p>;

/**
 * What MAPL TECH reports about Blurbule each year (the user, 2026-12-15): GST/HST by province, Canada's platform report
 * on artists' live sessions (Part XX, by January 31), and T4A slips for artists living in Canada (by the end of
 * February). Figures from the records, in US dollars; each section downloads as a spreadsheet (route.ts beside this).
 */
async function TaxReports({ searchParams }: { searchParams: PageProps<"/admin/cash-flow/tax">["searchParams"] }) {
  await requireUser(["admin"], "/admin/cash-flow/tax");
  const sp = await searchParams;
  const now = new Date().getUTCFullYear();
  const first = Number((await one<{ y: string | null }>("SELECT MIN(paid_at) AS y FROM payments WHERE paid_at IS NOT NULL"))?.y?.slice(0, 4)) || now;
  const years = Array.from({ length: Math.max(1, now - first + 1) }, (_, i) => now - i);
  const year = typeof sp.year === "string" && years.includes(Number(sp.year)) ? Number(sp.year) : now;
  // The exchange rate, US$1 in Canadian dollars, for the T4A threshold: typed in, as the CRA takes the Bank of Canada's.
  const rateIn = typeof sp.rate === "string" ? Number(sp.rate) : NaN;
  const rate = rateIn > 0.5 && rateIn < 3 ? rateIn : null;

  const gst = await gstByProvince(year);
  // Quebec's QST and the provincial sales taxes, each on once its number is set (lib/sales-tax.ts PROVINCIAL_TAX).
  const ptax = await provincialByProvince(year);
  const ptaxOn = PROVINCIAL_TAXES.map((t) => ({ ...t, number: provincialNumber(t.province) }));
  const ptaxMistyped = new Set<string>(provincialNumbersMistyped());
  const ptaxTotals = ptax.reduce((t, r) => ({ charged: t.charged + r.charged, back: t.back + r.back, net: t.net + r.net }), { charged: 0, back: 0, net: 0 });
  const sellers = await partXxSellers(year);
  const t4a = await t4aArtists(year);
  const reportable = sellers.filter((s) => s.reportable);
  // Artists paid for live sessions who never gave their tax information: where they live, so whether they're reported, isn't known.
  const unknown = sellers.filter((s) => !s.country);
  const totals = gst.reduce((t, r) => ({ charged: t.charged + r.charged, back: t.back + r.back, fees: t.fees + r.fees, net: t.net + r.net }), { charged: 0, back: 0, fees: 0, net: 0 });
  const href = (y: number) => `/admin/cash-flow/tax?year=${y}${rate ? `&rate=${rate}` : ""}`;
  const download = (kind: string) => `/admin/cash-flow/tax/${kind}?year=${year}${rate ? `&rate=${rate}` : ""}`;
  const number = gstHstNumber();
  const mistyped = gstHstNumberMistyped();

  return (
    <div className="container-page pt-10 pb-20">
      <BackLink href="/admin/cash-flow">Cash flow</BackLink>
      <PageIntro title="Tax reports">
        What Canada’s tax rules ask MAPL TECH to report each year, from Blurbule’s records. Amounts are in US dollars, as
        charged; the returns are in Canadian dollars. Check every figure with your accountant before filing.
      </PageIntro>
      <div className="mt-6">
        <Pills label="Year" items={years.map((y) => ({ label: String(y), href: href(y), current: y === year }))} />
      </div>

      <section aria-labelledby="gst-h" className="mt-10">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h3 id="gst-h" className="display display-4 text-ink">GST/HST, {year}</h3>
          <a className="btn btn-secondary btn-sm" href={download("gst")}>Download spreadsheet</a>
        </div>
        <p className="mt-1 max-w-[48rem] text-small text-ink-2">
          {number
            ? `Charged under GST/HST number ${number}.`
            : mistyped
              ? "Not charged."
              : "Not charged yet: it starts once MAPL TECH’s GST/HST number is set (GST_HST_NUMBER)."}{" "}
          By the
          learner’s province, and the artist’s for the GST/HST on our fees, cancellation and no-show fees included. Quebec’s QST and the sales taxes of British
          Columbia, Saskatchewan and Manitoba are apart, below.
        </p>
        {mistyped && (
          <p className="notice notice-error mt-3 max-w-[48rem] font-semibold">
            The GST/HST number in the site’s settings (GST_HST_NUMBER) isn’t a valid one, so no GST/HST is being charged. Correct
            it: 9 digits, RT and 4 more, as on MAPL TECH’s letter from the Canada Revenue Agency.
          </p>
        )}
        {/* Each table scrolls sideways on a phone. */}
        {gst.length ? (
          <div className="relative card mt-4 overflow-x-auto">
            <table className="w-full min-w-[40rem] border-separate border-spacing-0 text-small">
              <thead className="text-left text-label text-ink-2 [&_th]:border-b [&_th]:border-line">
                <tr>
                  <th scope="col" className="py-3 pr-4 pl-5 font-semibold">Province</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Rate</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">Charged to learners</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">Back with refunds</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">On our fees to artists</th>
                  <th scope="col" className="px-4 py-3 pr-5 text-right font-semibold">Owed</th>
                </tr>
              </thead>
              <tbody className="tabular-nums [&_td]:border-b [&_td]:border-line [&_th]:border-b [&_th]:border-line">
                {gst.map((r) => (
                  <tr key={r.province}>
                    <th scope="row" className="py-3 pr-4 pl-5 text-left font-normal text-ink">{r.name}</th>
                    <td className="px-4 py-3 text-ink-2">{r.rate}</td>
                    <td className="px-4 py-3 text-right text-ink">{formatUsd(r.charged)}</td>
                    <td className="px-4 py-3 text-right text-ink">{r.back ? `−${formatUsd(r.back)}` : formatUsd(0)}</td>
                    <td className="px-4 py-3 text-right text-ink">{formatUsd(r.fees)}</td>
                    <td className="px-4 py-3 pr-5 text-right font-semibold text-ink">{formatUsd(r.net)}</td>
                  </tr>
                ))}
              </tbody>
              {gst.length > 1 && (
                <tfoot className="font-semibold tabular-nums text-ink">
                  <tr>
                    <th scope="row" colSpan={2} className="py-3 pr-4 pl-5 text-left">All provinces</th>
                    <td className="px-4 py-3 text-right">{formatUsd(totals.charged)}</td>
                    <td className="px-4 py-3 text-right">{totals.back ? `−${formatUsd(totals.back)}` : formatUsd(0)}</td>
                    <td className="px-4 py-3 text-right">{formatUsd(totals.fees)}</td>
                    <td className="px-4 py-3 pr-5 text-right">{formatUsd(totals.net)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        ) : (
          <Empty>No GST/HST in {year}.</Empty>
        )}
      </section>

      <section aria-labelledby="pst-h" className="mt-12">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h3 id="pst-h" className="display display-4 text-ink">QST and provincial sales taxes, {year}</h3>
          <a className="btn btn-secondary btn-sm" href={download("provincial")}>Download spreadsheet</a>
        </div>
        <p className="mt-1 max-w-[48rem] text-small text-ink-2">
          Worked out from the learner’s billing address, like GST/HST, and returned to each province apart from it. Each is
          charged only once MAPL TECH’s number for it is in the site’s settings:
        </p>
        <ul role="list" className="mt-3 grid max-w-[48rem] gap-1 text-small text-ink-2">
          {ptaxOn.map((t) => (
            <li key={t.province}>
              <span className="font-semibold text-ink">{t.name}</span>: {t.tax} {t.rate} on {t.on}.{" "}
              {t.number ? `Charged under number ${t.number}.` : ptaxMistyped.has(t.province) ? "Not charged: the number isn’t a valid one." : `Not charged yet (${t.setting}).`}
            </li>
          ))}
        </ul>
        {ptaxMistyped.size > 0 && (
          <p className="notice notice-error mt-3 max-w-[48rem] font-semibold">
            A provincial tax number in the site’s settings isn’t written as one ({[...ptaxMistyped].map((p) => PROVINCIAL_TAXES.find((t) => t.province === p)?.setting).join(", ")}), so
            that tax isn’t being charged. Copy it from the province’s letter.
          </p>
        )}
        {ptax.length ? (
          <div className="relative card mt-4 overflow-x-auto">
            <table className="w-full min-w-[36rem] border-separate border-spacing-0 text-small">
              <thead className="text-left text-label text-ink-2 [&_th]:border-b [&_th]:border-line">
                <tr>
                  <th scope="col" className="py-3 pr-4 pl-5 font-semibold">Province</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Tax</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">Charged to learners</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">Back with refunds</th>
                  <th scope="col" className="px-4 py-3 pr-5 text-right font-semibold">Owed</th>
                </tr>
              </thead>
              <tbody className="tabular-nums [&_td]:border-b [&_td]:border-line [&_th]:border-b [&_th]:border-line">
                {ptax.map((r) => (
                  <tr key={r.province}>
                    <th scope="row" className="py-3 pr-4 pl-5 text-left font-normal text-ink">{r.name}</th>
                    <td className="px-4 py-3 text-ink-2">{r.tax}</td>
                    <td className="px-4 py-3 text-right text-ink">{formatUsd(r.charged)}</td>
                    <td className="px-4 py-3 text-right text-ink">{r.back ? `−${formatUsd(r.back)}` : formatUsd(0)}</td>
                    <td className="px-4 py-3 pr-5 text-right font-semibold text-ink">{formatUsd(r.net)}</td>
                  </tr>
                ))}
              </tbody>
              {ptax.length > 1 && (
                <tfoot className="font-semibold tabular-nums text-ink">
                  <tr>
                    <th scope="row" colSpan={2} className="py-3 pr-4 pl-5 text-left">All provinces</th>
                    <td className="px-4 py-3 text-right">{formatUsd(ptaxTotals.charged)}</td>
                    <td className="px-4 py-3 text-right">{ptaxTotals.back ? `−${formatUsd(ptaxTotals.back)}` : formatUsd(0)}</td>
                    <td className="px-4 py-3 pr-5 text-right">{formatUsd(ptaxTotals.net)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        ) : (
          <Empty>No QST or provincial sales tax in {year}.</Empty>
        )}
      </section>

      <section aria-labelledby="xx-h" className="mt-12">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h3 id="xx-h" className="display display-4 text-ink">Platform report (Part XX), {year}</h3>
          <a className="btn btn-secondary btn-sm" href={download("part-xx")}>Download spreadsheet</a>
        </div>
        <p className="mt-1 max-w-[48rem] text-small text-ink-2">
          Artists paid for live sessions, by quarter: their share after our fees, less refunds, with a registered artist’s own
          GST/HST that we passed to them (the spreadsheet also gives it on its own). Tutorials aren’t reported. Due
          to the Canada Revenue Agency by January 31, {year + 1}, with a copy to each artist reported by the same day. The
          spreadsheet has their full tax numbers and dates of birth, so keep it private. Downloading it is logged.
        </p>
        {sellers.length ? (
          <div className="relative card mt-4 overflow-x-auto">
            <table className="w-full min-w-[44rem] border-separate border-spacing-0 text-small">
              <thead className="text-left text-label text-ink-2 [&_th]:border-b [&_th]:border-line">
                <tr>
                  <th scope="col" className="py-3 pr-4 pl-5 font-semibold">Artist</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Lives in</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Reported</th>
                  {[1, 2, 3, 4].map((q) => (
                    <th key={q} scope="col" className="px-4 py-3 text-right font-semibold">Q{q}</th>
                  ))}
                  <th scope="col" className="px-4 py-3 pr-5 text-right font-semibold">Sessions</th>
                </tr>
              </thead>
              <tbody className="tabular-nums [&_td]:border-b [&_td]:border-line [&_th]:border-b [&_th]:border-line">
                {sellers.map((s) => (
                  <tr key={s.expertId}>
                    <th scope="row" className="py-3 pr-4 pl-5 text-left font-normal">
                      <Link className="text-ink underline underline-offset-4" href={`/admin/people/${s.expertId}`}>{s.name || "No name given"}</Link>
                    </th>
                    <td className="px-4 py-3 text-ink-2">{countryName(s.country) || "Not given"}</td>
                    <td className="px-4 py-3 text-ink">{!s.country ? "Not known" : s.reportable ? "Yes" : "No"}</td>
                    {s.quarters.map((q, i) => (
                      <td key={i} className={`px-4 py-3 text-right ${q.consideration ? "text-ink" : "text-ink-2"}`}>{formatUsd(q.consideration)}</td>
                    ))}
                    <td className="px-4 py-3 pr-5 text-right text-ink">{s.quarters.reduce((n, q) => n + q.sessions, 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>No live sessions paid in {year}.</Empty>
        )}
        <p className="mt-3 text-label text-ink-2">
          {reportable.length === 1 ? "1 artist to report" : `${reportable.length} artists to report`}: those living in Canada or a country that
          exchanges these reports with Canada. If none, there’s no return to file.
        </p>
        {unknown.length > 0 && (
          <p className="mt-2 text-label font-semibold text-ink">
            {unknown.length === 1 ? "1 artist hasn’t" : `${unknown.length} artists haven’t`} given their tax information, so it isn’t known whether
            they’re reported. Ask them for it before filing.
          </p>
        )}
      </section>

      <section aria-labelledby="t4a-h" className="mt-12">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h3 id="t4a-h" className="display display-4 text-ink">T4A slips, {year}</h3>
          <a className="btn btn-secondary btn-sm" href={download("t4a")}>Download spreadsheet</a>
        </div>
        <p className="mt-1 max-w-[48rem] text-small text-ink-2">
          Artists living in Canada, paid for live sessions in {year}: a T4A slip (box 048) for each paid more than C$500 in the
          year, without GST/HST, due by the end of February {year + 1}. Type in the year’s exchange rate to see it in Canadian dollars.
        </p>
        <form className="mt-4 flex flex-wrap items-end gap-3" action="/admin/cash-flow/tax">
          <input type="hidden" name="year" value={year} />
          <div>
            <label htmlFor="rate" className="field-label">US$1 in Canadian dollars</label>
            <input id="rate" name="rate" className="input w-36 tabular-nums" inputMode="decimal" defaultValue={rate ?? ""} placeholder="1.37" />
          </div>
          <button className="btn btn-secondary">Convert</button>
        </form>
        {t4a.length ? (
          <div className="relative card mt-4 overflow-x-auto">
            <table className="w-full min-w-[36rem] border-separate border-spacing-0 text-small">
              <thead className="text-left text-label text-ink-2 [&_th]:border-b [&_th]:border-line">
                <tr>
                  <th scope="col" className="py-3 pr-4 pl-5 font-semibold">Artist</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">Sessions</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">Paid</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">In Canadian dollars</th>
                  <th scope="col" className="px-4 py-3 pr-5 font-semibold">Slip</th>
                </tr>
              </thead>
              <tbody className="tabular-nums [&_td]:border-b [&_td]:border-line [&_th]:border-b [&_th]:border-line">
                {t4a.map((a) => (
                  <tr key={a.expertId}>
                    <th scope="row" className="py-3 pr-4 pl-5 text-left font-normal">
                      <Link className="text-ink underline underline-offset-4" href={`/admin/people/${a.expertId}`}>{a.name}</Link>
                    </th>
                    <td className="px-4 py-3 text-right text-ink">{a.sessions}</td>
                    <td className="px-4 py-3 text-right text-ink">{formatUsd(a.cents)}</td>
                    <td className="px-4 py-3 text-right text-ink">{cad(a.cents, rate) || "Type in the rate"}</td>
                    <td className="px-4 py-3 pr-5 text-ink">{rate ? (a.cents * rate > 50_000 ? "Needed" : "Not needed") : "Type in the rate"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>No artist living in Canada was paid for live sessions in {year}.</Empty>
        )}
        {unknown.length > 0 && (
          <p className="mt-3 text-label font-semibold text-ink">
            Not listed: {unknown.length === 1 ? "1 artist who hasn’t" : `${unknown.length} artists who haven’t`} given their tax information. Ask them
            for it before making the slips.
          </p>
        )}
      </section>
    </div>
  );
}

export default function TaxReportsPage(props: PageProps<"/admin/cash-flow/tax">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <TaxReports searchParams={props.searchParams} />
    </Suspense>
  );
}
