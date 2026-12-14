// Deletes the sample accounts (every @makemeup.test address from `npm run seed`) and everything that belongs to them,
// for launch day (the user, 2026-12-11: "delete them as they are not real"). Your own accounts and real sign-ups stay.
//
//   npm run remove-samples                shows what would go, and changes nothing
//   npm run remove-samples -- --rehearse  deletes it all inside a transaction, then undoes it: proves it would work
//   npm run remove-samples -- --apply     deletes it
//
// Run it in the project folder (DATABASE_URL comes from .env). Back up first: Supabase's backups, or a copy of the
// schema. It deletes the samples' looks, photos, videos, availability, bookings, payments and notices, and anything real
// people have with them: a real learner's booking with a sample artist, or a sample tutorial they unlocked. Real
// accounts themselves are never deleted.
import { existsSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { connect, schemaOf } from "./db.ts";

const SAMPLE = "%@makemeup.test";
const apply = process.argv.includes("--apply");
const rehearse = !apply && process.argv.includes("--rehearse");
const fail = (message: string) => {
  console.error(message);
  process.exit(1);
};

const db = await connect();
const count = async (sql: string) => (await db.query<{ n: number }>(sql)).rows[0].n;
const samples = `(SELECT id FROM users WHERE email LIKE '${SAMPLE}')`;
const sampleBookings = `(SELECT id FROM bookings WHERE user_id IN ${samples} OR expert_id IN ${samples})`;
const samplePayments = `(SELECT id FROM payments WHERE user_id IN ${samples} OR expert_id IN ${samples})`;
const realUser = `u.email NOT LIKE '${SAMPLE}'`;

const accounts = (await db.query<{ email: string }>(`SELECT email FROM users WHERE email LIKE '${SAMPLE}' ORDER BY email`)).rows;
if (accounts.length === 0) {
  console.log("There are no sample accounts. Nothing to do.");
  await db.end();
  process.exit(0);
}

const summary = {
  "sample accounts": accounts.length,
  looks: await count(`SELECT COUNT(*) AS n FROM looks WHERE expert_id IN ${samples}`),
  "photos and videos": await count(`SELECT COUNT(*) AS n FROM files WHERE owner_id IN ${samples}`),
  bookings: await count(`SELECT COUNT(*) AS n FROM bookings WHERE id IN ${sampleBookings}`),
  payments: await count(`SELECT COUNT(*) AS n FROM payments WHERE id IN ${samplePayments}`),
  "newsletter sign-ups": await count(`SELECT COUNT(*) AS n FROM newsletter_subscribers WHERE email LIKE '${SAMPLE}'`),
  "contact messages": await count(`SELECT COUNT(*) AS n FROM contact_messages WHERE email LIKE '${SAMPLE}'`),
};
// What real people lose: shown as counts only, never their details.
const touched = {
  "real learners' bookings with sample artists": await count(
    `SELECT COUNT(*) AS n FROM bookings b JOIN users u ON u.id = b.user_id WHERE b.expert_id IN ${samples} AND ${realUser}`,
  ),
  "sample tutorials real learners unlocked": await count(
    `SELECT COUNT(*) AS n FROM purchases p JOIN users u ON u.id = p.user_id JOIN looks l ON l.id = p.look_id WHERE l.expert_id IN ${samples} AND ${realUser}`,
  ),
  "real artists' bookings from sample learners": await count(
    `SELECT COUNT(*) AS n FROM bookings b JOIN users u ON u.id = b.expert_id WHERE b.user_id IN ${samples} AND ${realUser}`,
  ),
};

console.log(`Database: ${await schemaOf(db)}`);
console.log(apply ? "Deleting:" : rehearse ? "Rehearsing (everything is undone at the end):" : "This would delete (nothing is changed without --apply):");
for (const [what, n] of Object.entries(summary)) console.log(`  ${what}: ${n}`);
for (const a of accounts) console.log(`    ${a.email}`);
const lost = Object.entries(touched).filter(([, n]) => n > 0);
if (lost.length) {
  console.log("Real accounts are kept, but they lose:");
  for (const [what, n] of lost) console.log(`  ${what}: ${n}`);
}
const mentions = await count(
  `SELECT COUNT(*) AS n FROM blog_posts b WHERE EXISTS (SELECT 1 FROM looks l WHERE l.expert_id IN ${samples} AND strpos(b.body, l.id) > 0)`,
);
if (mentions) console.log(`Note: ${mentions} blog post(s) link to sample looks. Edit or unpublish them on the admin page.`);

if (!apply && !rehearse) {
  await db.end();
  process.exit(0);
}

// The stored files, found before their rows go.
const files = (await db.query<{ id: string; path: string }>(`SELECT id, path FROM files WHERE owner_id IN ${samples}`)).rows;

await db.query("BEGIN");
try {
  // Rows that point at bookings or payments without cascading go first, then the bookings and payments, then the
  // accounts: deleting an account takes its profile, face data, looks, files, hours, notices and log-ins with it.
  const sampleDisputes = `(SELECT id FROM disputes WHERE payment_id IN ${samplePayments})`;
  await db.query(`DELETE FROM fix_requests WHERE payment_id IN ${samplePayments} OR dispute_id IN ${sampleDisputes}
                    OR report_id IN (SELECT id FROM problem_reports WHERE payment_id IN ${samplePayments} OR user_id IN ${samples})`);
  await db.query(`DELETE FROM problem_reports WHERE payment_id IN ${samplePayments} OR user_id IN ${samples}`);
  await db.query(`DELETE FROM learner_charges WHERE user_id IN ${samples} OR payment_id IN ${samplePayments}
                    OR paid_payment_id IN ${samplePayments} OR dispute_id IN ${sampleDisputes}`);
  await db.query(`DELETE FROM disputes WHERE id IN ${sampleDisputes}`);
  await db.query(`DELETE FROM learner_checks WHERE payment_id IN ${samplePayments}`);
  await db.query(`DELETE FROM refunds WHERE payment_id IN ${samplePayments}`);
  await db.query(`DELETE FROM purchases WHERE user_id IN ${samples} OR payment_id IN ${samplePayments}`);
  await db.query(`DELETE FROM ledger WHERE expert_id IN ${samples} OR payment_id IN ${samplePayments}`);
  await db.query(`DELETE FROM payouts WHERE expert_id IN ${samples}`);
  await db.query(`DELETE FROM bookings WHERE id IN ${sampleBookings}`);
  await db.query(`DELETE FROM payments WHERE id IN ${samplePayments}`);
  await db.query(`DELETE FROM contact_messages WHERE email LIKE '${SAMPLE}'`);
  await db.query(`DELETE FROM newsletter_subscribers WHERE email LIKE '${SAMPLE}'`);
  await db.query(`DELETE FROM users WHERE email LIKE '${SAMPLE}'`);
  if (rehearse) {
    const leftNow = await count(`SELECT COUNT(*) AS n FROM users WHERE email LIKE '${SAMPLE}'`);
    await db.query("ROLLBACK");
    console.log(`Rehearsal worked: ${leftNow} sample accounts would be left. Everything was undone; nothing changed.`);
    await db.end();
    process.exit(0);
  }
  await db.query("COMMIT");
} catch (err) {
  await db.query("ROLLBACK");
  fail(`Nothing was deleted: ${(err as Error).message}`);
}

// Files kept on this machine (a copy of the site run locally); files in cloud storage are removed by the site's own
// clean-up once their rows are gone.
let removed = 0;
const storage = join(process.cwd(), "storage");
const variants = join(storage, ".variants");
const variantNames = existsSync(variants) ? readdirSync(variants) : [];
for (const f of files) {
  const abs = join(storage, f.path);
  if (existsSync(abs)) {
    unlinkSync(abs);
    removed++;
  }
  for (const name of variantNames) {
    if (name.startsWith(`${f.id}-`)) {
      unlinkSync(join(variants, name));
      removed++;
    }
  }
}

const left = await count(`SELECT COUNT(*) AS n FROM users WHERE email LIKE '${SAMPLE}'`);
console.log(`Done: ${left} sample accounts left${removed ? `, ${removed} files removed from this machine` : ""}.`);
if ((await count("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'")) === 0) {
  console.log("There's no admin account now. Sign up with your own email, confirm it, then run: npm run make-admin -- you@yourdomain.com");
}
await db.end();
