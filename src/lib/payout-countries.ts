// Countries and US states for an artist's payout address. No imports, so pages, actions and the payments code can all
// share it.
//
// Artists are paid by Wise: in US dollars to a US bank account or the USD details of a Wise account, which anyone can
// open in most countries (the user, 2026-12-12), or in their own currency to a bank account at home (2026-12-15,
// lib/payout-routes.ts). So they can live anywhere; Wise asks for the account holder's own address. US_STATES is also
// the tax form's list; the payout form uses Wise's own (payout-routes PAYOUT_US_STATES).

/** Every country an artist can give as their address, by its two-letter code. */
const COUNTRIES: Record<string, string> = {
  US: "United States", CA: "Canada", GB: "United Kingdom", IE: "Ireland", CH: "Switzerland", NO: "Norway",
  LI: "Liechtenstein", AT: "Austria", BE: "Belgium", BG: "Bulgaria", HR: "Croatia", CY: "Cyprus", CZ: "Czech Republic",
  DK: "Denmark", EE: "Estonia", FI: "Finland", FR: "France", DE: "Germany", GR: "Greece", HU: "Hungary", IT: "Italy",
  LV: "Latvia", LT: "Lithuania", LU: "Luxembourg", MT: "Malta", NL: "Netherlands", PL: "Poland", PT: "Portugal",
  RO: "Romania", SK: "Slovakia", SI: "Slovenia", ES: "Spain", SE: "Sweden",
  AU: "Australia", NZ: "New Zealand", JP: "Japan", SG: "Singapore", HK: "Hong Kong", MY: "Malaysia", TH: "Thailand",
  AE: "United Arab Emirates", MX: "Mexico", BR: "Brazil", GI: "Gibraltar",
  JM: "Jamaica", TT: "Trinidad and Tobago", BB: "Barbados", BS: "Bahamas", NG: "Nigeria", GH: "Ghana", KE: "Kenya",
  ZA: "South Africa", IN: "India", PH: "Philippines", ID: "Indonesia", PK: "Pakistan", EG: "Egypt", MA: "Morocco",
  CO: "Colombia", AR: "Argentina", CL: "Chile", PE: "Peru", TR: "Türkiye", KR: "South Korea", VN: "Vietnam",
  SA: "Saudi Arabia", QA: "Qatar", HT: "Haiti", DO: "Dominican Republic",
};

/** The countries, A to Z by name, the United States first. */
export const ADDRESS_COUNTRIES: [code: string, name: string][] = [
  ["US", COUNTRIES.US],
  ...Object.entries(COUNTRIES)
    .filter(([code]) => code !== "US")
    .sort((a, b) => a[1].localeCompare(b[1])),
];

/** US states and territories, for a US address (Wise needs the state). */
export const US_STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
  AS: "American Samoa", GU: "Guam", MP: "Northern Mariana Islands", PR: "Puerto Rico", VI: "U.S. Virgin Islands",
};

/** "France"; the code itself when it isn't one we know. */
export const countryName = (code: string | null | undefined) => (code ? COUNTRIES[code] ?? code : "");

export const isCountry = (code: string) => Object.hasOwn(COUNTRIES, code);
export const isUsState = (code: string) => Object.hasOwn(US_STATES, code);
