// Makes an existing account an admin: `npm run make-admin -- you@example.com`, run in the project folder on the machine
// that holds the database. On a live site, sign up on the site with your own email and confirm it first: the sample
// admin from `npm run seed` can't log in there, because its password is printed in the README.
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";

const email = (process.argv[2] ?? "").trim().toLowerCase();
const fail = (message: string) => {
  console.error(message);
  process.exit(1);
};

if (!email.includes("@")) fail("Give the account's email address: npm run make-admin -- you@example.com");
// The same file the site uses (src/lib/db.ts), so run this from the project folder, with MMU_DATA_DIR set if the site has it.
const file = join(process.env.MMU_DATA_DIR || join(process.cwd(), "data"), "makemeup.db");
if (!existsSync(file)) fail(`There's no database at ${file}. Run this in the project folder, once the site has started.`);

const db = new DatabaseSync(file);
// The site may be writing at the same moment: wait for it rather than fail.
db.exec("PRAGMA busy_timeout = 5000");
// One account can learn and teach (artist_since); a database the site hasn't updated yet only has the role to go by.
const hasSides = (db.prepare("PRAGMA table_info(users)").all() as { name: string }[]).some((c) => c.name === "artist_since");
const user = db
  .prepare(`SELECT id, role, email_verified_at, password_hash, ${hasSides ? "artist_since IS NOT NULL" : "role = 'expert'"} AS teaches FROM users WHERE email = ?`)
  .get(email) as { id: string; role: string; email_verified_at: string | null; password_hash: string; teaches: number } | undefined;

if (!user || user.password_hash === "deleted") fail(`There's no account for ${email}. Sign up on the site first, then run this again.`);
else if (user.role === "admin") console.log(`${email} is already an admin.`);
// An artist's looks and bookings belong to the artist side, so admin work gets an account of its own.
else if (user.teaches) fail(`${email} is an account that teaches. Sign up with another address for admin work.`);
else if (!user.email_verified_at) fail(`${email} hasn't confirmed its email address yet. Follow the link in the email, then run this again.`);
else {
  // Staff use the Learner portal for their own account.
  db.prepare(`UPDATE users SET role = 'admin'${hasSides ? ", learner_since = COALESCE(learner_since, created_at)" : ""} WHERE id = ?`).run(user.id);
  console.log(`${email} is now an admin. Open /admin on the site.`);
}
db.close();
