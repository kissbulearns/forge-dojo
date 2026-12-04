/**
 * Plain-text handling of learner SQL: splitting a script into statements, refusing statements the
 * course does not allow, and renaming a CREATE TABLE whose name is already taken (customer → customer_2).
 * No database access here, so all of it is unit-tested.
 */

export interface Statement {
  text: string;
  /** First keyword(s), upper case, e.g. "CREATE TABLE", "SELECT", "WITH". */
  head: string;
  /** 1-based line of the statement start in the script. */
  line: number;
}

/** quoted: a double-quoted identifier — code, but a semicolon inside it does not end a statement. */
type Seg = { code: boolean; text: string; quoted?: boolean };

/** Splits SQL into code and non-code (strings, quoted identifiers kept as code, comments, dollar quotes). */
function segments(sql: string): Seg[] {
  const out: Seg[] = [];
  let i = 0;
  let buf = '';
  const flush = () => {
    if (buf) out.push({ code: true, text: buf });
    buf = '';
  };
  while (i < sql.length) {
    const c = sql[i];
    const n = sql[i + 1];
    if (c === '-' && n === '-') {
      const e = sql.indexOf('\n', i);
      const end = e < 0 ? sql.length : e;
      flush();
      out.push({ code: false, text: sql.slice(i, end) });
      i = end;
    } else if (c === '/' && n === '*') {
      let depth = 1;
      let j = i + 2;
      while (j < sql.length && depth) {
        if (sql[j] === '/' && sql[j + 1] === '*') (depth++, (j += 2));
        else if (sql[j] === '*' && sql[j + 1] === '/') (depth--, (j += 2));
        else j++;
      }
      flush();
      out.push({ code: false, text: sql.slice(i, j) });
      i = j;
    } else if (c === "'" || ((c === 'E' || c === 'e') && n === "'" && !/[\w$]/.test(sql[i - 1] ?? ''))) {
      const start = i;
      let j = c === "'" ? i + 1 : i + 2;
      const escapes = c !== "'";
      while (j < sql.length) {
        if (escapes && sql[j] === '\\') j += 2;
        else if (sql[j] === "'" && sql[j + 1] === "'") j += 2;
        else if (sql[j] === "'") break;
        else j++;
      }
      flush();
      out.push({ code: false, text: sql.slice(start, j + 1) });
      i = j + 1;
    } else if (c === '$' && !/[\w$]/.test(sql[i - 1] ?? '')) {
      const m = /^\$([A-Za-z_][\w]*)?\$/.exec(sql.slice(i));
      if (!m) {
        buf += c;
        i++;
        continue;
      }
      const tag = m[0];
      const end = sql.indexOf(tag, i + tag.length);
      const stop = end < 0 ? sql.length : end + tag.length;
      flush();
      out.push({ code: false, text: sql.slice(i, stop) });
      i = stop;
    } else if (c === '"') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === '"' && sql[j + 1] === '"') j += 2;
        else if (sql[j] === '"') break;
        else j++;
      }
      flush();
      out.push({ code: true, quoted: true, text: sql.slice(i, j + 1) });
      i = j + 1;
    } else {
      buf += c;
      i++;
    }
  }
  flush();
  return out;
}

const headOf = (text: string): string => {
  const code = segments(text)
    .filter((s) => s.code)
    .map((s) => s.text)
    .join(' ');
  const words = code.trim().split(/\s+/).slice(0, 6).map((w) => w.toUpperCase().replace(/[^A-Z_]/g, ''));
  const w = words.filter(Boolean);
  if (!w.length) return '';
  if (w[0] === 'CREATE' || w[0] === 'DROP' || w[0] === 'ALTER') {
    const skip = new Set(['OR', 'REPLACE', 'TEMP', 'TEMPORARY', 'UNLOGGED', 'GLOBAL', 'LOCAL', 'UNIQUE', 'MATERIALIZED', 'RECURSIVE', 'CONCURRENTLY', 'TRUSTED', 'PROCEDURAL', 'DEFAULT']);
    const obj = w.slice(1).find((x) => !skip.has(x)) ?? '';
    return `${w[0]} ${obj}`;
  }
  if (w[0] === 'SET' || w[0] === 'RESET') return `${w[0]} ${w[1] ?? ''}`.trim();
  return w[0];
};

/** Splits a script into statements on semicolons outside strings, comments and dollar quotes. */
export function splitStatements(sql: string): Statement[] {
  const out: Statement[] = [];
  let cur = '';
  let line = 1;
  let startLine = 1;
  let started = false;
  const push = () => {
    const text = cur.trim();
    if (text && started) out.push({ text, head: headOf(text), line: startLine });
    cur = '';
    started = false;
  };
  for (const s of segments(sql)) {
    if (!s.code || s.quoted) {
      // Comments before a statement belong to it; its line is the first line of code.
      if (s.quoted && !started) (startLine = line), (started = true);
      cur += s.text;
      line += (s.text.match(/\n/g) ?? []).length;
      continue;
    }
    for (const ch of s.text) {
      if (ch === ';') push();
      else {
        if (!started && ch.trim()) (startLine = line), (started = true);
        cur += ch;
      }
      if (ch === '\n') line++;
    }
  }
  push();
  return out;
}

const BLOCKED: Array<[RegExp, string]> = [
  [/^(BEGIN|START|COMMIT|END|ROLLBACK|ABORT|SAVEPOINT|RELEASE|PREPARE|CHECKPOINT)$/, 'Transactions are handled by the course: each run is one transaction that is saved only if it stays within the limits. Remove BEGIN / COMMIT / ROLLBACK.'],
  [/^(SET ROLE|SET SESSION|RESET ROLE|RESET SESSION|RESET ALL|DISCARD)$/, 'Changing the session role is not allowed here.'],
  [/^(GRANT|REVOKE)$/, 'Permissions are managed by the course, so GRANT and REVOKE are not available.'],
  [/^(COPY|LOAD|LISTEN|NOTIFY|UNLISTEN|VACUUM|CLUSTER|REINDEX|SECURITY|IMPORT)$/, 'This statement is not available on the training database.'],
  [/^(CREATE|ALTER|DROP) (ROLE|USER|GROUP|DATABASE|SCHEMA|TABLESPACE|EXTENSION|SUBSCRIPTION|PUBLICATION|SERVER|FOREIGN|EVENT|LANGUAGE|POLICY|OWNED|SYSTEM)$/, 'Only tables, views, indexes, functions, types and sequences can be created in your schema.'],
  [/^(REASSIGN)$/, 'This statement is not available on the training database.'],
];

const READ_ONLY = /^(SELECT|WITH|VALUES|TABLE|EXPLAIN|SHOW)$/;

/** Throws with a learner-friendly message when a statement is not allowed. */
export function assertAllowed(stmts: Statement[], readOnly: boolean): void {
  if (!stmts.length) throw new Error('There is no SQL to run.');
  if (stmts.length > 60) throw new Error(`The script has ${stmts.length} statements; 60 at most per run.`);
  for (const s of stmts) {
    if (readOnly && !READ_ONLY.test(s.head)) throw new Error(`Pages can only read data (SELECT / WITH). "${s.head}" is not allowed here.`);
    for (const [re, msg] of BLOCKED) if (re.test(s.head)) throw new Error(`Line ${s.line}: ${s.head} — ${msg}`);
    // A WITH ... can hide a data-changing statement; the READ ONLY transaction stops it for pages.
  }
}

const IDENT = '(?:"(?:[^"]|"")+"|[A-Za-z_][\\w$]*)';
const CREATE_REL = new RegExp(`^\\s*CREATE\\s+(?:OR\\s+REPLACE\\s+)?(?:(?:GLOBAL|LOCAL)\\s+)?(?:TEMP\\s+|TEMPORARY\\s+|UNLOGGED\\s+)?(?:MATERIALIZED\\s+)?(TABLE|VIEW)\\s+(IF\\s+NOT\\s+EXISTS\\s+)?(${IDENT})(?=[\\s(]|$)`, 'i');
const DROP_REL = new RegExp(`^\\s*DROP\\s+(?:MATERIALIZED\\s+)?(?:TABLE|VIEW)\\s+(?:IF\\s+EXISTS\\s+)?((?:${IDENT}\\s*,\\s*)*${IDENT})`, 'i');

const norm = (id: string): string => (id.startsWith('"') ? id.slice(1, -1).replace(/""/g, '"') : id.toLowerCase());
const firstCode = (text: string): string =>
  segments(text)
    .map((s) => (s.code ? s.text : ' '.repeat(s.text.length)))
    .join('');

/** Replaces a bare (or double-quoted) identifier in code parts only, not after a dot. */
export function replaceIdent(sql: string, from: string, to: string): string {
  const re = new RegExp(`(^|[^\\w$."])(${from.replace(/[$]/g, '\\$')}|"${from.replace(/[$]/g, '\\$')}")(?![\\w$"])`, 'gi');
  return segments(sql)
    .map((s) => (s.code ? s.text.replace(re, (_m, pre: string) => `${pre}${to}`) : s.text))
    .join('');
}

export interface Rename {
  from: string;
  to: string;
}

/**
 * Handles CREATE TABLE / CREATE VIEW of a name that already exists in the learner's schema.
 *  - "suffix": the new table is created as name_2 (or the next free number) and later statements
 *    in the same run use the new name.
 *  - "replace": a DROP ... CASCADE is run first.
 * Names dropped earlier in the script, IF NOT EXISTS, OR REPLACE and schema-qualified names are left alone.
 */
export function resolveCollisions(stmts: Statement[], existing: Set<string>, mode: 'suffix' | 'replace'): { stmts: Statement[]; renamed: Rename[]; replaced: string[] } {
  stmts = stmts.map((s) => ({ ...s }));
  const taken = new Set([...existing].map((x) => x.toLowerCase()));
  const dropped = new Set<string>();
  const renamed: Rename[] = [];
  const replaced: string[] = [];
  let out: Statement[] = [];
  for (let i = 0; i < stmts.length; i++) {
    let s = stmts[i];
    const code = firstCode(s.text);
    const drop = DROP_REL.exec(code);
    if (drop) for (const id of drop[1].split(',')) dropped.add(norm(id.trim()));
    const m = CREATE_REL.exec(code);
    if (m && !/OR\s+REPLACE/i.test(m[0]) && !m[2]) {
      const name = norm(m[3]);
      if (taken.has(name) && !dropped.has(name)) {
        if (mode === 'replace') {
          const kind = m[1].toUpperCase();
          out.push({ text: `DROP ${kind} IF EXISTS "${name.replace(/"/g, '""')}" CASCADE`, head: `DROP ${kind}`, line: s.line });
          replaced.push(name);
        } else {
          let n = 2;
          while (taken.has(`${name}_${n}`)) n++;
          const to = `${name}_${n}`;
          renamed.push({ from: name, to });
          s = { ...s, text: replaceIdent(s.text, name, to) };
          for (let j = i + 1; j < stmts.length; j++) stmts[j] = { ...stmts[j], text: replaceIdent(stmts[j].text, name, to) };
          taken.add(to);
        }
      } else taken.add(name);
    }
    out.push(s);
  }
  out = out.map((s) => ({ ...s, head: headOf(s.text) }));
  return { stmts: out, renamed, replaced };
}

/** Quotes an identifier for interpolation into SQL the course itself writes. */
export const qi = (id: string): string => `"${id.replace(/"/g, '""')}"`;
