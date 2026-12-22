import "server-only";
import { all } from "./db";
import { CA_PROVINCES } from "./tax-text";
import { GST_HST, PROVINCIAL_TAX } from "./sales-tax";
import { partXxReportable, quarterOf } from "./part-xx";
import { unseal } from "./sealed";

// What MAPL TECH reports about Blurbule each year (admin Cash flow › Tax reports, the user, 2026-12-15): GST/HST by
// province, the Part XX return on artists' live sessions, and T4A slips. Built from the records, in US dollars as
// charged; MAPL TECH's accountant converts and files them. Rules in lib/sales-tax.ts and lib/part-xx.ts.

const yearRange = (year: number) => [`${year}-01-01T00:00:00.000Z`, `${year + 1}-01-01T00:00:00.000Z`] as const;

/**
 * GST/HST by province in a year, in cents: what learners were charged on payments made that year, what went back with
 * refunds made that year, and what came off artists' shares for it on our fees (lib/payments.applyArtistFeeTax). A
 * payment's tax_cents holds the province's own tax too (QST, PST or RST, its ptax_cents): that's apart, in
 * provincialByProvince. A session's refund that kept a fee can give back less than none of ours (payments.keptFeeTax:
 * the fee's tax is more than we charged on our own fees), which counts here as tax we owe.
 */
export async function gstByProvince(year: number) {
  const [from, to] = yearRange(year);
  const charged = await all<{ province: string; c: number; n: number }>(
    `SELECT tax_province AS province, SUM(tax_cents - ptax_cents) AS c, COUNT(*) AS n FROM payments
      WHERE tax_cents - ptax_cents > 0 AND status IN ('paid','refunded') AND paid_at >= ? AND paid_at < ? GROUP BY tax_province`,
    from, to,
  );
  const back = await all<{ province: string; c: number }>(
    `SELECT p.tax_province AS province, SUM(r.tax_cents - r.ptax_cents) AS c FROM refunds r JOIN payments p ON p.id = r.payment_id
      WHERE r.tax_cents - r.ptax_cents <> 0 AND r.created_at >= ? AND r.created_at < ? GROUP BY p.tax_province`,
    from, to,
  );
  // On our fees on their sales (gst-fee:, by the province on the sale), less what went back when all of a sale's share
  // did (gst-fee-back:, payments.giveBackFeeTax), and on the fees they're charged: cancellation, no-show, a refund's or a
  // dispute's that was theirs (gst-charge:, each with its own province: payments.chargeArtistFee).
  const fees = await all<{ province: string; c: number }>(
    `SELECT COALESCE(l.tax_province, p.expert_tax_province) AS province, SUM(-l.amount_cents) AS c
       FROM ledger l LEFT JOIN payments p ON p.id = l.payment_id
      WHERE (l.charge_key LIKE 'gst-fee:%' OR l.charge_key LIKE 'gst-fee-back:%' OR l.charge_key LIKE 'gst-charge:%') AND l.created_at >= ? AND l.created_at < ?
      GROUP BY COALESCE(l.tax_province, p.expert_tax_province)`,
    from, to,
  );
  const rows = new Map<string, { province: string; name: string; rate: string; sales: number; charged: number; back: number; fees: number }>();
  const row = (p: string) => {
    if (!rows.has(p)) {
      const t = GST_HST[p];
      rows.set(p, { province: p, name: CA_PROVINCES[p] ?? p, rate: t ? `${t.name} ${+(t.rate * 100).toFixed(2)}%` : "", sales: 0, charged: 0, back: 0, fees: 0 });
    }
    return rows.get(p)!;
  };
  for (const r of charged) Object.assign(row(r.province), { charged: Number(r.c), sales: Number(r.n) });
  for (const r of back) row(r.province).back = Number(r.c);
  for (const r of fees) row(r.province).fees = Number(r.c);
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name)).map((r) => ({ ...r, net: r.charged - r.back + r.fees }));
}

/**
 * Quebec's QST and the provincial sales taxes of British Columbia, Saskatchewan and Manitoba in a year, in cents (the
 * user, 2026-12-18: "calculate automatically based on billing address as with everyone"): what learners there were
 * charged on payments made that year, and what went back with refunds made that year. Each is returned to its province
 * (Revenu Québec for the QST), apart from GST/HST.
 */
export async function provincialByProvince(year: number) {
  const [from, to] = yearRange(year);
  const charged = await all<{ province: string; name: string | null; c: number; n: number }>(
    `SELECT tax_province AS province, MAX(ptax_name) AS name, SUM(ptax_cents) AS c, COUNT(*) AS n FROM payments
      WHERE ptax_cents > 0 AND status IN ('paid','refunded') AND paid_at >= ? AND paid_at < ? GROUP BY tax_province`,
    from, to,
  );
  const back = await all<{ province: string; c: number }>(
    `SELECT p.tax_province AS province, SUM(r.ptax_cents) AS c FROM refunds r JOIN payments p ON p.id = r.payment_id
      WHERE r.ptax_cents <> 0 AND r.created_at >= ? AND r.created_at < ? GROUP BY p.tax_province`,
    from, to,
  );
  const rows = new Map<string, { province: string; name: string; tax: string; sales: number; charged: number; back: number }>();
  const row = (p: string, name?: string | null) => {
    // "QST 9.975%", as the GST/HST table gives "GST 5%".
    const t = Object.hasOwn(PROVINCIAL_TAX, p) ? PROVINCIAL_TAX[p as keyof typeof PROVINCIAL_TAX] : null;
    if (!rows.has(p)) rows.set(p, { province: p, name: CA_PROVINCES[p] ?? p, tax: t ? `${name ?? t.name} ${+(t.rate * 100).toFixed(3)}%` : (name ?? ""), sales: 0, charged: 0, back: 0 });
    return rows.get(p)!;
  };
  for (const r of charged) Object.assign(row(r.province, r.name), { charged: Number(r.c), sales: Number(r.n) });
  for (const r of back) row(r.province).back = Number(r.c);
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name)).map((r) => ({ ...r, net: r.charged - r.back }));
}

/** The provinces with a tax of their own, for the Tax reports page: the tax, its rate, what it's on and its setting. */
export const PROVINCIAL_TAXES = (Object.keys(PROVINCIAL_TAX) as (keyof typeof PROVINCIAL_TAX)[]).map((p) => ({
  province: p,
  name: CA_PROVINCES[p] ?? p,
  tax: PROVINCIAL_TAX[p].name,
  rate: `${+(PROVINCIAL_TAX[p].rate * 100).toFixed(3)}%`,
  on: PROVINCIAL_TAX[p].tutorialsOnly ? "tutorials" : "tutorials and live sessions",
  setting: PROVINCIAL_TAX[p].setting,
}));

export type PartXxSeller = {
  expertId: string; name: string; firstName: string; lastName: string; country: string; address: string; reportable: boolean;
  tinCountry: string | null; tinLast4: string | null; noTin: boolean; gstNumber: string | null; account: string | null;
  quarters: { consideration: number; sessions: number; fees: number }[];
  /** A registered artist's own GST/HST passed to them in the year (option B), less what went back: in the quarters, and given on its own too. */
  ownTax: number;
  tin?: string | null; birthDate?: string | null;
};

/**
 * A registered artist's own GST/HST passed to them with a sale (option B, the user, 2026-12-15), less what went back with
 * refunds: in their share on the ledger. The T4A leaves it out: box 048 excludes GST/HST (the CRA's fees-for-services
 * guidance), and so does the C$500 threshold. The Part XX return keeps it in (the user, 2026-12-15: "yes"): its
 * consideration is what's paid or credited to the seller, net only of the fees, commissions and taxes the platform
 * withholds or charges, and this tax is the artist's, passed to them. Its spreadsheet also gives it on its own.
 */
const OWN_TAX_SQL = "p.tax_artist_cents - COALESCE((SELECT SUM(r.artist_tax_cents) FROM refunds r WHERE r.payment_id = p.id), 0)";

/**
 * The artists who sold live sessions in a year, for the Part XX return: what they were paid or credited in each quarter
 * (their share, net of our fees and the GST/HST on them, less refunds, by the quarter the session was paid, with a
 * registered artist's own GST/HST, also given on its own), the number of sessions, and the fees and taxes kept. `secrets`: with their full tax number and date of birth, unsealed, for the
 * download only.
 */
export async function partXxSellers(year: number, secrets = false): Promise<PartXxSeller[]> {
  const [from, to] = yearRange(year);
  const sales = await all<{ expert_id: string; paid_at: string; share: number | null; fees: number; fee_tax: number | null; own_tax: number | null }>(
    `SELECT p.expert_id, p.paid_at,
            (SELECT SUM(l.amount_cents) FROM ledger l WHERE l.payment_id = p.id AND l.type IN ('earning','reversal')) AS share,
            ${OWN_TAX_SQL} AS own_tax,
            p.price_cents - p.expert_net_cents AS fees,
            (SELECT -SUM(l.amount_cents) FROM ledger l WHERE l.payment_id = p.id AND (l.charge_key LIKE 'gst-fee:%' OR l.charge_key LIKE 'gst-fee-back:%')) AS fee_tax
       FROM payments p WHERE p.kind = 'live' AND p.status IN ('paid','refunded') AND p.paid_at >= ? AND p.paid_at < ?`,
    from, to,
  );
  const by = new Map<string, PartXxSeller["quarters"]>();
  const ownTax = new Map<string, number>();
  for (const s of sales) {
    const share = Number(s.share ?? 0);
    if (share <= 0) continue;
    const own = Math.min(share, Math.max(0, Number(s.own_tax ?? 0)));
    const q = by.get(s.expert_id) ?? Array.from({ length: 4 }, () => ({ consideration: 0, sessions: 0, fees: 0 }));
    const i = quarterOf(s.paid_at) - 1;
    q[i].consideration += share;
    q[i].sessions += 1;
    q[i].fees += Number(s.fees) + Number(s.fee_tax ?? 0);
    by.set(s.expert_id, q);
    ownTax.set(s.expert_id, (ownTax.get(s.expert_id) ?? 0) + own);
  }
  if (!by.size) return [];
  const ids = [...by.keys()];
  const people = await all<{
    expert_id: string; legal_name: string; first_name: string | null; last_name: string | null; country: string; street: string; city: string; region: string | null;
    post_code: string; tin_country: string | null; tin_last4: string | null; ftin_not_required: number; gst_number: string | null; tin_sealed: string | null;
    birth_sealed: string | null; account_last4: string | null; wise_recipient_id: string | null;
  }>(
    `SELECT t.expert_id, t.legal_name, t.first_name, t.last_name, t.country, t.street, t.city, t.region, t.post_code, t.tin_country, t.tin_last4,
            t.ftin_not_required, t.gst_number, t.tin_sealed, t.birth_sealed, a.account_last4, a.wise_recipient_id
       FROM tax_profiles t LEFT JOIN payout_accounts a ON a.expert_id = t.expert_id
      WHERE t.expert_id IN (${ids.map(() => "?").join(", ")})`,
    ...ids,
  );
  const known = new Map(people.map((p) => [p.expert_id, p]));
  const names = new Map(
    (await all<{ id: string; name: string }>(`SELECT id, name FROM users WHERE id IN (${ids.map(() => "?").join(", ")})`, ...ids)).map((u) => [u.id, u.name]),
  );
  return ids
    .map((id): PartXxSeller => {
      const p = known.get(id);
      const open = (v: string | null | undefined) => {
        if (!secrets || !v) return null;
        try {
          return unseal(v);
        } catch {
          return "(couldn’t be read)";
        }
      };
      return {
        expertId: id,
        name: p?.legal_name ?? names.get(id) ?? "",
        firstName: p?.first_name ?? "",
        lastName: p?.last_name ?? "",
        country: p?.country ?? "",
        address: p ? [p.street, p.city, p.region, p.post_code, p.country].filter(Boolean).join(", ") : "No tax information given",
        reportable: partXxReportable(p?.country, year),
        tinCountry: p?.tin_country ?? null,
        tinLast4: p?.tin_last4 ?? null,
        noTin: !!p?.ftin_not_required,
        gstNumber: p?.gst_number ?? null,
        // The account the money goes to (the user, 2026-12-15: its last 4 digits and Wise's reference for it).
        account: p?.account_last4 ? `…${p.account_last4}${p.wise_recipient_id ? `, Wise recipient ${p.wise_recipient_id}` : ""}` : null,
        quarters: by.get(id)!,
        ownTax: ownTax.get(id) ?? 0,
        ...(secrets ? { tin: open(p?.tin_sealed), birthDate: open(p?.birth_sealed) } : {}),
      };
    })
    .sort((a, b) => Number(b.reportable) - Number(a.reportable) || a.name.localeCompare(b.name));
}

/**
 * Artists living in Canada paid for live sessions in a year (T4A slips, box 048, for more than $500 in Canadian dollars):
 * their shares of the live sessions whose payout went out that year, in cents (US dollars), without a registered
 * artist's own GST/HST (OWN_TAX_SQL), as box 048 and its threshold leave it out.
 */
export async function t4aArtists(year: number) {
  const [from, to] = yearRange(year);
  return (
    await all<{ expert_id: string; name: string; c: number; n: number }>(
      `SELECT p.expert_id, t.legal_name AS name,
              SUM((SELECT COALESCE(SUM(l.amount_cents), 0) FROM ledger l WHERE l.payment_id = p.id AND l.type IN ('earning','reversal')) - (${OWN_TAX_SQL})) AS c,
              COUNT(*) AS n
         FROM payments p JOIN payouts o ON o.id = p.payout_id JOIN tax_profiles t ON t.expert_id = p.expert_id
        WHERE p.kind = 'live' AND t.country = 'CA' AND o.status IN ('sent','paid') AND o.sent_at >= ? AND o.sent_at < ?
        GROUP BY p.expert_id, t.legal_name ORDER BY t.legal_name`,
      from, to,
    )
  ).map((r) => ({ expertId: r.expert_id, name: r.name, cents: Number(r.c), sessions: Number(r.n) }));
}
