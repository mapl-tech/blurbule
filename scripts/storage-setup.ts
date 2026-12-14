// Sets up the storage bucket for the site: the rule (CORS) that lets people's browsers send videos straight to it and
// play them from it, for the site's own addresses only. Without it, uploads fail and videos don't play in Chrome or
// Firefox. Then it checks, as a browser would, that the rule works, and that the site's keys can save, read and delete
// files. Run it once when the bucket is new, and again if the site's address changes.
//
//   node --env-file=<the site's settings> --conditions=react-server scripts/storage-setup.ts [--origin <address>]... [--apply]
//
// It needs SITE_URL (the www twin of the address is added) and STORAGE_ENDPOINT, STORAGE_BUCKET, STORAGE_ACCESS_KEY_ID
// and STORAGE_SECRET_ACCESS_KEY. --origin adds another address, such as https://blurbule.netlify.app.
//
// Cloudflare R2: the site's own keys should only reach files in this one bucket (an "Object Read & Write" token
// limited to it), so they can't change the bucket's rules, and that's how it should be. Paste the rule this prints
// into Cloudflare (R2 › the bucket › Settings › CORS Policy › Add CORS policy › JSON › Save), then run this again to
// check. Or run it once with --apply, with an account token's keys ("Admin Read & Write") in place of the site's.
// Unfinished uploads need no rule: the site throws them away after a day, and R2 after seven days in any case.
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { AwsClient } from "aws4fetch";
import { deleteObject, getBytes, putObject, storageReady } from "../src/lib/storage.ts";

const { values: args } = parseArgs({ options: { origin: { type: "string", multiple: true }, apply: { type: "boolean", default: false } } });
const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};
const site = process.env.SITE_URL?.trim();
if (!site) fail("SITE_URL isn't set: the rule is for the site's address.");
if (!storageReady()) fail("Storage isn't set up: STORAGE_ENDPOINT, STORAGE_BUCKET, STORAGE_ACCESS_KEY_ID and STORAGE_SECRET_ACCESS_KEY.");

// The site's addresses: its own, the other spelling of it (with or without www: either may be typed), and any added.
const origins = new Set<string>();
const main = new URL(site!);
origins.add(main.origin);
if (!/^(localhost|127\.|\[)/.test(main.hostname) && !main.hostname.endsWith(".netlify.app")) {
  const twin = main.hostname.startsWith("www.") ? main.hostname.slice(4) : `www.${main.hostname}`;
  origins.add(`${main.protocol}//${twin}${main.port ? `:${main.port}` : ""}`);
}
for (const o of args.origin ?? []) origins.add(new URL(o).origin);

const RULE = {
  AllowedOrigins: [...origins],
  AllowedMethods: ["GET", "PUT", "HEAD"],
  AllowedHeaders: ["content-type", "range"],
  ExposeHeaders: ["ETag"],
  MaxAgeSeconds: 3600,
};
console.log("The rule, for Cloudflare (R2 › the bucket › Settings › CORS Policy › Add CORS policy › JSON):\n");
console.log(`${JSON.stringify([RULE], null, 2)}\n`);

const endpoint = process.env.STORAGE_ENDPOINT!.trim().replace(/\/+$/, "");
const bucket = process.env.STORAGE_BUCKET!.trim();
let failed = false;

if (args.apply) {
  const client = new AwsClient({
    accessKeyId: process.env.STORAGE_ACCESS_KEY_ID!.trim(),
    secretAccessKey: process.env.STORAGE_SECRET_ACCESS_KEY!.trim(),
    service: "s3",
    region: process.env.STORAGE_REGION?.trim() || "auto",
  });
  const tag = (name: string, values: string[]) => values.map((v) => `<${name}>${v}</${name}>`).join("");
  const xml =
    `<?xml version="1.0" encoding="UTF-8"?><CORSConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><CORSRule>` +
    tag("AllowedOrigin", RULE.AllowedOrigins) + tag("AllowedMethod", RULE.AllowedMethods) + tag("AllowedHeader", RULE.AllowedHeaders) +
    tag("ExposeHeader", RULE.ExposeHeaders) + `<MaxAgeSeconds>${RULE.MaxAgeSeconds}</MaxAgeSeconds></CORSRule></CORSConfiguration>`;
  const res = await client.fetch(`${endpoint}/${bucket}?cors`, {
    method: "PUT",
    body: xml,
    headers: { "content-type": "application/xml", "content-md5": createHash("md5").update(xml).digest("base64") },
  });
  const code = (await res.text()).match(/<Code>([^<]+)<\/Code>/)?.[1];
  if (res.ok) console.log("Applied the rule to the bucket.\n");
  else if (res.status === 403) {
    console.log("These keys can't change the bucket's rules (as the site's own keys shouldn't). Paste the rule above into Cloudflare instead.\n");
    failed = true;
  } else {
    console.log(`Storage answered ${res.status}${code ? ` (${code})` : ""} to the rule. Paste it into the storage's own settings instead.\n`);
    failed = true;
  }
}

// As a browser would: before sending a video piece or fetching one, it asks storage whether the site may (a preflight).
console.log("Checking, as a browser would:");
const probe = `${endpoint}/${bucket}/.setup-check`;
const ask = (origin: string, method: string) =>
  fetch(probe, { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": method } });
for (const origin of origins) {
  for (const method of ["PUT", "GET"]) {
    const res = await ask(origin, method);
    const allowedOrigin = res.headers.get("access-control-allow-origin");
    const methods = (res.headers.get("access-control-allow-methods") ?? "").toUpperCase();
    const good = res.ok && (allowedOrigin === origin || allowedOrigin === "*") && methods.includes(method);
    if (!good) failed = true;
    console.log(`  ${good ? "OK  " : "FAIL"} ${method === "PUT" ? "sending videos" : "playing videos"} from ${origin}${good ? "" : ` (storage answered ${res.status}${allowedOrigin ? `, for ${allowedOrigin}` : ", with no permission"})`}`);
  }
}
const stranger = await ask("https://example.com", "GET");
const strangerAllowed = stranger.headers.get("access-control-allow-origin");
if (strangerAllowed) {
  console.log(`  NOTE other sites' pages may use this storage too (it answered ${strangerAllowed}): fine for a test bucket, not for the real one.`);
} else console.log("  OK   other sites' pages are turned away");

// The keys: save, read back and delete a small file.
try {
  const body = new TextEncoder().encode(`storage-setup ${new Date().toISOString()}`);
  await putObject(".setup-check", body, "text/plain");
  const back = await getBytes(".setup-check");
  await deleteObject(".setup-check");
  const same = !!back && Buffer.from(back).equals(Buffer.from(body));
  if (!same) failed = true;
  console.log(`  ${same ? "OK  " : "FAIL"} the site's keys save, read and delete files`);
} catch (err) {
  failed = true;
  console.log(`  FAIL the site's keys couldn't save, read or delete a file: ${(err as Error).message}`);
}
console.log(failed ? "\nNot ready yet: see above." : "\nThe bucket is ready for the site.");
process.exit(failed ? 1 : 0);
