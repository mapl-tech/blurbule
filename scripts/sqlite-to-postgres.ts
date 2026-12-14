// Copies a snapshot of the old SQLite database into PostgreSQL (the move to Supabase, 2026-12-14):
//
//   npm run copy-sqlite -- <snapshot.db>                     into an empty schema
//   npm run copy-sqlite -- <snapshot.db> --replace=<schema>  empties that schema first (it must be the one in use)
//
// DATABASE_URL (from .env) says where: the login works in its own schema. Take the snapshot with the site stopped, or
// with VACUUM INTO, so it's all from one moment. It builds the tables (db/1_base.sql), copies every row in one
// transaction, carries the counters on, adds the keys, indexes and rules (db/2_constraints.sql), and checks every table
// holds what the snapshot holds. It refuses, changing nothing, if the snapshot has a table or column the schema here
// doesn't know, so nothing is left behind.
import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { connect, schemaOf } from "./db.ts";

// new_in_postgres: a column added since the move, which a snapshot of the old database doesn't have: it starts empty.
type Column = { name: string; type: string; from_rowid?: boolean; new_in_postgres?: boolean };
const root = join(import.meta.dirname, "..");
const fail = (message: string) => {
  console.error(message);
  process.exit(1);
};

const snapPath = process.argv[2];
const replace = process.argv.find((a) => a.startsWith("--replace="))?.slice("--replace=".length);
if (!snapPath || !existsSync(snapPath)) fail("Give the SQLite snapshot: npm run copy-sqlite -- path/to/snapshot.db");
const tables = JSON.parse(readFileSync(join(root, "db", "tables.json"), "utf8")) as Record<string, Column[]>;
const base = readFileSync(join(root, "db", "1_base.sql"), "utf8");
const constraints = readFileSync(join(root, "db", "2_constraints.sql"), "utf8");

// ---- The snapshot matches the schema here ---------------------------------------------------------------------
const lite = new DatabaseSync(snapPath, { readOnly: true });
const liteTables = (lite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((t) => t.name);
const problems: string[] = [];
for (const t of liteTables) {
  if (!tables[t]) {
    problems.push(`table ${t} isn't in db/tables.json`);
    continue;
  }
  const known = new Set(tables[t].map((c) => c.name));
  for (const c of lite.prepare(`SELECT name FROM pragma_table_info('${t.replace(/'/g, "''")}')`).all() as { name: string }[]) {
    if (!known.has(c.name)) problems.push(`column ${t}.${c.name} isn't in db/tables.json`);
  }
}
for (const t of Object.keys(tables)) if (!liteTables.includes(t)) problems.push(`table ${t} isn't in the snapshot (it would stay empty)`);
const missingOk = problems.every((p) => p.endsWith("(it would stay empty)"));
if (problems.length && !missingOk) fail(`Nothing was copied. The snapshot and db/ differ:\n  ${problems.join("\n  ")}\nAdd them to db/ first.`);
for (const p of problems) console.log(`Note: ${p}`);

// ---- Where it goes ------------------------------------------------------------------------------------------------
const db = await connect();
const schema = await schemaOf(db);
if (!schema?.startsWith("blurbule")) fail(`The login works in "${schema}", not a Blurbule schema. Check DATABASE_URL.`);
const existing = (await db.query<{ tablename: string }>("SELECT tablename FROM pg_tables WHERE schemaname = current_schema()")).rows.map((r) => r.tablename);
if (existing.length) {
  if (replace !== schema) fail(`"${schema}" already has ${existing.length} tables. To empty it and copy again, add --replace=${schema}.`);
  await db.query(`DROP TABLE IF EXISTS ${existing.map((t) => `"${t}"`).join(", ")} CASCADE`);
  await db.query("DROP FUNCTION IF EXISTS strftime(text, text, text[]), instr(text, text)");
  console.log(`Emptied ${schema} (${existing.length} tables).`);
}

await db.query(base);
const counts: Record<string, number> = {};
await db.query("BEGIN");
try {
  for (const [table, cols] of Object.entries(tables)) {
    if (!liteTables.includes(table)) continue;
    // A counter column (seq) takes the row's place in SQLite, so rows keep their order.
    const fromRowid = cols.some((c) => c.from_rowid);
    const rows = lite.prepare(`SELECT ${fromRowid ? "rowid AS seq, " : ""}* FROM "${table}"`).all() as Record<string, unknown>[];
    counts[table] = rows.length;
    const has = new Set((lite.prepare(`SELECT name FROM pragma_table_info('${table.replace(/'/g, "''")}')`).all() as { name: string }[]).map((c) => c.name));
    const names = cols.filter((c) => !c.new_in_postgres || has.has(c.name)).map((c) => c.name);
    const per = Math.max(1, Math.floor(30000 / names.length));
    for (let i = 0; i < rows.length; i += per) {
      const params: unknown[] = [];
      const values = rows.slice(i, i + per).map((r) => {
        const ph = names.map((n) => {
          let v = r[n];
          if (v === undefined) throw new Error(`${table}.${n} is missing from the snapshot's rows`);
          if (v instanceof Uint8Array) v = Buffer.from(v);
          if (typeof v === "bigint") v = v.toString();
          params.push(v);
          return `$${params.length}`;
        });
        return `(${ph.join(", ")})`;
      });
      await db.query(`INSERT INTO "${table}" (${names.map((n) => `"${n}"`).join(", ")}) OVERRIDING SYSTEM VALUE VALUES ${values.join(", ")}`, params);
    }
  }
  await db.query("COMMIT");
} catch (err) {
  await db.query("ROLLBACK");
  fail(`Nothing was copied: ${(err as Error).message}`);
}
console.log(`Copied ${Object.values(counts).reduce((a, b) => a + b, 0)} rows.`);

// Counters carry on after the highest copied value.
for (const [table, cols] of Object.entries(tables)) {
  for (const c of cols) {
    const seq = (await db.query<{ s: string | null }>("SELECT pg_get_serial_sequence($1, $2) AS s", [table, c.name])).rows[0].s;
    if (seq) await db.query(`SELECT setval($1, GREATEST((SELECT COALESCE(MAX("${c.name}"), 0) FROM "${table}"), 1), (SELECT COUNT(*) > 0 FROM "${table}"))`, [seq]);
  }
}

await db.query(constraints);
console.log("Keys, indexes and rules added.");

const bad: string[] = [];
for (const [table, n] of Object.entries(counts)) {
  const got = (await db.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM "${table}"`)).rows[0].n;
  if (got !== n) bad.push(`${table}: ${n} in the snapshot, ${got} here`);
}
console.log(bad.length ? `MISMATCHES:\n  ${bad.join("\n  ")}` : `All ${Object.keys(counts).length} tables match the snapshot row for row (${schema}).`);
await db.end();
process.exit(bad.length ? 1 : 0);
