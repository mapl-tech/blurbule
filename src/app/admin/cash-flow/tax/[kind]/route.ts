import { getCurrentUser } from "@/lib/auth";
import { logAdmin } from "@/lib/admin-log";
import { gstByProvince, partXxSellers, provincialByProvince, t4aArtists } from "@/lib/tax-reports";
import { countryName } from "@/lib/countries";

// The Tax reports page's spreadsheets (admin/cash-flow/tax), as CSV: GST/HST by province, the QST and provincial sales
// taxes, the Part XX list (with full
// tax numbers and dates of birth: admins only, never kept by a browser or a cache, and every download logged), and the
// T4A list. Amounts in US dollars, and in Canadian dollars at the rate given.

const KINDS = { gst: "GST/HST by province", provincial: "QST and provincial sales taxes", "part-xx": "Part XX platform report", t4a: "T4A slips" } as const;
type Kind = keyof typeof KINDS;

/** A spreadsheet cell: quoted, with quotes doubled, and a leading = + - @ made harmless. */
const cell = (v: string | number | null | undefined) => {
  const s = v === null || v === undefined ? "" : String(v);
  return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};
const dollars = (cents: number) => (cents / 100).toFixed(2);
const csv = (rows: (string | number | null | undefined)[][]) => rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";

export async function GET(req: Request, ctx: RouteContext<"/admin/cash-flow/tax/[kind]">) {
  const me = await getCurrentUser();
  if (!me || me.role !== "admin") return new Response("Not found", { status: 404 });
  const { kind } = await ctx.params;
  if (!Object.hasOwn(KINDS, kind)) return new Response("Not found", { status: 404 });
  const url = new URL(req.url);
  const now = new Date().getUTCFullYear();
  const y = Number(url.searchParams.get("year"));
  const year = Number.isInteger(y) && y >= 2024 && y <= now ? y : now;
  const r = Number(url.searchParams.get("rate"));
  const rate = r > 0.5 && r < 3 ? r : null;
  const inCad = (cents: number) => (rate ? (Math.round(cents * rate) / 100).toFixed(2) : "");

  let rows: (string | number | null | undefined)[][];
  if ((kind as Kind) === "gst") {
    rows = [["Province", "Rate", "Sales", "Charged to learners (USD)", "Back with refunds (USD)", "On our fees to artists (USD)", "Owed (USD)", rate ? `Owed (CAD at ${rate})` : "Owed (CAD)"]];
    for (const g of await gstByProvince(year)) rows.push([g.name, g.rate, g.sales, dollars(g.charged), dollars(g.back), dollars(g.fees), dollars(g.net), inCad(g.net)]);
  } else if ((kind as Kind) === "provincial") {
    rows = [["Province", "Tax", "Sales", "Charged to learners (USD)", "Back with refunds (USD)", "Owed (USD)", rate ? `Owed (CAD at ${rate})` : "Owed (CAD)"]];
    for (const g of await provincialByProvince(year)) rows.push([g.name, g.tax, g.sales, dollars(g.charged), dollars(g.back), dollars(g.net), inCad(g.net)]);
  } else if ((kind as Kind) === "part-xx") {
    rows = [[
      "Reported", "Legal name", "First name", "Last name", "Date of birth", "Address", "Country of residence", "Tax number", "Issued by", "No tax number issued",
      "GST/HST number", "Account paid into", ...[1, 2, 3, 4].flatMap((q) => [`Q${q} paid or credited (USD)`, `Q${q} sessions`, `Q${q} fees and taxes (USD)`]),
      "Their own GST/HST passed to them, included in the quarters (USD)",
    ]];
    for (const s of await partXxSellers(year, true)) {
      rows.push([
        // No tax information given: where the artist lives, so whether they're reported, isn't known yet.
        !s.country ? "Not known: ask for their tax information" : s.reportable ? "Yes" : "No", s.name, s.firstName, s.lastName, s.birthDate, s.address, countryName(s.country), s.tin, s.tinCountry ? countryName(s.tinCountry) : "",
        s.noTin ? "Yes" : "", s.gstNumber, s.account, ...s.quarters.flatMap((q) => [dollars(q.consideration), q.sessions, dollars(q.fees)]),
        dollars(s.ownTax),
      ]);
    }
  } else {
    rows = [["Artist", "Sessions", "Paid (USD)", rate ? `Paid (CAD at ${rate})` : "Paid (CAD)", "T4A slip"]];
    for (const a of await t4aArtists(year)) {
      rows.push([a.name, a.sessions, dollars(a.cents), inCad(a.cents), rate ? (a.cents * rate > 50_000 ? "Needed" : "Not needed") : "Type in the rate"]);
    }
  }
  await logAdmin(me.id, "tax_export", `Downloaded the ${KINDS[kind as Kind]} spreadsheet for ${year}`);
  return new Response(csv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="blurbule-${kind}-${year}.csv"`,
      "Cache-Control": "no-store, private",
    },
  });
}
