import "server-only";
import { cacheLife } from "next/cache";
import { LOCAL_ROUTES } from "./payout-routes";
import snapshot from "./payout-banks.json";

// The banks an artist chooses from, for the currencies where Wise asks which bank the account is at (Nigeria, Ghana,
// Kenya, the Philippines, Indonesia, Singapore, Hong Kong, Malaysia, Thailand, Morocco, Vietnam): Wise's own list, from
// its public account requirements (no key, only the currency code is sent), kept for 12 hours. When Wise can't be
// reached, the copy saved with the site on 2026-12-15 (payout-banks.json) stands in, and Wise is asked again in a few
// minutes. The form loads a list through /api/payout-banks; the server checks the bank chosen is on it.

/** A bank: Wise's code for it, and its name. */
export type Bank = [code: string, name: string];

const SAVED = snapshot as unknown as Record<string, Bank[]>;

/** The currencies whose accounts need a bank chosen from the list. */
export const hasBankList = (currency: string) => Object.hasOwn(SAVED, currency);

/** Wise's list of banks for `currency`, A to Z by name; the saved copy when Wise can't be reached. */
export async function banksFor(currency: string): Promise<Bank[]> {
  "use cache";
  const route = LOCAL_ROUTES[currency];
  if (!route || !hasBankList(currency)) {
    cacheLife("max");
    return [];
  }
  try {
    const res = await fetch(`https://api.wise.com/v1/account-requirements?source=USD&target=${currency}&sourceAmount=100`, {
      headers: { "Accept-Minor-Version": "1" },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) throw new Error(`Wise answered ${res.status}`);
    type Field = { key: string; valuesAllowed?: { key: string; name: string }[] };
    const types = (await res.json()) as { type: string; fields: { group: Field[] }[] }[];
    const field = types
      .find((t) => t.type === route.type)
      ?.fields.flatMap((f) => f.group)
      .find((g) => g.key === "bankCode" || g.key === "swiftCode");
    const list = (field?.valuesAllowed ?? [])
      .filter((v) => v.key && v.name)
      .map((v): Bank => [v.key, v.name.trim()])
      .sort((a, b) => a[1].localeCompare(b[1]));
    if (!list.length) throw new Error("no banks in Wise's answer");
    cacheLife({ stale: 3600, revalidate: 12 * 3600, expire: 7 * 86_400 });
    return list;
  } catch (err) {
    console.error(`[payout banks] Wise's list of ${currency} banks couldn't be read; using the saved copy.`, err);
    cacheLife("minutes");
    return SAVED[currency] ?? [];
  }
}

/** The bank's name when `code` is on the list for `currency` (Wise's, or the saved copy a form may have shown). */
export async function bankNamed(currency: string, code: string) {
  const named = ([c]: Bank) => c === code;
  return (await banksFor(currency)).find(named)?.[1] ?? SAVED[currency]?.find(named)?.[1] ?? null;
}
