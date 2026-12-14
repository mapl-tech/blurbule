// Makes an existing account an admin: `npm run make-admin -- you@example.com`, run in the project folder (DATABASE_URL
// comes from .env). On a live site, sign up on the site with your own email and confirm it first: the sample admin
// from `npm run seed` can't log in there, because its password is printed in the README.
import { connect, schemaOf } from "./db.ts";

const email = (process.argv[2] ?? "").trim().toLowerCase();
const fail = (message: string) => {
  console.error(message);
  process.exit(1);
};

if (!email.includes("@")) fail("Give the account's email address: npm run make-admin -- you@example.com");

const db = await connect();
const user = (
  await db.query<{ id: string; role: string; email_verified_at: string | null; password_hash: string; teaches: boolean }>(
    "SELECT id, role, email_verified_at, password_hash, artist_since IS NOT NULL AS teaches FROM users WHERE email = $1",
    [email],
  )
).rows[0];

if (!user || user.password_hash === "deleted") fail(`There's no account for ${email}. Sign up on the site first, then run this again.`);
else if (user.role === "admin") console.log(`${email} is already an admin.`);
// An artist's looks and bookings belong to the artist side, so admin work gets an account of its own.
else if (user.teaches) fail(`${email} is an account that teaches. Sign up with another address for admin work.`);
else if (!user.email_verified_at) fail(`${email} hasn't confirmed its email address yet. Follow the link in the email, then run this again.`);
else {
  // Staff use the Learner portal for their own account.
  await db.query("UPDATE users SET role = 'admin', learner_since = COALESCE(learner_since, created_at) WHERE id = $1", [user.id]);
  console.log(`${email} is now an admin (database: ${await schemaOf(db)}). Open /admin on the site.`);
}
await db.end();
