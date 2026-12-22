/**
 * Time zones named the way people say them: EST, PST, GMT, CET, IST, AEST… (the user, 2026-12-12: "use time zones
 * like est, utc, etc (all of them)"). What's saved stays the full zone id (America/New_York), so daylight saving is
 * followed: it reads EST in winter and EDT in summer. A place with no short name in common use reads as its offset,
 * "UTC+6", rather than a made-up one. Safe in the browser and on the server.
 */

/**
 * Blurbule's own clock (the user, 2026-12-13: "my time zone is EST"): the blog's weekly slot and post dates, and the months
 * the newsletter goes by. Eastern Time, so it reads EST in winter and EDT in summer.
 */
export const TEAM_ZONE = "America/New_York";

/**
 * The zone our team's pages and emails show times in: an admin's own zone once they've chosen one, else TEAM_ZONE. A zone
 * never chosen is saved as UTC.
 */
export const adminZone = (zone: string | null | undefined) => (zone && zone !== "UTC" ? zone : TEAM_ZONE);

type Named = { id: string; std: string; dst?: string; name: string; places: string; also?: string[] };

/** One row per short name and region, west to east. `also`: other zone ids that keep exactly the same clock and name. */
export const NAMED_ZONES: Named[] = [
  { id: "Pacific/Pago_Pago", std: "SST", name: "American Samoa", places: "Pago Pago", also: ["Pacific/Midway", "Pacific/Samoa", "US/Samoa"] },
  { id: "Pacific/Honolulu", std: "HST", name: "Hawaii", places: "Honolulu", also: ["US/Hawaii", "Pacific/Johnston"] },
  { id: "America/Anchorage", std: "AKST", dst: "AKDT", name: "Alaska", places: "Anchorage, Juneau", also: ["America/Juneau", "America/Sitka", "America/Nome", "America/Yakutat", "America/Metlakatla", "US/Alaska"] },
  { id: "America/Los_Angeles", std: "PST", dst: "PDT", name: "Pacific", places: "Los Angeles, San Francisco, Seattle, Vancouver", also: ["America/Vancouver", "America/Tijuana", "America/Ensenada", "America/Santa_Isabel", "US/Pacific", "Canada/Pacific", "PST8PDT"] },
  { id: "America/Denver", std: "MST", dst: "MDT", name: "Mountain", places: "Denver, Salt Lake City, Calgary, Edmonton", also: ["America/Edmonton", "America/Boise", "America/Yellowknife", "America/Cambridge_Bay", "America/Inuvik", "America/Ciudad_Juarez", "America/Shiprock", "US/Mountain", "Canada/Mountain", "MST7MDT"] },
  { id: "America/Phoenix", std: "MST", name: "Arizona", places: "Phoenix, Hermosillo (no daylight saving)", also: ["America/Creston", "America/Dawson_Creek", "America/Fort_Nelson", "America/Hermosillo", "America/Whitehorse", "America/Dawson", "US/Arizona"] },
  { id: "America/Chicago", std: "CST", dst: "CDT", name: "Central", places: "Chicago, Houston, Dallas, Winnipeg", also: ["America/Winnipeg", "America/Indiana/Knox", "America/Indiana/Tell_City", "America/Knox_IN", "America/Menominee", "America/North_Dakota/Center", "America/North_Dakota/New_Salem", "America/North_Dakota/Beulah", "America/Matamoros", "America/Rainy_River", "America/Rankin_Inlet", "America/Resolute", "US/Central", "Canada/Central", "CST6CDT"] },
  { id: "America/Mexico_City", std: "CST", name: "Mexico", places: "Mexico City, Guadalajara, Monterrey", also: ["America/Monterrey", "America/Merida", "America/Bahia_Banderas", "America/Chihuahua", "Mexico/General"] },
  { id: "America/Regina", std: "CST", name: "Saskatchewan", places: "Regina", also: ["America/Swift_Current", "Canada/Saskatchewan"] },
  { id: "America/Guatemala", std: "CST", name: "Central America", places: "Guatemala City, San Salvador, Tegucigalpa, Managua, San José", also: ["America/El_Salvador", "America/Tegucigalpa", "America/Managua", "America/Costa_Rica", "America/Belize"] },
  { id: "America/New_York", std: "EST", dst: "EDT", name: "Eastern", places: "New York, Washington, Miami, Atlanta, Toronto", also: ["America/Toronto", "America/Montreal", "America/Detroit", "America/Nassau", "America/Iqaluit", "America/Nipigon", "America/Thunder_Bay", "America/Pangnirtung", "America/Indianapolis", "America/Fort_Wayne", "America/Indiana/Indianapolis", "America/Indiana/Marengo", "America/Indiana/Petersburg", "America/Indiana/Vevay", "America/Indiana/Vincennes", "America/Indiana/Winamac", "America/Louisville", "America/Kentucky/Louisville", "America/Kentucky/Monticello", "US/Eastern", "US/Michigan", "US/East-Indiana", "Canada/Eastern", "EST5EDT"] },
  { id: "America/Panama", std: "EST", name: "Panama and Jamaica", places: "Panama City, Kingston, Cancún, Cayman (no daylight saving)", also: ["America/Jamaica", "America/Cancun", "America/Cayman", "America/Atikokan", "America/Coral_Harbour", "Jamaica"] },
  { id: "America/Havana", std: "CST", dst: "CDT", name: "Cuba", places: "Havana", also: ["Cuba"] },
  { id: "America/Bogota", std: "COT", name: "Colombia", places: "Bogotá, Medellín" },
  { id: "America/Lima", std: "PET", name: "Peru", places: "Lima" },
  { id: "America/Guayaquil", std: "ECT", name: "Ecuador", places: "Quito, Guayaquil" },
  { id: "America/Caracas", std: "VET", name: "Venezuela", places: "Caracas" },
  { id: "America/La_Paz", std: "BOT", name: "Bolivia", places: "La Paz" },
  { id: "America/Halifax", std: "AST", dst: "ADT", name: "Atlantic", places: "Halifax, Bermuda", also: ["America/Glace_Bay", "America/Moncton", "America/Goose_Bay", "America/Thule", "Atlantic/Bermuda", "Canada/Atlantic"] },
  { id: "America/Puerto_Rico", std: "AST", name: "Caribbean", places: "San Juan, Santo Domingo, Port of Spain, Barbados", also: ["America/Santo_Domingo", "America/Port_of_Spain", "America/Barbados", "America/Martinique", "America/Guadeloupe", "America/St_Thomas", "America/St_Lucia", "America/St_Kitts", "America/St_Vincent", "America/Grenada", "America/Dominica", "America/Antigua", "America/Anguilla", "America/Montserrat", "America/Tortola", "America/Virgin", "America/Curacao", "America/Aruba", "America/Kralendijk", "America/Lower_Princes", "America/Marigot", "America/St_Barthelemy", "America/Blanc-Sablon"] },
  { id: "America/Santiago", std: "CLT", dst: "CLST", name: "Chile", places: "Santiago", also: ["Chile/Continental"] },
  { id: "America/Asuncion", std: "PYT", dst: "PYST", name: "Paraguay", places: "Asunción" },
  { id: "America/St_Johns", std: "NST", dst: "NDT", name: "Newfoundland", places: "St. John’s", also: ["Canada/Newfoundland"] },
  { id: "America/Sao_Paulo", std: "BRT", name: "Brasília", places: "São Paulo, Rio de Janeiro, Brasília, Salvador", also: ["America/Bahia", "America/Fortaleza", "America/Recife", "America/Belem", "America/Maceio", "America/Araguaina", "America/Santarem", "Brazil/East"] },
  { id: "America/Argentina/Buenos_Aires", std: "ART", name: "Argentina", places: "Buenos Aires, Córdoba, Mendoza", also: ["America/Buenos_Aires", "America/Argentina/Cordoba", "America/Cordoba", "America/Rosario", "America/Argentina/Mendoza", "America/Mendoza", "America/Argentina/Salta", "America/Argentina/Jujuy", "America/Jujuy", "America/Argentina/Tucuman", "America/Argentina/Catamarca", "America/Catamarca", "America/Argentina/La_Rioja", "America/Argentina/San_Juan", "America/Argentina/San_Luis", "America/Argentina/Rio_Gallegos", "America/Argentina/Ushuaia", "America/Argentina/ComodRivadavia"] },
  { id: "America/Montevideo", std: "UYT", name: "Uruguay", places: "Montevideo" },
  { id: "Atlantic/Cape_Verde", std: "CVT", name: "Cape Verde", places: "Praia" },
  { id: "Atlantic/Azores", std: "AZOT", dst: "AZOST", name: "Azores", places: "Ponta Delgada" },
  { id: "UTC", std: "UTC", name: "Coordinated Universal Time", places: "UTC", also: ["Etc/UTC", "Etc/UCT", "Etc/Universal", "Etc/Zulu", "Etc/GMT", "Etc/GMT0", "Etc/GMT+0", "Etc/GMT-0", "Etc/Greenwich", "GMT", "UCT", "Universal", "Zulu", "Greenwich"] },
  { id: "Africa/Abidjan", std: "GMT", name: "West Africa (GMT)", places: "Accra, Abidjan, Dakar, Freetown, Reykjavík", also: ["Africa/Accra", "Africa/Dakar", "Africa/Bamako", "Africa/Freetown", "Africa/Monrovia", "Africa/Conakry", "Africa/Lome", "Africa/Ouagadougou", "Africa/Banjul", "Africa/Bissau", "Africa/Nouakchott", "Africa/Timbuktu", "Atlantic/Reykjavik", "Atlantic/St_Helena", "Iceland"] },
  { id: "Europe/London", std: "GMT", dst: "BST", name: "UK", places: "London, Edinburgh, Cardiff, Belfast", also: ["Europe/Belfast", "Europe/Guernsey", "Europe/Jersey", "Europe/Isle_of_Man", "GB", "GB-Eire"] },
  { id: "Europe/Dublin", std: "GMT", dst: "IST", name: "Ireland", places: "Dublin", also: ["Eire"] },
  { id: "Europe/Lisbon", std: "WET", dst: "WEST", name: "Western European", places: "Lisbon, Canary Islands, Madeira", also: ["Atlantic/Madeira", "Atlantic/Canary", "Atlantic/Faroe", "Atlantic/Faeroe", "Portugal", "WET"] },
  { id: "Europe/Paris", std: "CET", dst: "CEST", name: "Central European", places: "Paris, Berlin, Madrid, Rome, Amsterdam, Brussels, Stockholm, Warsaw", also: ["Europe/Berlin", "Europe/Madrid", "Europe/Rome", "Europe/Amsterdam", "Europe/Brussels", "Europe/Vienna", "Europe/Zurich", "Europe/Stockholm", "Europe/Oslo", "Europe/Copenhagen", "Europe/Warsaw", "Europe/Prague", "Europe/Budapest", "Europe/Belgrade", "Europe/Zagreb", "Europe/Ljubljana", "Europe/Bratislava", "Europe/Sarajevo", "Europe/Skopje", "Europe/Tirane", "Europe/Podgorica", "Europe/Luxembourg", "Europe/Monaco", "Europe/Malta", "Europe/Andorra", "Europe/Vaduz", "Europe/San_Marino", "Europe/Vatican", "Europe/Gibraltar", "Europe/Busingen", "Africa/Ceuta", "Arctic/Longyearbyen", "Atlantic/Jan_Mayen", "Poland", "CET", "MET"] },
  { id: "Africa/Lagos", std: "WAT", name: "West Africa", places: "Lagos, Abuja, Kinshasa, Luanda, Douala", also: ["Africa/Kinshasa", "Africa/Douala", "Africa/Luanda", "Africa/Malabo", "Africa/Libreville", "Africa/Brazzaville", "Africa/Bangui", "Africa/Niamey", "Africa/Porto-Novo", "Africa/Ndjamena"] },
  { id: "Africa/Algiers", std: "CET", name: "Algeria and Tunisia", places: "Algiers, Tunis", also: ["Africa/Tunis"] },
  { id: "Europe/Athens", std: "EET", dst: "EEST", name: "Eastern European", places: "Athens, Bucharest, Helsinki, Kyiv, Sofia, Riga", also: ["Europe/Bucharest", "Europe/Helsinki", "Europe/Kyiv", "Europe/Kiev", "Europe/Uzhgorod", "Europe/Zaporozhye", "Europe/Sofia", "Europe/Riga", "Europe/Tallinn", "Europe/Vilnius", "Europe/Chisinau", "Europe/Tiraspol", "Europe/Mariehamn", "Europe/Nicosia", "Asia/Nicosia", "Asia/Famagusta", "EET"] },
  { id: "Africa/Cairo", std: "EET", dst: "EEST", name: "Egypt", places: "Cairo", also: ["Egypt"] },
  { id: "Asia/Beirut", std: "EET", dst: "EEST", name: "Lebanon", places: "Beirut" },
  { id: "Asia/Jerusalem", std: "IST", dst: "IDT", name: "Israel", places: "Jerusalem, Tel Aviv", also: ["Asia/Tel_Aviv", "Israel"] },
  { id: "Africa/Johannesburg", std: "SAST", name: "South Africa", places: "Johannesburg, Cape Town, Durban", also: ["Africa/Maseru", "Africa/Mbabane"] },
  { id: "Africa/Maputo", std: "CAT", name: "Central Africa", places: "Harare, Lusaka, Maputo, Kigali, Windhoek", also: ["Africa/Harare", "Africa/Lusaka", "Africa/Kigali", "Africa/Blantyre", "Africa/Gaborone", "Africa/Bujumbura", "Africa/Lubumbashi", "Africa/Windhoek", "Africa/Juba", "Africa/Khartoum"] },
  { id: "Europe/Istanbul", std: "TRT", name: "Turkey", places: "Istanbul, Ankara", also: ["Asia/Istanbul", "Turkey"] },
  { id: "Europe/Moscow", std: "MSK", name: "Moscow", places: "Moscow, St Petersburg", also: ["Europe/Simferopol", "Europe/Kirov", "Europe/Volgograd", "W-SU"] },
  { id: "Africa/Nairobi", std: "EAT", name: "East Africa", places: "Nairobi, Addis Ababa, Kampala, Dar es Salaam", also: ["Africa/Addis_Ababa", "Africa/Kampala", "Africa/Dar_es_Salaam", "Africa/Mogadishu", "Africa/Djibouti", "Africa/Asmara", "Africa/Asmera", "Indian/Antananarivo", "Indian/Comoro", "Indian/Mayotte"] },
  { id: "Asia/Riyadh", std: "AST", name: "Arabia", places: "Riyadh, Kuwait, Doha, Bahrain, Baghdad", also: ["Asia/Kuwait", "Asia/Qatar", "Asia/Bahrain", "Asia/Baghdad", "Asia/Aden"] },
  { id: "Asia/Tehran", std: "IRST", name: "Iran", places: "Tehran", also: ["Iran"] },
  { id: "Asia/Dubai", std: "GST", name: "Gulf", places: "Dubai, Abu Dhabi, Muscat", also: ["Asia/Muscat"] },
  { id: "Asia/Baku", std: "AZT", name: "Azerbaijan", places: "Baku" },
  { id: "Asia/Tbilisi", std: "GET", name: "Georgia", places: "Tbilisi" },
  { id: "Asia/Yerevan", std: "AMT", name: "Armenia", places: "Yerevan" },
  { id: "Indian/Mauritius", std: "MUT", name: "Mauritius", places: "Port Louis" },
  { id: "Asia/Kabul", std: "AFT", name: "Afghanistan", places: "Kabul" },
  { id: "Asia/Karachi", std: "PKT", name: "Pakistan", places: "Karachi, Lahore, Islamabad" },
  { id: "Asia/Tashkent", std: "UZT", name: "Uzbekistan", places: "Tashkent", also: ["Asia/Samarkand"] },
  { id: "Indian/Maldives", std: "MVT", name: "Maldives", places: "Malé" },
  { id: "Asia/Kolkata", std: "IST", name: "India", places: "Delhi, Mumbai, Kolkata, Bengaluru, Colombo", also: ["Asia/Calcutta", "Asia/Colombo"] },
  { id: "Asia/Kathmandu", std: "NPT", name: "Nepal", places: "Kathmandu", also: ["Asia/Katmandu"] },
  { id: "Asia/Dhaka", std: "BST", name: "Bangladesh", places: "Dhaka", also: ["Asia/Dacca"] },
  { id: "Asia/Yangon", std: "MMT", name: "Myanmar", places: "Yangon", also: ["Asia/Rangoon"] },
  { id: "Asia/Bangkok", std: "ICT", name: "Indochina", places: "Bangkok, Hanoi, Ho Chi Minh City, Phnom Penh", also: ["Asia/Ho_Chi_Minh", "Asia/Saigon", "Asia/Phnom_Penh", "Asia/Vientiane"] },
  { id: "Asia/Jakarta", std: "WIB", name: "Western Indonesia", places: "Jakarta, Surabaya", also: ["Asia/Pontianak"] },
  { id: "Asia/Singapore", std: "SGT", name: "Singapore", places: "Singapore", also: ["Singapore"] },
  { id: "Asia/Kuala_Lumpur", std: "MYT", name: "Malaysia", places: "Kuala Lumpur, Kuching", also: ["Asia/Kuching"] },
  { id: "Asia/Manila", std: "PHT", name: "Philippines", places: "Manila" },
  { id: "Asia/Shanghai", std: "CST", name: "China", places: "Beijing, Shanghai, Shenzhen", also: ["Asia/Chongqing", "Asia/Chungking", "Asia/Harbin", "PRC"] },
  { id: "Asia/Hong_Kong", std: "HKT", name: "Hong Kong", places: "Hong Kong", also: ["Hongkong"] },
  { id: "Asia/Taipei", std: "CST", name: "Taiwan", places: "Taipei", also: ["ROC"] },
  { id: "Asia/Makassar", std: "WITA", name: "Central Indonesia", places: "Bali, Makassar", also: ["Asia/Ujung_Pandang"] },
  { id: "Australia/Perth", std: "AWST", name: "Western Australia", places: "Perth", also: ["Australia/West"] },
  { id: "Asia/Tokyo", std: "JST", name: "Japan", places: "Tokyo, Osaka", also: ["Japan"] },
  { id: "Asia/Seoul", std: "KST", name: "Korea", places: "Seoul, Busan", also: ["Asia/Pyongyang", "ROK"] },
  { id: "Asia/Jayapura", std: "WIT", name: "Eastern Indonesia", places: "Jayapura" },
  { id: "Australia/Darwin", std: "ACST", name: "Northern Territory", places: "Darwin", also: ["Australia/North"] },
  { id: "Australia/Adelaide", std: "ACST", dst: "ACDT", name: "South Australia", places: "Adelaide", also: ["Australia/Broken_Hill", "Australia/South", "Australia/Yancowinna"] },
  { id: "Australia/Brisbane", std: "AEST", name: "Queensland", places: "Brisbane, Gold Coast", also: ["Australia/Lindeman", "Australia/Queensland"] },
  { id: "Australia/Sydney", std: "AEST", dst: "AEDT", name: "Eastern Australia", places: "Sydney, Melbourne, Canberra, Hobart", also: ["Australia/Melbourne", "Australia/Hobart", "Australia/Currie", "Australia/Canberra", "Australia/ACT", "Australia/NSW", "Australia/Victoria", "Australia/Tasmania"] },
  { id: "Pacific/Guam", std: "ChST", name: "Guam", places: "Hagåtña, Saipan", also: ["Pacific/Saipan"] },
  { id: "Pacific/Port_Moresby", std: "PGT", name: "Papua New Guinea", places: "Port Moresby" },
  { id: "Pacific/Auckland", std: "NZST", dst: "NZDT", name: "New Zealand", places: "Auckland, Wellington", also: ["Antarctica/McMurdo", "Antarctica/South_Pole", "NZ"] },
  { id: "Pacific/Fiji", std: "FJT", name: "Fiji", places: "Suva" },
  { id: "Pacific/Tongatapu", std: "TOT", name: "Tonga", places: "Nukuʻalofa" },
  { id: "Pacific/Apia", std: "WST", name: "Samoa", places: "Apia" },
  { id: "Pacific/Kiritimati", std: "LINT", name: "Line Islands", places: "Kiritimati" },
];

const byId = new Map<string, Named>();
for (const z of NAMED_ZONES) for (const id of [z.id, ...(z.also ?? [])]) byId.set(id, z);

/** The row a zone belongs to, or undefined for a place with no short name. */
export const namedZone = (zone: string) => byId.get(zone);

/** The zone id the picker uses for a zone: Toronto keeps New York's clock and name, so it's chosen as Eastern. */
export const canonicalZone = (zone: string) => byId.get(zone)?.id ?? zone;

const offsetFormat = new Map<string, Intl.DateTimeFormat>();
/** Minutes ahead of UTC at a moment ("GMT+05:30" is 330). */
export function offsetMinutes(zone: string, at: Date = new Date()) {
  let f = offsetFormat.get(zone);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" });
    } catch {
      return 0;
    }
    offsetFormat.set(zone, f);
  }
  const name = f.formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const m = /([+-])(\d{1,2}):?(\d{2})?/.exec(name);
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0;
}

/** "UTC−05:00", with a true minus sign. `short`: "UTC−5", "UTC+5:30", for after a time. */
export function offsetLabel(minutes: number, short = false) {
  if (minutes === 0 && short) return "UTC";
  const sign = minutes < 0 ? "−" : "+";
  const h = Math.floor(Math.abs(minutes) / 60);
  const m = Math.abs(minutes) % 60;
  return short ? `UTC${sign}${h}${m ? `:${String(m).padStart(2, "0")}` : ""}` : `UTC${sign}${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Whether a zone is on its summer time at a moment: ahead of the smaller of its January and July offsets. */
function onSummerTime(zone: string, at: Date) {
  const y = at.getUTCFullYear();
  const standard = Math.min(offsetMinutes(zone, new Date(Date.UTC(y, 0, 1))), offsetMinutes(zone, new Date(Date.UTC(y, 6, 1))));
  return offsetMinutes(zone, at) > standard;
}

/** The short name at a moment: "EST" or "EDT", "GMT" or "BST"; "UTC+6" for a place with none. */
export function zoneAbbr(zone: string, at: Date | string = new Date()) {
  const when = typeof at === "string" ? new Date(at) : at;
  const z = byId.get(zone);
  if (z) return z.dst && onSummerTime(zone, when) ? z.dst : z.std;
  return offsetLabel(offsetMinutes(zone, when), true);
}

/** "Bishkek" from Asia/Bishkek, "Argentina / Buenos Aires" from America/Argentina/Buenos_Aires. */
const placeOf = (zone: string) => (zone.includes("/") ? zone.split("/").slice(1).join(" / ") : zone).replaceAll("_", " ");

/** The offset as people write it beside a zone name: "UTC−8", "UTC+5:30", "UTC+0". */
const offsetShort = (minutes: number) => (minutes === 0 ? "UTC+0" : offsetLabel(minutes, true));

/**
 * The way the user asked for (2026-12-12, "like this": "PST (Pacific): UTC−8"): "EST (Eastern): UTC−5",
 * "UTC+6 (Bishkek)" for a place with no short name, "UTC" for UTC itself.
 */
export function zoneLabel(zone: string, at: Date = new Date()) {
  const z = byId.get(zone);
  const off = offsetMinutes(zone, at);
  if (z?.id === "UTC") return "UTC (Coordinated Universal Time)";
  if (z) return `${zoneAbbr(zone, at)} (${z.name}): ${offsetShort(off)}`;
  return `${offsetShort(off)} (${placeOf(zone)})`;
}

/** places: a named zone's best-known places, shown under the picker once it's chosen. */
export type ZoneChoice = { value: string; label: string; places?: string };

/**
 * Every time zone for the picker: the named ones (EST, CET, IST…) and then every other place by its UTC offset, each
 * list west to east. Built once per hour, as the offsets move with daylight saving.
 */
let cache: { hour: number; named: ZoneChoice[]; other: ZoneChoice[] } | null = null;
export function zoneChoices(): { named: ZoneChoice[]; other: ZoneChoice[] } {
  const hour = Math.floor(Date.now() / 3_600_000);
  if (cache?.hour === hour) return cache;
  const now = new Date();
  const named = NAMED_ZONES.map((z) => {
    const off = offsetMinutes(z.id, now);
    // The user's format (2026-12-12: "PST (Pacific): UTC−8"). The places go under the picker, not in it: in the closed
    // picker on a phone they cut the label off mid-word (design review, 2026-12-19).
    const label = z.id === "UTC" ? "UTC (Coordinated Universal Time)" : `${zoneAbbr(z.id, now)} (${z.name}): ${offsetShort(off)}`;
    return { value: z.id, label, places: z.id === "UTC" ? undefined : z.places, off, sort: z.name };
  });
  const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  const other = all
    .filter((id) => !byId.has(id) && id.includes("/") && !id.startsWith("Etc/"))
    .map((id) => {
      const off = offsetMinutes(id, now);
      return { value: id, label: `${offsetShort(off)} (${placeOf(id)})`, off, sort: placeOf(id) };
    });
  const order = (a: { off: number; sort: string }, b: { off: number; sort: string }) => a.off - b.off || a.sort.localeCompare(b.sort);
  const strip = (l: { value: string; label: string; places?: string }[]) => l.map(({ value, label, places }) => (places ? { value, label, places } : { value, label }));
  cache = { hour, named: strip(named.sort(order)), other: strip(other.sort(order)) };
  return cache;
}

/**
 * A date and time in a zone, its short name after it: "Tue, Dec 8, 10:00 AM EST". Like Intl.DateTimeFormat, but the
 * zone is named by zoneAbbr, so it reads CET or IST rather than "GMT+1". `opts.timeZoneName` undefined: no zone.
 */
export function formatInZone(iso: string | Date, zone: string, opts: Intl.DateTimeFormatOptions) {
  const at = typeof iso === "string" ? new Date(iso) : iso;
  const { timeZoneName, ...rest } = opts;
  const text = new Intl.DateTimeFormat("en-US", { timeZone: zone, ...rest }).format(at);
  return timeZoneName ? `${text} ${zoneAbbr(zone, at)}` : text;
}
