// Deletes the sample accounts (every @makemeup.test address from `npm run seed`) and everything that belongs to them,
// for launch day (the user, 2026-12-11: "delete them as they are not real"). Your own accounts and real sign-ups stay.
//
//   npm run remove-samples              shows what would go, and changes nothing
//   npm run remove-samples -- --apply   deletes it
//
// Run it in the project folder on the machine that holds the database, with MMU_DATA_DIR set if the site has it. Back up
// data/ and storage/ first. It deletes the samples' looks, photos, videos, availability, bookings, payments and notices,
// and anything real people have with them: a real learner's booking with a sample artist, or a sample tutorial they
// unlocked. Real accounts themselves are never deleted.
import { DatabaseSync } from "node:sqlite";
import { existsSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";

const SAMPLE = "%@makemeup.test";
const apply = process.argv.includes("--apply");
const fail = (message: string) => {
  console.error(message);
  process.exit(1);
};

// The same places the site uses (src/lib/db.ts and src/lib/files.ts).
const file = join(process.env.MMU_DATA_DIR || join(process.cwd(), "data"), "makemeup.db");
const storage = join(process.cwd(), "storage");
if (!existsSync(file)) fail(`There's no database at ${file}. Run this in the project folder.`);

const db = new DatabaseSync(file);
db.exec("PRAGMA busy_timeout = 5000");
db.exec("PRAGMA foreign_keys = ON");

const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
const samples = `(SELECT id FROM users WHERE email LIKE '${SAMPLE}')`;
const sampleBookings = `(SELECT id FROM bookings WHERE user_id IN ${samples} OR expert_id IN ${samples})`;
const samplePayments = `(SELECT id FROM payments WHERE user_id IN ${samples} OR expert_id IN ${samples})`;
const realUser = `u.email NOT LIKE '${SAMPLE}'`;

const accounts = db.prepare(`SELECT email FROM users WHERE email LIKE '${SAMPLE}' ORDER BY email`).all() as { email: string }[];
if (accounts.length === 0) {
  console.log("There are no sample accounts. Nothing to do.");
  process.exit(0);
}

const summary = {
  "sample accounts": accounts.length,
  looks: count(`SELECT COUNT(*) AS n FROM looks WHERE expert_id IN ${samples}`),
  "photos and videos": count(`SELECT COUNT(*) AS n FROM files WHERE owner_id IN ${samples}`),
  bookings: count(`SELECT COUNT(*) AS n FROM bookings WHERE id IN ${sampleBookings}`),
  payments: count(`SELECT COUNT(*) AS n FROM payments WHERE id IN ${samplePayments}`),
  "newsletter sign-ups": count(`SELECT COUNT(*) AS n FROM newsletter_subscribers WHERE email LIKE '${SAMPLE}'`),
  "contact messages": count(`SELECT COUNT(*) AS n FROM contact_messages WHERE email LIKE '${SAMPLE}'`),
};
// What real people lose: shown as counts only, never their details.
const touched = {
  "real learners' bookings with sample artists": count(
    `SELECT COUNT(*) AS n FROM bookings b JOIN users u ON u.id = b.user_id WHERE b.expert_id IN ${samples} AND ${realUser}`,
  ),
  "sample tutorials real learners unlocked": count(
    `SELECT COUNT(*) AS n FROM purchases p JOIN users u ON u.id = p.user_id JOIN looks l ON l.id = p.look_id WHERE l.expert_id IN ${samples} AND ${realUser}`,
  ),
  "real artists' bookings from sample learners": count(
    `SELECT COUNT(*) AS n FROM bookings b JOIN users u ON u.id = b.expert_id WHERE b.user_id IN ${samples} AND ${realUser}`,
  ),
};

console.log(apply ? "Deleting:" : "This would delete (nothing is changed without --apply):");
for (const [what, n] of Object.entries(summary)) console.log(`  ${what}: ${n}`);
for (const a of accounts) console.log(`    ${a.email}`);
const lost = Object.entries(touched).filter(([, n]) => n > 0);
if (lost.length) {
  console.log("Real accounts are kept, but they lose:");
  for (const [what, n] of lost) console.log(`  ${what}: ${n}`);
}
const mentions = count(
  `SELECT COUNT(*) AS n FROM blog_posts b WHERE EXISTS (SELECT 1 FROM looks l WHERE l.expert_id IN ${samples} AND instr(b.body, l.id) > 0)`,
);
if (mentions) console.log(`Note: ${mentions} blog post(s) link to sample looks. Edit or unpublish them on the admin page.`);

if (!apply) process.exit(0);

// The files on disk, found before their rows go.
const files = db.prepare(`SELECT id, path FROM files WHERE owner_id IN ${samples}`).all() as { id: string; path: string }[];

db.exec("BEGIN");
try {
  // Rows that point at bookings or payments without cascading go first, then the bookings and payments, then the
  // accounts: deleting an account takes its profile, face data, looks, files, hours, notices and log-ins with it.
  const sampleDisputes = `(SELECT id FROM disputes WHERE payment_id IN ${samplePayments})`;
  db.exec(`DELETE FROM fix_requests WHERE payment_id IN ${samplePayments} OR dispute_id IN ${sampleDisputes}
             OR report_id IN (SELECT id FROM problem_reports WHERE payment_id IN ${samplePayments} OR user_id IN ${samples})`);
  db.exec(`DELETE FROM problem_reports WHERE payment_id IN ${samplePayments} OR user_id IN ${samples}`);
  db.exec(`DELETE FROM learner_charges WHERE user_id IN ${samples} OR payment_id IN ${samplePayments}
             OR paid_payment_id IN ${samplePayments} OR dispute_id IN ${sampleDisputes}`);
  db.exec(`DELETE FROM disputes WHERE id IN ${sampleDisputes}`);
  db.exec(`DELETE FROM learner_checks WHERE payment_id IN ${samplePayments}`);
  db.exec(`DELETE FROM refunds WHERE payment_id IN ${samplePayments}`);
  db.exec(`DELETE FROM purchases WHERE user_id IN ${samples} OR payment_id IN ${samplePayments}`);
  db.exec(`DELETE FROM ledger WHERE expert_id IN ${samples} OR payment_id IN ${samplePayments}`);
  db.exec(`DELETE FROM payouts WHERE expert_id IN ${samples}`);
  db.exec(`DELETE FROM bookings WHERE id IN ${sampleBookings}`);
  db.exec(`DELETE FROM payments WHERE id IN ${samplePayments}`);
  db.exec(`DELETE FROM contact_messages WHERE email LIKE '${SAMPLE}'`);
  db.exec(`DELETE FROM newsletter_subscribers WHERE email LIKE '${SAMPLE}'`);
  db.exec(`DELETE FROM users WHERE email LIKE '${SAMPLE}'`);
  db.exec("COMMIT");
} catch (err) {
  db.exec("ROLLBACK");
  fail(`Nothing was deleted: ${(err as Error).message}`);
}

let removed = 0;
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

const left = count(`SELECT COUNT(*) AS n FROM users WHERE email LIKE '${SAMPLE}'`);
const integrity = (db.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check;
console.log(`Done: ${left} sample accounts left, ${removed} stored files removed, database check: ${integrity}.`);
if (count("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'") === 0) {
  console.log("There's no admin account now. Sign up with your own email, confirm it, then run: npm run make-admin -- you@yourdomain.com");
}
console.log("Restart the site so no page shows what was deleted.");
