// Every country and territory someone can live in, by its two-letter (ISO 3166) code, named in English by the runtime
// (Intl.DisplayNames). For a learner saying where they live, at checkout: GST/HST is charged in Canada only
// (lib/sales-tax.ts). No imports, so the server and the checkout form can share it.

const CODES = (
  "AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CF " +
  "CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG " +
  "GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY " +
  "KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG " +
  "NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM " +
  "SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS XK YE " +
  "YT ZA ZM ZW"
).split(" ");

const names = new Intl.DisplayNames(["en"], { type: "region" });

/** A country's name in English: "Canada", "United Kingdom". */
export const countryName = (code: string | null | undefined) => (code ? names.of(code) ?? code : "");

/** Whether a code is one of the countries listed. */
export const isLivingCountry = (code: string) => CODES.includes(code);

/** The countries, Canada and the United States first, then A to Z by name. */
export const LIVING_COUNTRIES: [code: string, name: string][] = [
  ["CA", countryName("CA")],
  ["US", countryName("US")],
  ...CODES.filter((c) => c !== "CA" && c !== "US")
    .map((c): [string, string] => [c, countryName(c)])
    .sort((a, b) => a[1].localeCompare(b[1])),
];
