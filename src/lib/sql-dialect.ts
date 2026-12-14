/**
 * The site's SQL was written for SQLite; the database is now PostgreSQL (Supabase). This turns a statement into
 * PostgreSQL's dialect where the two read the same SQL differently, so behaviour stays as it was:
 *
 * - Placeholders: `?` and `?N` become `$N`.
 * - LIKE becomes ILIKE: SQLite's LIKE ignores case; PostgreSQL's doesn't.
 * - `x IS ?` becomes `x IS NOT DISTINCT FROM ?` (and `IS NOT ?` the opposite): SQLite's IS compares any two values,
 *   NULLs included; PostgreSQL's IS only takes NULL, TRUE and FALSE.
 * - ORDER BY puts empty values (NULL) where SQLite does: first going up, last going down. PostgreSQL does the opposite,
 *   so each sort key gets NULLS FIRST or NULLS LAST, except a plain column that can never be empty (it changes nothing
 *   there, and leaving it off lets an index do the sorting).
 *
 * Everything inside quotes and comments is left alone. Each distinct statement is translated once and remembered.
 */

type Tok = { k: "str" | "qid" | "cmt" | "ws" | "param" | "word" | "num" | "op"; v: string };

function tokenize(sql: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i];
    if (c === "'" || c === '"') {
      let j = i + 1;
      for (;;) {
        if (j >= n) throw new Error(`Unclosed quote in SQL: ${sql.slice(i, i + 60)}`);
        if (sql[j] === c) {
          if (sql[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      out.push({ k: c === "'" ? "str" : "qid", v: sql.slice(i, j + 1) });
      i = j + 1;
    } else if (c === "-" && sql[i + 1] === "-") {
      let j = i;
      while (j < n && sql[j] !== "\n") j++;
      out.push({ k: "cmt", v: sql.slice(i, j) });
      i = j;
    } else if (c === "/" && sql[i + 1] === "*") {
      const j = sql.indexOf("*/", i + 2);
      const end = j === -1 ? n : j + 2;
      out.push({ k: "cmt", v: sql.slice(i, end) });
      i = end;
    } else if (/\s/.test(c)) {
      let j = i;
      while (j < n && /\s/.test(sql[j])) j++;
      out.push({ k: "ws", v: sql.slice(i, j) });
      i = j;
    } else if (c === "?") {
      let j = i + 1;
      while (j < n && /[0-9]/.test(sql[j])) j++;
      out.push({ k: "param", v: sql.slice(i, j) });
      i = j;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < n && /[A-Za-z0-9_$]/.test(sql[j])) j++;
      out.push({ k: "word", v: sql.slice(i, j) });
      i = j;
    } else if (/[0-9]/.test(c)) {
      let j = i;
      while (j < n && /[0-9.eE]/.test(sql[j])) j++;
      out.push({ k: "num", v: sql.slice(i, j) });
      i = j;
    } else {
      const two = sql.slice(i, i + 2);
      const len = ["<=", ">=", "<>", "!=", "||", "::", "->"].includes(two) ? 2 : 1;
      out.push({ k: "op", v: sql.slice(i, i + len) });
      i += len;
    }
  }
  return out;
}

const isWord = (t: Tok | undefined, w: string) => !!t && t.k === "word" && t.v.toUpperCase() === w;
const significant = (t: Tok) => t.k !== "ws" && t.k !== "cmt";

/** The next significant token's index after i, or -1. */
function nextSig(toks: Tok[], i: number) {
  for (let j = i + 1; j < toks.length; j++) if (significant(toks[j])) return j;
  return -1;
}

// Words that end an ORDER BY list at its own depth.
const ORDER_END = new Set(["LIMIT", "OFFSET", "FETCH", "UNION", "INTERSECT", "EXCEPT", "FOR", "WINDOW", "RETURNING"]);

function placeholders(toks: Tok[]) {
  const params = toks.filter((t) => t.k === "param");
  const numbered = params.filter((t) => t.v.length > 1).length;
  if (numbered && numbered !== params.length) throw new Error("SQL mixes ? and ?N placeholders");
  let next = 0;
  for (const t of params) t.v = numbered ? `$${t.v.slice(1)}` : `$${++next}`;
}

function likeAndIs(toks: Tok[]) {
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (isWord(t, "LIKE")) t.v = "ILIKE";
    else if (isWord(t, "IS")) {
      const a = nextSig(toks, i);
      if (a === -1) continue;
      if (toks[a].k === "param") t.v = "IS NOT DISTINCT FROM";
      else if (isWord(toks[a], "NOT")) {
        const b = nextSig(toks, a);
        if (b !== -1 && toks[b].k === "param") {
          t.v = "IS DISTINCT FROM";
          toks[a].v = "";
        }
      }
    }
  }
}

function orderNulls(toks: Tok[], notNull: ReadonlySet<string>) {
  // Depth of each token, so a sort list is read at its own level (subqueries, OVER (...), function arguments).
  const depth: number[] = [];
  let d = 0;
  for (const t of toks) {
    if (t.k === "op" && t.v === ")") d--;
    depth.push(d);
    if (t.k === "op" && t.v === "(") d++;
  }
  const inserts: { after: number; text: string }[] = [];
  for (let i = 0; i < toks.length; i++) {
    if (!isWord(toks[i], "ORDER")) continue;
    const by = nextSig(toks, i);
    if (by === -1 || !isWord(toks[by], "BY")) continue;
    const level = depth[i];
    let term: number[] = [];
    const finish = () => {
      const sig = term.filter((j) => significant(toks[j]));
      if (!sig.length) return;
      const words = sig.map((j) => (toks[j].k === "word" ? toks[j].v.toUpperCase() : toks[j].v));
      if (words.includes("NULLS")) return;
      const last = words[words.length - 1];
      const desc = last === "DESC";
      const core = last === "DESC" || last === "ASC" ? sig.slice(0, -1) : sig;
      // A plain column (maybe table-qualified) that is never NULL needs nothing.
      const plain =
        (core.length === 1 && toks[core[0]].k === "word") ||
        (core.length === 3 && toks[core[0]].k === "word" && toks[core[1]].v === "." && toks[core[2]].k === "word");
      if (plain && notNull.has(toks[core[core.length - 1]].v.toLowerCase())) return;
      inserts.push({ after: sig[sig.length - 1], text: desc ? " NULLS LAST" : " NULLS FIRST" });
    };
    let j = by + 1;
    for (; j < toks.length; j++) {
      const t = toks[j];
      // An enclosing bracket closing (its ")" sits a level up) or the statement ending.
      if (depth[j] < level || (depth[j] === level && t.k === "op" && t.v === ";")) break;
      if (depth[j] === level && t.k === "word" && ORDER_END.has(t.v.toUpperCase())) break;
      if (depth[j] === level && t.k === "op" && t.v === ",") {
        finish();
        term = [];
        continue;
      }
      term.push(j);
    }
    finish();
    i = j - 1;
  }
  for (const ins of inserts.sort((a, b) => b.after - a.after)) toks.splice(ins.after + 1, 0, { k: "ws", v: ins.text });
}

const cache = new Map<string, string>();

/** The statement in PostgreSQL's dialect. `notNull` names the columns that are NOT NULL in every table that has them. */
export function toPg(sql: string, notNull: ReadonlySet<string>): string {
  const hit = cache.get(sql);
  if (hit !== undefined) return hit;
  const toks = tokenize(sql);
  placeholders(toks);
  likeAndIs(toks);
  orderNulls(toks, notNull);
  const out = toks.map((t) => t.v).join("");
  if (cache.size > 5000) cache.clear();
  cache.set(sql, out);
  return out;
}
