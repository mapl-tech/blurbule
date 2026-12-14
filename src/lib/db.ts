import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import pg from "pg";
import { translate } from "./sql-dialect";
import { SUPABASE_ROOT_CA } from "./supabase-ca";

/**
 * Blurbule's database: PostgreSQL on Supabase (the user, 2026-12-14), reached through DATABASE_URL. The site logs in as
 * its own role, whose search_path is its own schema (blurbule for the real site), so the SQL names tables plainly.
 * Tables, keys and indexes are in db/*.sql; scripts/sqlite-to-postgres.ts copied the SQLite database across.
 *
 * Statements are still written as they were for SQLite where the two agree; lib/sql-dialect.ts translates the rest
 * (placeholders, LIKE, IS ?, where NULLs sort), and the schema has strftime() and instr() as SQLite had them.
 */

// Where a computer running the site for development keeps the keys it makes for itself when they aren't set: the sealing
// key (lib/sealed.ts) and the web push keys (lib/notifications.ts). A live site takes both from its settings instead.
// MMU_DATA_DIR if set, data/ in the project otherwise.
export const DATA_DIR = process.env.MMU_DATA_DIR || join(process.cwd(), "data");

// Whole numbers come back as numbers, as they did from SQLite: COUNT() and SUM() give bigint and numeric, which the
// driver would otherwise hand over as strings. Every amount the site stores is in cents, well within a number's range.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => Number(v));
// True and false come back as 1 and 0, as SQLite gave them: the code reads flags worked out in SQL (`x IS NOT NULL AS
// learns`, EXISTS (...)) as numbers. No table stores a boolean column; they keep 0/1 integers as before.
pg.types.setTypeParser(pg.types.builtins.BOOL, (v) => (v === "t" ? 1 : 0));

declare global {
  var __mmuPool: pg.Pool | undefined;
}

// On Netlify the site runs in functions that are paused between requests, sometimes for hours. A connection kept from
// before such a pause may have been dropped on the way without either end being told, and a query sent on it would
// wait until the request timed out. So after two minutes without a query, the next one starts on fresh connections,
// and the old ones are closed in the background. A transaction keeps its own connection throughout. Timed with
// performance.now(): Next.js doesn't let pages being made in advance read the clock (Date.now()).
const FRESH_AFTER_MS = 2 * 60_000;
let lastQueryAt = 0;

function pool(): pg.Pool {
  const old = globalThis.__mmuPool;
  const now = performance.now();
  if (old && now - lastQueryAt > FRESH_AFTER_MS) {
    globalThis.__mmuPool = undefined;
    void old.end().catch(() => {});
  }
  lastQueryAt = now;
  if (globalThis.__mmuPool) return globalThis.__mmuPool;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL isn't set: the site needs it to reach its database (see .env.example).");
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  const p = new pg.Pool({
    connectionString: url,
    // Supabase's certificate is checked against its own root (lib/supabase-ca.ts); a database on this machine has none.
    ssl: local ? undefined : { ca: SUPABASE_ROOT_CA, rejectUnauthorized: true },
    max: Number(process.env.DATABASE_POOL_SIZE) || 10,
    idleTimeoutMillis: 60_000,
    connectionTimeoutMillis: 15_000,
  });
  // A connection that drops while idle is replaced on the next query; this stops it taking the server down.
  p.on("error", (err) => console.error("[db] An idle database connection failed.", err.message));
  return (globalThis.__mmuPool = p);
}

// Columns that are NOT NULL in every table that has them: lib/sql-dialect.ts leaves their ORDER BY alone. Read once.
let notNull: Promise<ReadonlySet<string>> | null = null;
function notNullColumns(): Promise<ReadonlySet<string>> {
  notNull ??= pool()
    .query<{ name: string }>(
      `SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema()
       GROUP BY column_name HAVING bool_and(is_nullable = 'NO')`,
    )
    .then((r) => new Set(r.rows.map((x) => x.name)))
    .catch((err) => {
      notNull = null;
      throw err;
    });
  return notNull;
}

type Param = string | number | bigint | boolean | null | undefined | Buffer | Uint8Array;
const norm = (params: Param[]) =>
  params.map((p) => (p === undefined ? null : typeof p === "boolean" ? (p ? 1 : 0) : typeof p === "bigint" ? p.toString() : p));

// The transaction being run, if any (see tx): its connection, whether it's still open, transactions inside it, and
// work to do once it has committed (afterCommit).
type TxState = { client: pg.PoolClient; open: boolean; joined: Set<Promise<unknown>>; after: (() => Promise<unknown>)[] };
const current = new AsyncLocalStorage<TxState>();

/**
 * Work outside the database that must follow a change to it, such as deleting a file from storage once its row is
 * gone: inside a transaction it runs once the transaction has committed, and not at all if it rolls back; outside one,
 * it runs now. Either way it's waited for, and a failure is logged rather than thrown (the change itself is made).
 */
export async function afterCommit(work: () => Promise<unknown>) {
  const t = current.getStore();
  if (t?.open) {
    t.after.push(work);
    return;
  }
  await work().catch((err) => console.error("[db] Work after a change failed.", err));
}

// A connection can drop without either end being told until it's used (a network blip, or the database's pooler
// closing it): the next statement sent on it fails at once with ECONNRESET or "Connection terminated". The pool throws
// that connection away, so a read outside a transaction is tried once more, on another. A change isn't: it may have
// been made before the connection dropped.
const DROPPED = /ECONNRESET|EPIPE|ETIMEDOUT|Connection terminated|Connection (?:ended|closed)|connection error/i;
const isRead = (text: string) => /^\s*SELECT\b/i.test(text) || (/^\s*WITH\b/i.test(text) && !/\b(?:INSERT|UPDATE|DELETE|MERGE)\b/i.test(text));

async function query(sql: string, params: Param[]) {
  const { text, order } = translate(sql, await notNullColumns());
  // Each $n gets the value SQLite would have given it; one the statement doesn't use isn't sent.
  const values = norm(order.map((n) => params[n - 1]));
  // Inside a transaction, its connection; work started there and still going after it ended uses the pool, as
  // anything else would (the connection may be someone else's by then).
  const t = current.getStore();
  const client = t?.open ? t.client : undefined;
  try {
    try {
      return await (client ?? pool()).query(text, values);
    } catch (err) {
      const code = (err as { code?: unknown }).code;
      if (client || !isRead(text) || !(err instanceof Error) || !DROPPED.test(`${typeof code === "string" ? code : ""} ${err.message}`)) throw err;
      console.warn(`[db] A database connection dropped (${typeof code === "string" ? code : err.message}); reading again on another.`);
      return await pool().query(text, values);
    }
  } catch (err) {
    // Which statement failed, for the server's log; the values aren't logged (they can be personal).
    if (err instanceof Error) err.message = `${err.message}\n  in SQL: ${text.replace(/\s+/g, " ").slice(0, 600)}`;
    throw err;
  }
}

/** The first row, or undefined. */
export async function one<T>(sql: string, ...params: Param[]): Promise<T | undefined> {
  return (await query(sql, params)).rows[0] as T | undefined;
}

export async function all<T>(sql: string, ...params: Param[]): Promise<T[]> {
  return (await query(sql, params)).rows as T[];
}

/** For INSERT, UPDATE and DELETE: how many rows it changed. */
export async function run(sql: string, ...params: Param[]): Promise<{ changes: number }> {
  return { changes: (await query(sql, params)).rowCount ?? 0 };
}

// SQLite let one transaction write at a time (BEGIN IMMEDIATE). Every transaction here takes the same lock first, so
// they still run one after another, and what one reads before it writes can't change under it.
const TX_LOCK = 0x426c7262; // "Blrb"

/**
 * Runs fn inside a transaction: committed if it finishes, rolled back if it throws. Every query fn makes (through one,
 * all and run, however deep) is part of it. A tx inside another joins it, and the outer one waits for it before
 * committing, even one started without being waited for (an email sent in the background, say).
 */
export async function tx<T>(fn: () => T | Promise<T>): Promise<T> {
  const outer = current.getStore();
  if (outer?.open) {
    const inner = (async () => fn())();
    outer.joined.add(inner);
    try {
      return await inner;
    } finally {
      outer.joined.delete(inner);
    }
  }
  const client = await pool().connect();
  const state: TxState = { client, open: true, joined: new Set(), after: [] };
  let result: T;
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [TX_LOCK]);
    result = await current.run(state, fn);
    while (state.joined.size) await Promise.allSettled([...state.joined]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    state.open = false;
    client.release();
  }
  // Committed, and the connection (and the lock) given back first: this work can be slow, such as storage calls.
  for (const work of state.after) await work().catch((err) => console.error("[db] Work after a change failed.", err));
  return result;
}

export const newId = () => randomUUID();
export const nowIso = () => new Date().toISOString();

export function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
