// The database, for the scripts in this folder: reached as the site reaches it (src/lib/db.ts), through DATABASE_URL
// (the npm scripts read it from the project's .env), with Supabase's certificate checked. Statements here are
// PostgreSQL. Each script says what it changes before it changes anything.
import pg from "pg";
import { SUPABASE_ROOT_CA } from "../src/lib/supabase-ca.ts";

// Whole numbers as numbers (COUNT() gives bigint), as the site reads them.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));

export async function connect(): Promise<pg.Client> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL isn't set. Run this in the project folder, where .env has it, or set it first.");
    process.exit(1);
  }
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  const client = new pg.Client({ connectionString: url, ssl: local ? undefined : { ca: SUPABASE_ROOT_CA, rejectUnauthorized: true } });
  client.on("error", () => {});
  await client.connect();
  return client;
}

/** The schema the login works in (its search_path): blurbule for the real site, blurbule_stage for staging. */
export async function schemaOf(client: pg.Client): Promise<string> {
  return (await client.query<{ s: string }>("SELECT current_schema() AS s")).rows[0].s;
}
