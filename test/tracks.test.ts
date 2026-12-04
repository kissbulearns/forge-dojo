import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { EXERCISES } from '../src/course/exercises';
import { trackOf } from '../src/course/types';
import type { Profile } from '../src/server/auth';
import { DEFAULT_SETTINGS } from '../src/server/budget';
import { evaluate, extractBlock } from '../src/server/checks';
import { loadConfig } from '../src/server/config';
import { answer } from '../src/server/demo';
import { PracticeOrg } from '../src/server/practice';
import { DEFAULT_DB_LIMITS, TrainingDb } from '../src/server/postgres';
import { Progress } from '../src/server/progress';
import { DojoServer } from '../src/server/server';
import { assertAllowed, resolveCollisions, splitStatements } from '../src/server/sqltext';
import { Store } from '../src/server/store';
import { trackInfo, visibleExercises } from '../src/server/tracks';

const tmp = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'dojo-test-'));
const learner = (id: string, tracks?: string[]): Profile => ({ id, login: id, displayName: id, role: 'learner', createdAt: '', tracks });

test('SQL scripts split on semicolons outside strings, comments and dollar quotes', () => {
  const s = splitStatements(`-- intro; not a statement
CREATE TABLE a (x text DEFAULT 'a;b');
INSERT INTO a VALUES ('it''s; fine'), (E'back\\'slash;');
/* block; comment */
CREATE FUNCTION f() RETURNS int LANGUAGE plpgsql AS $body$ BEGIN RETURN 1; END $body$;
SELECT ";weird" FROM a`);
  assert.deepEqual(
    s.map((x) => x.head),
    ['CREATE TABLE', 'INSERT', 'CREATE FUNCTION', 'SELECT'],
  );
  assert.equal(s[0].line, 2);
  assert.equal(s[2].line, 5);
  assert.match(s[2].text, /RETURN 1; END/);
});

test('statements the course does not allow are refused with a reason', () => {
  for (const bad of ['COMMIT', 'BEGIN; SELECT 1', 'SET ROLE postgres', 'RESET ROLE', 'GRANT SELECT ON a TO b', 'COPY a FROM \'/etc/passwd\'', 'CREATE EXTENSION dblink', 'DROP SCHEMA x', 'CREATE ROLE x', 'ALTER SYSTEM SET x = 1'])
    assert.throws(() => assertAllowed(splitStatements(bad), false), Error, bad);
  assert.doesNotThrow(() => assertAllowed(splitStatements('CREATE OR REPLACE VIEW v AS SELECT 1; SET enable_seqscan = off; DO $$ BEGIN END $$'), false));
  assert.throws(() => assertAllowed(splitStatements('DELETE FROM a'), true), /only read/);
  assert.doesNotThrow(() => assertAllowed(splitStatements('WITH x AS (SELECT 1) SELECT * FROM x'), true));
});

test('a CREATE TABLE of an existing name becomes name_2, and later statements follow', () => {
  const stmts = splitStatements("CREATE TABLE customer (id int); INSERT INTO customer VALUES (1); SELECT customer.id, 'customer' FROM customer");
  const r = resolveCollisions(stmts, new Set(['customer', 'customer_2']), 'suffix');
  assert.deepEqual(r.renamed, [{ from: 'customer', to: 'customer_3' }]);
  assert.match(r.stmts[0].text, /CREATE TABLE customer_3/);
  assert.match(r.stmts[1].text, /INSERT INTO customer_3/);
  assert.equal(r.stmts[2].text, "SELECT customer_3.id, 'customer' FROM customer_3");
  const rep = resolveCollisions(splitStatements('CREATE TABLE customer (id int)'), new Set(['customer']), 'replace');
  assert.equal(rep.stmts[0].head, 'DROP TABLE');
  // Dropped first, IF NOT EXISTS, OR REPLACE: left alone.
  for (const sql of ['DROP TABLE customer; CREATE TABLE customer (id int)', 'CREATE TABLE IF NOT EXISTS customer (id int)', 'CREATE OR REPLACE VIEW customer AS SELECT 1'])
    assert.deepEqual(resolveCollisions(splitStatements(sql), new Set(['customer']), 'suffix').renamed, [], sql);
});

test('SQL answers: every sql block is collected, in order', () => {
  assert.equal(extractBlock('First:\n```sql\nCREATE TABLE a (x int)\n```\nThen:\n```sql\nSELECT * FROM a;\n```', 'sql'), 'CREATE TABLE a (x int);\n\nSELECT * FROM a;');
});

test('tracks: core for everyone, mandatory tracks, chosen optional ones; unlocking counts only your exercises', () => {
  const settings = { ...DEFAULT_SETTINGS, tracks: { salesforce: 'optional' as const, excel: 'optional' as const, postgres: 'optional' as const } };
  const tracks = trackInfo(settings, { postgres: true }, EXERCISES);
  const pgOnly = visibleExercises(learner('a', ['postgres']), settings, tracks, EXERCISES);
  assert.ok(pgOnly.some((e) => e.id === '2-11') && !pgOnly.some((e) => e.id === '2-01') && !pgOnly.some((e) => e.id === '4-08'));
  assert.ok(pgOnly.every((e) => ['core', 'postgres'].includes(trackOf(e))));
  const sfMandatory = trackInfo({ ...settings, tracks: { ...settings.tracks, salesforce: 'mandatory' } }, { postgres: false }, EXERCISES);
  const v = visibleExercises(learner('b', ['postgres', 'excel']), settings, sfMandatory, EXERCISES);
  assert.ok(v.some((e) => e.id === '2-01'), 'mandatory track is always included');
  assert.ok(!v.some((e) => e.id === '2-11'), 'a track whose database is not set up is off');
  assert.ok(v.some((e) => e.id === '4-08'));

  const dir = tmp();
  const progress = new Progress(new Store(dir));
  // Pass 70% of this learner's level 1 (core only: 10 exercises → 7).
  for (const e of pgOnly.filter((x) => x.level === 1).slice(0, 7)) progress.update('a', e.id, (s) => (s.status = 'passed'));
  assert.deepEqual(progress.unlockedLevels('a', false, pgOnly), [1, 2]);
  const lvl2 = pgOnly.filter((x) => x.level === 2);
  for (const e of lvl2.slice(0, Math.ceil(lvl2.length * 0.7))) progress.update('a', e.id, (s) => (s.status = 'passed'));
  assert.deepEqual(progress.unlockedLevels('a', false, pgOnly), [1, 2, 3]);
});

test('the course has 60 exercises in four tracks', () => {
  assert.equal(EXERCISES.length, 60);
  assert.equal(new Set(EXERCISES.map((e) => e.id)).size, 60);
  const by = (t: string) => EXERCISES.filter((e) => trackOf(e) === t).length;
  assert.deepEqual({ core: by('core'), salesforce: by('salesforce'), excel: by('excel'), postgres: by('postgres') }, { core: 28, salesforce: 15, excel: 7, postgres: 10 });
  for (const e of EXERCISES) {
    assert.ok(e.mission && e.criteria.length && e.hints.length, e.id);
    if (e.kind !== 'text') assert.ok(e.checklist?.length, `${e.id} needs a checklist`);
    for (const c of e.checks ?? []) if (c.re) new RegExp(c.re, 'im');
  }
});

// ───────────── PostgreSQL integration: set DOJO_TEST_PG to a course account URL ─────────────

const PG = process.env.DOJO_TEST_PG;

function pgSetup(limits = {}) {
  const dir = tmp();
  const env = path.join(dir, '.env');
  fs.writeFileSync(env, `PG_TRAINING_URL=${PG}\n`);
  const cfg = loadConfig(undefined, true);
  cfg.dataDir = dir;
  cfg.envFile = env;
  const store = new Store(dir);
  const db = new TrainingDb(cfg, store, new PracticeOrg().data, () => ({ ...DEFAULT_DB_LIMITS, ...limits }));
  return { dir, cfg, store, db };
}

test('postgres: own schema, shared data, limits, isolation and renaming', { skip: !PG && 'set DOJO_TEST_PG to run' }, async () => {
  const { db } = pgSetup({ timeoutSeconds: 2 });
  const a = learner(`t${Date.now().toString(36)}.anna`);
  const b = learner(`t${Date.now().toString(36)}.ben`);
  await db.resetLearner(a);
  await db.resetLearner(b);

  const r1 = await db.run(a, "CREATE TABLE customer (id serial PRIMARY KEY, name text NOT NULL); INSERT INTO customer (name) SELECT 'c' || g FROM generate_series(1, 6) g; SELECT count(*) FROM customer");
  assert.ok(r1.committed, r1.output);
  assert.match(r1.dbText, /^table customer \(id integer, name text\) 6 rows$/m);

  const r2 = await db.run(a, 'CREATE TABLE customer (id int); INSERT INTO customer VALUES (1); SELECT * FROM customer');
  assert.deepEqual(r2.renamed, [{ from: 'customer', to: 'customer_2' }]);
  assert.match(r2.dbText, /^table customer_2 \(id integer\) 1 rows$/m);
  const r3 = await db.run(a, 'CREATE TABLE customer (id int)', { onExists: 'replace' });
  assert.ok(r3.committed && /^table customer \(id integer\) 0 rows$/m.test(r3.dbText), r3.output);

  const shared = await db.run(b, 'SELECT count(*) AS n FROM dojo_shared.accounts');
  assert.equal(shared.statements[0].rows![0][0], 40);

  const name = db.nameFor(a.id);
  const peek = await db.run(b, `SELECT * FROM ${name}.customer`);
  assert.match(peek.error!.message, /permission denied/);
  const sneak = await db.run(b, `DO $$ BEGIN EXECUTE 'SET ROLE ${name}'; END $$`);
  assert.match(sneak.error!.message, /permission denied/);
  const pub = await db.run(b, 'CREATE TABLE public.escape (x int)');
  assert.ok(!pub.committed && (pub.error || pub.limitErrors.length), pub.output);
  const shWrite = await db.run(b, "UPDATE dojo_shared.accounts SET name = 'x'");
  assert.match(shWrite.error!.message, /permission denied/);

  const rows = await db.run(a, 'CREATE TABLE big AS SELECT g FROM generate_series(1, 2500) g');
  assert.ok(!rows.committed && /2,500 rows; the limit is 2,000/.test(rows.limitErrors[0]), rows.output);
  assert.ok(!/table big/.test(rows.dbText), 'rolled back');
  const cols = await db.run(a, `CREATE TABLE wide (${Array.from({ length: 30 }, (_, i) => `c${i} int`).join(', ')})`);
  assert.match(cols.limitErrors[0], /30 columns; the limit is 25/);

  const slow = await db.run(a, 'SELECT pg_sleep(5)');
  assert.match(slow.error!.message, /Stopped after 2 s/);
  const sneakyTimeout = await db.run(a, 'SET statement_timeout = 0; SELECT pg_sleep(6)');
  assert.ok(sneakyTimeout.error, 'the course cancels the query even when the learner lifts the timeout');

  await assert.rejects(db.run(a, 'SELECT 1; COMMIT'), /Transactions are handled by the course/);
  const page = await db.query(a, 'SELECT name, count(*) AS n FROM dojo_shared.accounts GROUP BY name ORDER BY name LIMIT 3');
  assert.equal(page.rows.length, 3);
  assert.ok('name' in page.rows[0] && 'n' in page.rows[0]);
  await assert.rejects(db.query(a, 'WITH d AS (DELETE FROM customer RETURNING *) SELECT * FROM d'), /read-only/);

  await db.resetLearner(a);
  assert.deepEqual((await db.objects(a)).objects, []);
});

test('postgres: every scripted demo answer runs and passes its exercise checks', { skip: !PG && 'set DOJO_TEST_PG to run' }, async () => {
  const { db } = pgSetup();
  const p = learner(`t${Date.now().toString(36)}.demo`);
  await db.resetLearner(p);
  for (const ex of EXERCISES.filter((e) => e.track === 'postgres' && e.kind === 'sql')) {
    const sql = extractBlock(answer(ex, ''), 'sql')!;
    const r = await db.run(p, sql);
    assert.ok(r.committed, `${ex.id}: ${r.output}`);
    const checks = evaluate(ex, { code: sql, output: r.output, db: r.dbText, prompt: '' });
    assert.ok(checks.every((c) => c.ok), `${ex.id}: ${JSON.stringify(checks)}\n${r.output}\n${r.dbText}`);
  }
  await db.resetLearner(p);
});

test('postgres end to end in demo mode: tracks, a SQL run, the page bridge, the agent', { skip: !PG && 'set DOJO_TEST_PG to run' }, async () => {
  const { dir, cfg, store } = pgSetup();
  cfg.port = 0;
  const webDir = tmp();
  fs.writeFileSync(path.join(webDir, 'index.html'), '<!doctype html>');
  const srv = new DojoServer(cfg, store, { webDir });
  const http = srv.listen();
  await new Promise<void>((r) => http.on('listening', r));
  const base = `http://127.0.0.1:${(http.address() as net.AddressInfo).port}`;
  const call = async (method: string, p: string, body?: unknown) => {
    const res = await fetch(base + p, { method, headers: { cookie, 'Content-Type': 'application/json', 'X-Dojo-CSRF': csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, text, json: () => JSON.parse(text), events: () => text.trim().split('\n').map((l) => JSON.parse(l)) };
  };
  let cookie = '';
  let csrf = '';
  try {
    await fetch(`${base}/api/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: srv.auth.setupToken, name: 'anna', displayName: 'Anna Admin', email: 'anna@example.com', password: 'long-enough-pw' }) });
    const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'anna', password: 'long-enough-pw' }) });
    cookie = login.headers.get('set-cookie')!.split(';')[0];
    csrf = (await (await fetch(`${base}/api/session`, { headers: { cookie } })).json()).csrf;
    await srv.db.resetLearner(srv.auth.get('local.anna')!);

    let course = (await call('GET', '/api/course')).json();
    assert.equal(course.chooseTracks, true);
    await call('POST', '/api/me/tracks', { tracks: ['postgres'] });
    course = (await call('GET', '/api/course')).json();
    assert.equal(course.chooseTracks, false);
    assert.ok(course.exercises.some((e: any) => e.id === '2-11') && !course.exercises.some((e: any) => e.id === '4-08'));

    const run = (await call('POST', '/api/ex/2-11/run', { prompt: 'Create the feedback table.' })).events();
    const res = run.find((e: any) => e.t === 'result');
    assert.ok(res, JSON.stringify(run));
    assert.ok(res.state.last.sql.committed, res.state.last.output);
    const sub = (await call('POST', '/api/ex/2-11/complete', { checklist: [true, true] })).json();
    assert.equal(sub.passed, true, JSON.stringify(sub));
    const again = (await call('POST', '/api/ex/2-11/run', { prompt: 'Create the feedback table.' })).events().find((e: any) => e.t === 'result');
    assert.deepEqual(again.state.last.sql.renamed, [{ from: 'customer_feedback', to: 'customer_feedback_2' }]);

    const q = (await call('POST', '/api/ex/4-16/bridge', { op: 'sql', sql: 'SELECT priority, count(*)::int AS n FROM dojo_shared.cases GROUP BY 1' })).json();
    assert.ok(q.rows.length >= 3 && typeof q.rows[0].n === 'number');
    assert.equal((await call('POST', '/api/ex/4-16/bridge', { op: 'sql', sql: 'DROP TABLE customer_feedback' })).status, 400);
    assert.equal((await call('POST', '/api/ex/4-01/bridge', { op: 'sql', sql: 'SELECT 1' })).status, 400);

    const ag = (await call('POST', '/api/ex/5-09/run', { prompt: 'Investigate.' })).events().find((e: any) => e.t === 'result');
    assert.ok(ag.state.last.checks.every((c: any) => c.ok), JSON.stringify(ag.state.last.checks));

    const ov = (await call('GET', '/api/admin/overview')).json();
    assert.equal(ov.postgres.ok, true);
    assert.ok(ov.postgres.learners >= 1);
  } finally {
    http.close();
    void dir;
  }
});
