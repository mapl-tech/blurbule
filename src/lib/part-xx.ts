// Canada's reporting rules for platforms (Income Tax Act, Part XX), as researched on 2026-12-15: which artists MAPL TECH
// reports to the Canada Revenue Agency each year. Only live one-to-one sessions count (a personal service); pre-recorded
// tutorials don't (CRA guidance, ¶4.3 and ¶4.20). A seller is reported when they live in Canada, or in a country that
// exchanges these reports with Canada, from the first year it does. The United States, Germany, France, Italy and
// Australia aren't on the list: artists there are still asked for their tax information, but aren't reported. Check the
// CRA's list of partner jurisdictions each year before filing; it grows.

/** The first calendar year each country's sellers are reported, by two-letter code. */
export const PART_XX_FROM: Record<string, number> = {
  CA: 2024,
  BG: 2024, IE: 2024, LV: 2024, NZ: 2024, PL: 2024, SE: 2024, GB: 2024,
  CO: 2025, CR: 2025, HR: 2025, IS: 2025, LT: 2025, NL: 2025, ES: 2025, SK: 2025, SI: 2025,
  AT: 2026, CZ: 2026, FI: 2026, HU: 2026, MT: 2026, NO: 2026,
};

/** Whether an artist living in `country` is reported for `year`'s live sessions. */
export const partXxReportable = (country: string | null | undefined, year: number) =>
  !!country && Object.hasOwn(PART_XX_FROM, country) && PART_XX_FROM[country] <= year;

/** The quarter (1 to 4) a moment falls in, in UTC. */
export const quarterOf = (iso: string) => Math.floor(new Date(iso).getUTCMonth() / 3) + 1;
