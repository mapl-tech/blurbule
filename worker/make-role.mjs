// A database login of the video worker's own, allowed only what the worker does (worker/README.md): it reads and updates
// the video queue, files and recordings, swaps a recording's file on its booking, joins a session's recorded parts into
// one (the booking's join columns, Cloudflare's list of recordings), and notes in settings that it's running. Nothing else: no accounts, payments or messages. If the worker's server were ever broken into, that is all
// its password would give away.
//
//   node worker/make-role.mjs --site-env .env [--schema blurbule] [--role blurbule_worker] [--out worker-db.env]
//
// It prints the SQL to run once in Supabase (SQL editor, as the postgres user), and writes the worker's DATABASE_URL
// to --out (readable by you only). The password never appears in the SQL: Supabase gets only a SCRAM-SHA-256
// verifier of it, the form PostgreSQL stores passwords in. Running it again makes a new password (the old one stops
// working once the new SQL is run).
import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({
  options: {
    "site-env": { type: "string" },
    schema: { type: "string", default: "blurbule" },
    role: { type: "string", default: "blurbule_worker" },
    out: { type: "string", default: "worker-db.env" },
  },
});
const ident = /^[a-z_][a-z0-9_]{0,62}$/;
if (!args["site-env"] || !ident.test(args.schema) || !ident.test(args.role)) {
  console.error("Usage: node worker/make-role.mjs --site-env <file with the site's DATABASE_URL> [--schema blurbule] [--role blurbule_worker] [--out worker-db.env]");
  process.exit(1);
}

// The site's own address says where the database is: its connection pooler and the project it belongs to.
const siteUrl = readFileSync(args["site-env"], "utf8").match(/^DATABASE_URL=["']?([^"'\n]+)/m)?.[1];
if (!siteUrl) throw new Error(`No DATABASE_URL in ${args["site-env"]}.`);
const site = new URL(siteUrl);
const project = decodeURIComponent(site.username).split(".")[1];
if (!project) throw new Error("The site's DATABASE_URL isn't a Supabase pooler address (user.project@...pooler.supabase.com).");

// A long random password, and its SCRAM-SHA-256 verifier (RFC 5802 and 7677, as PostgreSQL makes them).
const password = randomBytes(30).toString("base64url");
const salt = randomBytes(16);
const iterations = 4096;
const salted = pbkdf2Sync(password.normalize("NFKC"), salt, iterations, 32, "sha256");
const clientKey = createHmac("sha256", salted).update("Client Key").digest();
const storedKey = createHash("sha256").update(clientKey).digest();
const serverKey = createHmac("sha256", salted).update("Server Key").digest();
const verifier = `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${storedKey.toString("base64")}:${serverKey.toString("base64")}`;

const { schema, role } = args;
const sql = `-- The video worker's own login (worker/make-role.mjs): only what the worker needs, in schema ${schema}.
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN CREATE ROLE ${role} LOGIN; END IF; END $$;
ALTER ROLE ${role} WITH LOGIN PASSWORD '${verifier}';
ALTER ROLE ${role} SET search_path = ${schema};
ALTER ROLE ${role} SET statement_timeout = '30s';
GRANT USAGE ON SCHEMA ${schema} TO ${role};
GRANT SELECT, UPDATE ON ${schema}.video_jobs TO ${role};
GRANT SELECT, INSERT, DELETE ON ${schema}.files TO ${role};
GRANT SELECT, INSERT, UPDATE ON ${schema}.recordings TO ${role};
GRANT SELECT (id, status, ends_at, recording_file, expert_id, recording_join_until, recording_join_attempts),
  UPDATE (recording_file, recording_join_until, recording_join_attempts) ON ${schema}.bookings TO ${role};
GRANT SELECT (booking_id, status, file_id), UPDATE (file_id) ON ${schema}.call_recordings TO ${role};
-- In settings, only its own line ("when the worker was last seen"). The site's own login owns the table, so this
-- rule doesn't apply to the site.
GRANT SELECT, INSERT, UPDATE ON ${schema}.settings TO ${role};
ALTER TABLE ${schema}.settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS video_worker_seen ON ${schema}.settings;
CREATE POLICY video_worker_seen ON ${schema}.settings TO ${role}
  USING (key = 'video_worker_seen_at') WITH CHECK (key = 'video_worker_seen_at');
`;

// The transaction pooler (port 6543): the worker holds a database connection only while it's using it.
const url = `postgresql://${encodeURIComponent(`${role}.${project}`)}:${password}@${site.hostname}:6543/postgres`;
writeFileSync(args.out, `DATABASE_URL=${url}\n`, { mode: 0o600 });
process.stdout.write(sql);
console.error(`\nThe worker's DATABASE_URL is in ${args.out} (readable by you only). Run the SQL above once in Supabase's SQL editor.`);
