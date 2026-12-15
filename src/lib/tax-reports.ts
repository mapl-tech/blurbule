import "server-only";
import { all } from "./db";
import { CA_PROVINCES } from "./tax-text";
import { GST_HST } from "./sales-tax";
import { partXxReportable, quarterOf } from "./part-xx";
import { unseal } from "./sealed";

// What MAPL TECH reports about Blurbule each year (admin Cash flow › Tax reports, the user, 2026-12-15): GST/HST by
// province, the Part XX return on artists' live sessions, and T4A slips. Built from the records, in US dollars as
// charged; MAPL TECH's accountant converts and files them. Rules in lib/sales-tax.ts and lib/part-xx.ts.

const yearRange = (year: number) => [`${year}-01-01T00:00:00.000Z`, `${year + 1}-01-01T00:00:00.000Z`] as const;

/**
 * GST/HST by province in a year, in cents: what learners were charged on payments made that year, what went back with
 * refunds made that year, and what came off artists' shares for it on our fees (lib/payments.applyArtistFeeTax).
 */
export async function gstByProvince(year: number) {
  const [from, to] = yearRange(year);
  const charged = await all<{ province: string; c: number; n: number }>(
    `SELECT tax_province AS province, SUM(tax_cents) AS c, COUNT(*) AS n FROM payments
      WHERE tax_cents > 0 AND status IN ('paid','refunded') AND paid_at >= ? AND paid_at < ? GROUP BY tax_province`,
    from, to,
  );
  const back = await all<{ province: string; c: number }>(
    `SELECT p.tax_province AS province, SUM(r.tax_cents) AS c FROM refunds r JOIN payments p ON p.id = r.payment_id
      WHERE r.tax_cents > 0 AND r.created_at >= ? AND r.created_at < ? GROUP BY p.tax_province`,
    from, to,
  );
  const fees = await all<{ province: string; c: number }>(
    `SELECT p.expert_tax_province AS province, SUM(-l.amount_cents) AS c FROM ledger l JOIN payments p ON p.id = l.payment_id
      WHERE l.charge_key LIKE 'gst-fee:%' AND l.created_at >= ? AND l.created_at < ? GROUP BY p.expert_tax_province`,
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

export type PartXxSeller = {
  expertId: string; name: string; firstName: string; lastName: string; country: string; address: string; reportable: boolean;
  tinCountry: string | null; tinLast4: string | null; noTin: boolean; gstNumber: string | null; account: string | null;
  quarters: { consideration: number; sessions: number; fees: number }[];
  tin?: string | null; birthDate?: string | null;
};

/**
 * The artists who sold live sessions in a year, for the Part XX return: what they were paid or credited in each quarter
 * (their share, net of our fees and the GST/HST on them, less refunds, by the quarter the session was paid), the number
 * of sessions, and the fees and taxes kept. `secrets`: with their full tax number and date of birth, unsealed, for the
 * download only.
 */
export async function partXxSellers(year: number, secrets = false): Promise<PartXxSeller[]> {
  const [from, to] = yearRange(year);
  const sales = await all<{ expert_id: string; paid_at: string; share: number | null; fees: number; fee_tax: number | null }>(
    `SELECT p.expert_id, p.paid_at,
            (SELECT SUM(l.amount_cents) FROM ledger l WHERE l.payment_id = p.id AND l.type IN ('earning','reversal')) AS share,
            p.price_cents - p.expert_net_cents AS fees,
            (SELECT -SUM(l.amount_cents) FROM ledger l WHERE l.payment_id = p.id AND l.charge_key LIKE 'gst-fee:%') AS fee_tax
       FROM payments p WHERE p.kind = 'live' AND p.status IN ('paid','refunded') AND p.paid_at >= ? AND p.paid_at < ?`,
    from, to,
  );
  const by = new Map<string, PartXxSeller["quarters"]>();
  for (const s of sales) {
    const share = Number(s.share ?? 0);
    if (share <= 0) continue;
    const q = by.get(s.expert_id) ?? Array.from({ length: 4 }, () => ({ consideration: 0, sessions: 0, fees: 0 }));
    const i = quarterOf(s.paid_at) - 1;
    q[i].consideration += share;
    q[i].sessions += 1;
    q[i].fees += Number(s.fees) + Number(s.fee_tax ?? 0);
    by.set(s.expert_id, q);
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
        ...(secrets ? { tin: open(p?.tin_sealed), birthDate: open(p?.birth_sealed) } : {}),
      };
    })
    .sort((a, b) => Number(b.reportable) - Number(a.reportable) || a.name.localeCompare(b.name));
}

/**
 * Artists living in Canada paid for live sessions in a year (T4A slips, box 048, for more than $500 in Canadian dollars):
 * their shares of the live sessions whose payout went out that year, in cents (US dollars).
 */
export async function t4aArtists(year: number) {
  const [from, to] = yearRange(year);
  return (
    await all<{ expert_id: string; name: string; c: number; n: number }>(
      `SELECT p.expert_id, t.legal_name AS name, SUM((SELECT COALESCE(SUM(l.amount_cents), 0) FROM ledger l WHERE l.payment_id = p.id AND l.type IN ('earning','reversal'))) AS c,
              COUNT(*) AS n
         FROM payments p JOIN payouts o ON o.id = p.payout_id JOIN tax_profiles t ON t.expert_id = p.expert_id
        WHERE p.kind = 'live' AND t.country = 'CA' AND o.status IN ('sent','paid') AND o.sent_at >= ? AND o.sent_at < ?
        GROUP BY p.expert_id, t.legal_name ORDER BY t.legal_name`,
      from, to,
    )
  ).map((r) => ({ expertId: r.expert_id, name: r.name, cents: Number(r.c), sessions: Number(r.n) }));
}
