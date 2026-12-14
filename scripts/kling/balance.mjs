// Read-only: lists the Kling account's resource packs and what's left in them. Generates nothing and spends nothing.
// Run: node scripts/kling/balance.mjs   (the key is never printed)
import { KEY, redact } from "./key.mjs";

const end = Date.now();
const start = end - 360 * 24 * 3600 * 1000;
let usable = 0;
for (const base of ["https://api-singapore.klingai.com", "https://api.klingai.com"]) {
  try {
    const r = await fetch(`${base}/account/costs?start_time=${start}&end_time=${end}`, { headers: { Authorization: `Bearer ${KEY}` } });
    const t = await r.text();
    let j;
    try {
      j = JSON.parse(t);
    } catch {}
    const packs = j?.data?.resource_pack_subscribe_infos;
    if (Array.isArray(packs)) {
      console.log(base, r.status, `code ${j.code}`, `${packs.length} pack(s)`);
      for (const p of packs) {
        const expires = p.invalid_time ? new Date(p.invalid_time).toISOString().slice(0, 10) : "-";
        console.log("  ", p.resource_pack_name, "|", p.resource_pack_type, "| status:", p.status, "| remaining:", p.remaining_quantity, "of", p.total_quantity, "| expires:", expires);
        if (p.status === "online" && Number(p.remaining_quantity) > 0) usable++;
      }
    } else console.log(base, r.status, redact(t).slice(0, 300));
  } catch (e) {
    console.log(base, "ERR", redact(e.message));
  }
}
console.log(usable ? `CREDIT: ${usable} usable pack(s)` : "CREDIT: none usable");
