import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import { Client, Query, types, type ClientConfig } from 'pg';
import type { Profile } from './auth';
import type { DojoConfig } from './config';
import { SCHEMA, type PracticeData } from './practice';
import { redact } from './redact';
import { sampleSheets } from './samples';
import { secretVars } from './secrets';
import { assertAllowed, qi, Rename, resolveCollisions, splitStatements } from './sqltext';
import type { Store } from './store';

/**
 * The PostgreSQL track on a training instance.
 *
 * Every learner gets their own LOGIN role and a schema of the same name (dojo_corp_jdoe), owned by that
 * role. The role can use its own schema and read the shared practice schema (dojo_shared), nothing else:
 * other learners' schemas grant it no USAGE. The course connects AS the learner, so the database itself
 * enforces the separation; the course's own account is only used to create roles and schemas, cancel
 * runaway queries and seed the shared data. Learner passwords are derived from a key in the data folder
 * and never leave the server.
 *
 * Each run is one transaction. After the learner's statements, the course counts tables, columns, rows and
 * size of everything the learner owns, and commits only when every limit holds.
 */

export interface DbLimits {
  maxTables: number;
  maxColumns: number;
  maxRows: number;
  maxMb: number;
  timeoutSeconds: number;
  resultRows: number;
}

export const DEFAULT_DB_LIMITS: DbLimits = { maxTables: 20, maxColumns: 25, maxRows: 2000, maxMb: 10, timeoutSeconds: 5, resultRows: 500 };

export const SHARED = 'dojo_shared';
const GROUP = 'dojo_learners';
const SHARED_VERSION = '1';
const K = 'PG_TRAINING_';

export interface StatementResult {
  sql: string;
  line: number;
  command: string;
  rowCount: number | null;
  fields?: string[];
  rows?: unknown[][];
  truncated?: boolean;
  ms: number;
}

export interface DbObject {
  kind: 'table' | 'view' | 'function' | 'index' | 'sequence' | 'type';
  name: string;
  columns?: Array<{ name: string; type: string }>;
  rows?: number;
}

export interface RunResult {
  statements: StatementResult[];
  error?: { line: number; sql: string; message: string };
  renamed: Rename[];
  replaced: string[];
  committed: boolean;
  limitErrors: string[];
  objects: DbObject[];
  /** One line per object, for checks and for the model. */
  dbText: string;
  /** Results as text, for checks and for the model. */
  output: string;
}

export function pgConfigured(cfg: DojoConfig): boolean {
  const v = secretVars(cfg);
  return !!(v[`${K}URL`] || (v[`${K}HOST`] && v[`${K}DATABASE`] && v[`${K}USER`]));
}

const SAFE_ROLE = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * Values as learners expect them: dates and times exactly as PostgreSQL prints them (no time-zone
 * shift), and bigint / numeric as numbers when that is exact (counts, sums of amounts).
 */
const TEXT_TYPES = new Set([1082, 1083, 1114, 1184, 1266, 1186]); // date, time, timestamp, timestamptz, timetz, interval
const toNumber = (v: string): number | string => {
  const n = Number(v);
  return Number.isFinite(n) && v.replace(/^-/, '').replace('.', '').replace(/^0+/, '').length <= 15 ? n : v;
};
const LEARNER_TYPES = {
  getTypeParser: (oid: number, format?: string) => {
    if (TEXT_TYPES.has(oid)) return (v: string) => v;
    if (oid === 20 || oid === 1700) return toNumber;
    return types.getTypeParser(oid, format as never);
  },
};

export class TrainingDb {
  private ensured = new Set<string>();
  private sharedReady?: Promise<void>;
  private key?: Buffer;

  constructor(
    private readonly cfg: DojoConfig,
    private readonly store: Store,
    private readonly data: PracticeData,
    private readonly limitsOf: () => DbLimits,
  ) {}

  get configured(): boolean {
    return pgConfigured(this.cfg);
  }

  // ───────────── connections ─────────────

  private base(): ClientConfig {
    const v = secretVars(this.cfg);
    const url = v[`${K}URL`];
    if (!url && !(v[`${K}HOST`] && v[`${K}DATABASE`] && v[`${K}USER`])) throw new Error('The training database is not set up. The administrator adds PG_TRAINING_HOST, _DATABASE, _USER and _PASSWORD to the secrets file.');
    const mode = (v[`${K}SSL`] || '').toLowerCase();
    const ssl = mode === 'require' ? { rejectUnauthorized: true } : mode === 'no-verify' ? { rejectUnauthorized: false } : undefined;
    return {
      ...(url ? { connectionString: url } : { host: v[`${K}HOST`], port: Number(v[`${K}PORT`]) || 5432, database: v[`${K}DATABASE`], user: v[`${K}USER`], password: v[`${K}PASSWORD`] ?? '' }),
      ...(ssl ? { ssl } : {}),
      application_name: 'forge-dojo',
      connectionTimeoutMillis: 10_000,
    };
  }

  private clean(e: unknown): Error {
    const v = secretVars(this.cfg);
    let msg = redact(String((e as Error)?.message ?? e));
    for (const s of [v[`${K}PASSWORD`], v[`${K}URL`]]) if (s) msg = msg.split(s).join('[REDACTED]');
    return new Error(msg.slice(0, 600));
  }

  private async admin<T>(fn: (c: Client) => Promise<T>): Promise<T> {
    const c = new Client({ ...this.base(), statement_timeout: 60_000 });
    try {
      await c.connect();
      return await fn(c);
    } catch (e) {
      throw this.clean(e);
    } finally {
      await c.end().catch(() => undefined);
    }
  }

  private secret(): Buffer {
    if (this.key) return this.key;
    const file = this.store.p('pg-key');
    if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
    this.key = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'hex');
    return this.key;
  }

  private password(role: string): string {
    return crypto.createHmac('sha256', this.secret()).update(role).digest('base64url');
  }

  /** The learner's role and schema name, e.g. dojo_corp_jdoe. Kept stable in pg/names.json. */
  nameFor(profileId: string): string {
    const file = 'pg/names.json';
    const names = this.store.readJson<Record<string, string>>(file, {});
    if (names[profileId]) return names[profileId];
    const base = `dojo_${profileId.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')}`.slice(0, 55) || 'dojo_user';
    const used = new Set(Object.values(names));
    let name = base;
    for (let n = 2; used.has(name) || name === SHARED || name === GROUP; n++) name = `${base}_${n}`;
    names[profileId] = name;
    this.store.writeJson(file, names);
    return name;
  }

  // ───────────── setup ─────────────

  /** Creates the learners group and the shared schema, and (re)loads the practice data when needed. */
  ensureShared(): Promise<void> {
    if (!this.sharedReady)
      this.sharedReady = this.admin(async (c) => {
        await c.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${GROUP}') THEN CREATE ROLE ${GROUP} NOLOGIN; END IF; END $$`);
        await c.query(`CREATE SCHEMA IF NOT EXISTS ${SHARED}`);
        await c.query(`CREATE TABLE IF NOT EXISTS ${SHARED}._meta (key text PRIMARY KEY, value text)`);
        const v = await c.query(`SELECT value FROM ${SHARED}._meta WHERE key = 'version'`);
        const stamp = `${SHARED_VERSION}:${this.data.baseDate}`;
        if (v.rows[0]?.value !== stamp) await this.seed(c, String(v.rows[0]?.value ?? '').split(':')[0] === SHARED_VERSION);
        await c.query(`INSERT INTO ${SHARED}._meta VALUES ('version', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [stamp]);
        await c.query(`GRANT USAGE ON SCHEMA ${SHARED} TO ${GROUP}`);
        await c.query(`GRANT SELECT ON ALL TABLES IN SCHEMA ${SHARED} TO ${GROUP}`);
        await c.query(`REVOKE ALL ON ${SHARED}._meta FROM ${GROUP}`);
        // Learners must not create objects outside their schema (PostgreSQL 15+ already defaults to this).
        await c.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC').catch(() => undefined);
      }).catch((e) => {
        this.sharedReady = undefined;
        throw e;
      });
    return this.sharedReady;
  }

  /** Shared practice tables, from the same data as the practice org and the sample workbooks. */
  private async seed(c: Client, sameStructure: boolean): Promise<void> {
    const snake = (n: string): string =>
      n
        .replace(/__c$/, '')
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
        .toLowerCase();
    const TYPE: Record<string, string> = { id: 'text PRIMARY KEY', string: 'text', email: 'text', phone: 'text', picklist: 'text', currency: 'numeric(14,2)', number: 'integer', percent: 'integer', date: 'date', datetime: 'timestamptz', boolean: 'boolean', reference: 'text' };
    const TABLE: Record<string, string> = { User: 'users', Account: 'accounts', Contact: 'contacts', Opportunity: 'opportunities', Case: 'cases', Lead: 'leads' };
    const tables: Array<{ name: string; cols: Array<[string, string]>; rows: unknown[][] }> = [];
    for (const [obj, fields] of Object.entries(SCHEMA)) {
      const recs = this.data.tables[obj] ?? [];
      tables.push({
        name: TABLE[obj],
        cols: fields.map((f) => [f.type === 'reference' ? snake(f.name).replace(/_id$/, '') + '_id' : snake(f.name), TYPE[f.type]]),
        rows: recs.map((r) => fields.map((f) => (r[f.name] === undefined ? null : r[f.name]))),
      });
    }
    const s = sampleSheets(this.data);
    const fromSheet = (name: string, sheet: unknown[][], types: string[], names: string[]) => tables.push({ name, cols: names.map((n, i) => [n, types[i]]), rows: sheet.slice(1).map((r) => r.map((v) => (v === '' ? null : v))) });
    fromSheet('finance_customers', s.fin, ['text', 'text', 'text', 'numeric(14,2)', 'numeric(14,2)', 'text'], ['customer_no', 'customer_name', 'city', 'annual_revenue_usd', 'credit_limit', 'status']);
    fromSheet('invoices', s.inv, ['text', 'text', 'text', 'date', 'numeric(14,2)'], ['invoice_no', 'opportunity_ref', 'customer', 'invoice_date', 'invoiced_amount']);

    await c.query('BEGIN');
    try {
      if (sameStructure) await c.query(`TRUNCATE ${tables.map((t) => `${SHARED}.${t.name}`).join(', ')}`);
      else {
        for (const t of tables) await c.query(`DROP TABLE IF EXISTS ${SHARED}.${t.name} CASCADE`);
        for (const t of tables) await c.query(`CREATE TABLE ${SHARED}.${t.name} (${t.cols.map(([n, ty]) => `${n} ${ty}`).join(', ')})`);
      }
      for (const t of tables) {
        for (let i = 0; i < t.rows.length; i += 100) {
          const chunk = t.rows.slice(i, i + 100);
          const params: unknown[] = [];
          const values = chunk.map((r) => `(${r.map((v) => (params.push(v), `$${params.length}`)).join(', ')})`).join(', ');
          await c.query(`INSERT INTO ${SHARED}.${t.name} VALUES ${values}`, params);
        }
      }
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    }
  }

  /** Creates the learner's role and schema if needed. */
  async ensureLearner(profile: Profile): Promise<string> {
    const name = this.nameFor(profile.id);
    if (!SAFE_ROLE.test(name)) throw new Error('Unexpected schema name.');
    if (this.ensured.has(name)) return name;
    await this.ensureShared();
    const pw = this.password(name);
    await this.admin(async (c) => {
      const found = await c.query('SELECT rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls AS privileged FROM pg_roles WHERE rolname = $1', [name]);
      // Never hand a learner a login for a role that has more rights than a plain user.
      if (found.rows[0]?.privileged) throw new Error(`A database role named ${name} already exists with extra rights. The course will not use it; rename that role.`);
      if (!found.rowCount) await c.query(`CREATE ROLE ${name} LOGIN PASSWORD '${pw}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 4`);
      else await c.query(`ALTER ROLE ${name} LOGIN PASSWORD '${pw}' CONNECTION LIMIT 4`);
      await c.query(`GRANT ${GROUP} TO ${name}`);
      // The course account needs membership to create the schema for the role and to cancel its queries.
      await c.query(`GRANT ${name} TO CURRENT_USER`).catch(() => undefined);
      await c.query(`CREATE SCHEMA IF NOT EXISTS ${name} AUTHORIZATION ${name}`);
      await c.query(`REVOKE ALL ON SCHEMA ${name} FROM PUBLIC`);
      await c.query(`ALTER ROLE ${name} SET search_path = ${name}, ${SHARED}`);
    });
    this.ensured.add(name);
    return name;
  }

  /** Drops everything the learner owns and gives them an empty schema. */
  async resetLearner(profile: Profile): Promise<void> {
    const name = await this.ensureLearner(profile);
    await this.admin(async (c) => {
      await c.query(`DROP SCHEMA IF EXISTS ${name} CASCADE`);
      await c.query(`DROP OWNED BY ${name}`).catch(() => undefined);
      await c.query(`CREATE SCHEMA ${name} AUTHORIZATION ${name}`);
      await c.query(`REVOKE ALL ON SCHEMA ${name} FROM PUBLIC`);
      await c.query(`GRANT ${GROUP} TO ${name}`);
    });
  }

  async status(): Promise<{ ok: boolean; detail: string; learners?: number }> {
    if (!this.configured) return { ok: false, detail: 'not configured' };
    try {
      return await this.admin(async (c) => {
        const v = await c.query('SELECT current_setting($1) AS v, current_database() AS db, current_user AS u', ['server_version']);
        const n = await c.query("SELECT count(*)::int AS n FROM pg_namespace WHERE nspname LIKE 'dojo\\_%' AND nspname <> $1", [SHARED]);
        return { ok: true, detail: `PostgreSQL ${v.rows[0].v}, database "${v.rows[0].db}" as ${v.rows[0].u}`, learners: n.rows[0].n };
      });
    } catch (e) {
      return { ok: false, detail: (e as Error).message };
    }
  }

  // ───────────── running learner SQL ─────────────

  private async asLearner<T>(profile: Profile, fn: (c: Client, cancel: () => void) => Promise<T>, timeoutMs: number): Promise<T> {
    const name = await this.ensureLearner(profile);
    const c = new Client({ ...this.base(), user: name, password: this.password(name), connectionString: undefined, ...this.hostOnly(), types: LEARNER_TYPES as never });
    let pid = 0;
    let timer: NodeJS.Timeout | undefined;
    const cancel = () => {
      if (pid) void this.admin((a) => a.query('SELECT pg_cancel_backend($1)', [pid])).catch(() => undefined);
    };
    try {
      await c.connect();
      pid = (await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      await c.query(`SET search_path = ${name}, ${SHARED}`);
      await c.query(`SET statement_timeout = ${Math.round(timeoutMs)}`);
      timer = setTimeout(cancel, timeoutMs + 1500);
      return await fn(c, cancel);
    } catch (e) {
      throw this.clean(e);
    } finally {
      if (timer) clearTimeout(timer);
      await c.end().catch(() => undefined);
    }
  }

  /** With a URL in the secrets file, the learner connects to the same host and database as the course. */
  private hostOnly(): ClientConfig {
    const url = secretVars(this.cfg)[`${K}URL`];
    if (!url) return {};
    const u = new URL(url);
    return { host: u.hostname, port: Number(u.port) || 5432, database: decodeURIComponent(u.pathname.replace(/^\//, '')) };
  }

  private run1(c: Client, sql: string, keep: number): Promise<{ command: string; rowCount: number | null; fields: string[]; rows: unknown[][]; truncated: boolean }> {
    return new Promise((resolve, reject) => {
      const rows: unknown[][] = [];
      let seen = 0;
      const q = c.query(new Query({ text: sql, rowMode: 'array' } as never)) as unknown as Query & NodeJS.EventEmitter;
      q.on('row', (r: unknown[]) => {
        seen++;
        if (rows.length < keep) rows.push(r.map(cell));
      });
      q.on('error', reject);
      q.on('end', (res: { command: string; rowCount: number | null; fields?: Array<{ name: string }> }) =>
        resolve({ command: res.command ?? '', rowCount: res.rowCount ?? seen, fields: (res.fields ?? []).map((f) => f.name), rows, truncated: seen > rows.length }),
      );
    });
  }

  /**
   * Runs a learner's script in one transaction as the learner. Read-only runs (pages) use a READ ONLY
   * transaction and are never committed.
   */
  async run(profile: Profile, script: string, opts: { onExists?: 'suffix' | 'replace'; readOnly?: boolean } = {}): Promise<RunResult> {
    const limits = this.limitsOf();
    if (script.length > 60_000) throw new Error('The script is too long (60,000 characters at most).');
    const parsed = splitStatements(script);
    assertAllowed(parsed, !!opts.readOnly);
    const name = await this.ensureLearner(profile);
    return this.asLearner(
      profile,
      async (c) => {
        const result: RunResult = { statements: [], renamed: [], replaced: [], committed: false, limitErrors: [], objects: [], dbText: '', output: '' };
        let stmts = parsed;
        if (!opts.readOnly) {
          const existing = await c.query("SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relkind IN ('r','p','v','m','f')", [name]);
          const r = resolveCollisions(parsed, new Set(existing.rows.map((x) => x.relname as string)), opts.onExists ?? 'suffix');
          stmts = r.stmts;
          result.renamed = r.renamed;
          result.replaced = r.replaced;
        }
        await c.query(opts.readOnly ? 'BEGIN READ ONLY' : 'BEGIN');
        try {
          for (const s of stmts) {
            const t0 = Date.now();
            try {
              const r = await this.run1(c, s.text, limits.resultRows);
              result.statements.push({ sql: s.text.slice(0, 400), line: s.line, command: r.command, rowCount: r.rowCount, ...(r.fields.length ? { fields: r.fields, rows: r.rows, truncated: r.truncated } : {}), ms: Date.now() - t0 });
            } catch (e) {
              const err = e as Error & { code?: string; hint?: string };
              const timeout = err.code === '57014';
              result.error = { line: s.line, sql: s.text.slice(0, 400), message: timeout ? `Stopped after ${limits.timeoutSeconds} s — the time limit for one run. Make the query cheaper or work on fewer rows.` : `${err.message}${err.hint ? ` (hint: ${err.hint})` : ''}` };
              break;
            }
          }
          if (!result.error && !opts.readOnly) result.limitErrors = await this.checkLimits(c, name, limits);
          if (!result.error && !opts.readOnly && !result.limitErrors.length) {
            await c.query('COMMIT');
            result.committed = true;
          } else await c.query('ROLLBACK');
        } catch (e) {
          await c.query('ROLLBACK').catch(() => undefined);
          throw e;
        }
        if (!opts.readOnly) {
          result.objects = await this.describe(c, name);
          result.dbText = dbText(result.objects);
        }
        result.output = outputText(result);
        return result;
      },
      limits.timeoutSeconds * 1000,
    );
  }

  /** Counts what the learner owns, inside the open transaction, against the limits. */
  private async checkLimits(c: Client, name: string, l: DbLimits): Promise<string[]> {
    const errs: string[] = [];
    const rels = await c.query(
      `SELECT n.nspname AS schema, c.relname AS name, c.relkind AS kind,
              (SELECT count(*)::int FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS cols,
              pg_total_relation_size(c.oid)::bigint AS size
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relowner = (SELECT oid FROM pg_roles WHERE rolname = current_user) AND c.relkind IN ('r','p','m','v','i','S')
          AND n.nspname <> 'pg_toast' AND n.nspname NOT LIKE 'pg_toast_temp%'`,
    );
    const tables = rels.rows.filter((r) => r.kind === 'r' || r.kind === 'p' || r.kind === 'm');
    if (tables.length > l.maxTables) errs.push(`You would have ${tables.length} tables; the limit is ${l.maxTables}. Drop some you no longer need.`);
    for (const t of rels.rows) {
      if (t.kind !== 'i' && t.kind !== 'S' && t.cols > l.maxColumns) errs.push(`${t.name} would have ${t.cols} columns; the limit is ${l.maxColumns}.`);
      if (t.schema !== name && !String(t.schema).startsWith('pg_temp')) errs.push(`${t.name} is outside your schema (${t.schema}); create objects in your own schema.`);
    }
    for (const t of tables) {
      const n = (await c.query(`SELECT count(*)::int AS n FROM ${qi(t.schema)}.${qi(t.name)}`)).rows[0].n as number;
      if (n > l.maxRows) errs.push(`${t.name} would have ${n.toLocaleString('en')} rows; the limit is ${l.maxRows.toLocaleString('en')}.`);
    }
    const total = tables.reduce((s, r) => s + Number(r.size), 0); // includes their indexes and TOAST
    if (total > l.maxMb * 1024 * 1024) errs.push(`Your objects would take ${(total / 1024 / 1024).toFixed(1)} MB; the limit is ${l.maxMb} MB.`);
    return errs;
  }

  /** What is in the learner's schema now. */
  private async describe(c: Client, name: string): Promise<DbObject[]> {
    const cols = await c.query(
      `SELECT c.relname AS rel, c.relkind AS kind, a.attname AS col, format_type(a.atttypid, a.atttypmod) AS type
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid
        WHERE n.nspname = $1 AND c.relkind IN ('r','p','v','m') AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY c.relname, a.attnum`,
      [name],
    );
    const objs = new Map<string, DbObject>();
    for (const r of cols.rows) {
      const kind = r.kind === 'v' ? 'view' : 'table';
      const o: DbObject = objs.get(r.rel) ?? { kind, name: r.rel, columns: [] };
      o.columns!.push({ name: r.col, type: r.type });
      objs.set(r.rel, o);
    }
    for (const o of objs.values()) if (o.kind === 'table') o.rows = (await c.query(`SELECT count(*)::int AS n FROM ${qi(name)}.${qi(o.name)}`)).rows[0].n;
    const other = await c.query(
      `SELECT p.proname AS name, 'function' AS kind FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = $1
       UNION ALL SELECT c.relname, CASE c.relkind WHEN 'i' THEN 'index' ELSE 'sequence' END FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relkind IN ('i','S')
       UNION ALL SELECT t.typname, 'type' FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = $1 AND t.typtype IN ('e','c','d') AND NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = t.typrelid AND c.relkind <> 'c')
       ORDER BY 1`,
      [name],
    );
    return [...[...objs.values()].sort((a, b) => a.name.localeCompare(b.name)), ...other.rows.map((r) => ({ kind: r.kind as DbObject['kind'], name: r.name as string }))];
  }

  async objects(profile: Profile): Promise<{ schema: string; objects: DbObject[] }> {
    const name = await this.ensureLearner(profile);
    return this.asLearner(profile, async (c) => ({ schema: name, objects: await this.describe(c, name) }), 10_000);
  }

  /** For a generated page: one read-only query, rows as objects. */
  async query(profile: Profile, sql: string): Promise<{ fields: string[]; rows: Array<Record<string, unknown>>; rowCount: number | null; truncated: boolean }> {
    const r = await this.run(profile, sql, { readOnly: true });
    if (r.error) throw new Error(r.error.message);
    const last = [...r.statements].reverse().find((s) => s.fields) ?? r.statements[r.statements.length - 1];
    const fields = last?.fields ?? [];
    const keys = fields.map((f, i) => (fields.indexOf(f) === i ? f : `${f}_${i + 1}`));
    return { fields: keys, rows: (last?.rows ?? []).map((row) => Object.fromEntries(keys.map((k, i) => [k, row[i]]))), rowCount: last?.rowCount ?? null, truncated: !!last?.truncated };
  }
}

function cell(v: unknown): unknown {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString();
  if (Buffer.isBuffer(v)) return `\\x${v.toString('hex').slice(0, 200)}`;
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'string' && v.length > 2000) return v.slice(0, 2000) + '…';
  return v;
}

export function dbText(objects: DbObject[]): string {
  return objects
    .map((o) => (o.columns ? `${o.kind} ${o.name} (${o.columns.map((c) => `${c.name} ${c.type}`).join(', ')})${o.kind === 'table' ? ` ${o.rows} rows` : ''}` : `${o.kind} ${o.name}`))
    .join('\n');
}

export function outputText(r: RunResult, maxRows = 30): string {
  const out: string[] = [];
  for (const s of r.statements) {
    if (s.fields) {
      out.push(`${s.command} → ${s.rowCount} row${s.rowCount === 1 ? '' : 's'}`);
      out.push(s.fields.join(' | '));
      for (const row of (s.rows ?? []).slice(0, maxRows)) out.push(row.map((v) => (v === null ? 'NULL' : typeof v === 'object' ? JSON.stringify(v) : String(v))).join(' | '));
      if ((s.rows?.length ?? 0) > maxRows || s.truncated) out.push('…');
    } else out.push(`${s.command}${s.rowCount !== null && s.command !== 'CREATE' ? ` ${s.rowCount}` : ''}`);
  }
  if (r.renamed.length) out.push(...r.renamed.map((x) => `NOTE: ${x.from} already existed, so this run created ${x.to}.`));
  if (r.replaced.length) out.push(`NOTE: replaced ${r.replaced.join(', ')}.`);
  if (r.error) out.push(`ERROR at line ${r.error.line}: ${r.error.message}`);
  if (r.limitErrors.length) out.push(...r.limitErrors.map((e) => `LIMIT: ${e}`));
  if (!r.error && !r.limitErrors.length && r.statements.length) out.push(r.committed ? 'Saved.' : 'Not saved (read-only).');
  else if (r.statements.length) out.push('Nothing was saved: the whole run was rolled back.');
  return out.join('\n');
}

/** The shared tables and the learner's own objects, for prompts and for the page. */
export function sharedSchemaText(): string {
  const snake = (n: string): string =>
    n
      .replace(/__c$/, '')
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
      .toLowerCase();
  const TABLE: Record<string, string> = { User: 'users', Account: 'accounts', Contact: 'contacts', Opportunity: 'opportunities', Case: 'cases', Lead: 'leads' };
  const lines = Object.entries(SCHEMA).map(([obj, fields]) => `${SHARED}.${TABLE[obj]}: ${fields.map((f) => (f.type === 'reference' ? `${snake(f.name).replace(/_id$/, '')}_id → ${TABLE[f.to!]}.id` : `${snake(f.name)}${f.type === 'picklist' && f.values ? ` (${f.values.join(' / ')})` : f.type === 'id' ? ' (primary key, text)' : ` ${f.type}`}`)).join(', ')}`);
  lines.push(`${SHARED}.finance_customers: customer_no (matches accounts.account_number), customer_name, city, annual_revenue_usd, credit_limit, status (Active / On hold) — the finance system's view of the customers`);
  lines.push(`${SHARED}.invoices: invoice_no, opportunity_ref (→ opportunities.id), customer, invoice_date, invoiced_amount`);
  return lines.join('\n');
}
