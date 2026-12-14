// The daily credit check: the smallest possible request (one 1:1 image on the default model). With no API credit
// Kling refuses it at once with code 1102 and nothing is spent; with credit it costs about one cheap image.
// Run: node scripts/kling/credit-probe.mjs   (the key is never printed)
import { KEY, redact } from "./key.mjs";

const r = await fetch("https://api-singapore.klingai.com/v1/images/generations", {
  method: "POST",
  headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
  body: JSON.stringify({ prompt: "a small pink flower on a plain cream background", n: 1, aspect_ratio: "1:1" }),
});
const text = await r.text();
let code;
try {
  code = JSON.parse(text).code;
} catch {}
console.log(r.status, redact(text).slice(0, 300));
console.log(code === 0 ? "CREDIT: yes (a task was created)" : code === 1102 ? "CREDIT: none (1102, nothing spent)" : `CREDIT: unknown (code ${code})`);
