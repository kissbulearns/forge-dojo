import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { EXERCISES } from '../src/course/exercises';
import { RUBRIC } from '../src/course/rubric';
import { normaliseCoach } from '../src/server/ai';
import { loadConfig } from '../src/server/config';
import { cleanExercise, Course } from '../src/server/course';
import { parsePracticeFile, PRACTICE_TEMPLATE } from '../src/server/custom-practice';
import { coach } from '../src/server/demo';
import { PracticeOrg, schemaText } from '../src/server/practice';
import { DojoServer } from '../src/server/server';
import { Store } from '../src/server/store';

const tmp = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'dojo-course-'));

test('every built-in exercise passes the editor validation unchanged', () => {
  for (const e of EXERCISES) assert.deepEqual(cleanExercise(e), e, e.id);
});

test('rubric: the same five parts in every coach result, score is their sum', () => {
  const ex = EXERCISES.find((e) => e.id === '1-02')!;
  const weak = coach(ex, "Hi, I'm new to salesforce sales cloud however I'm an expert in other systems. What do we mean by a lead conversion in salesforce?");
  assert.deepEqual(weak.parts!.map((p) => p.key), RUBRIC.map((r) => r.key));
  assert.equal(weak.score, weak.parts!.reduce((a, p) => a + p.score, 0));
  assert.ok(weak.parts!.find((p) => p.key === 'context')!.score > 0, 'naming yourself as the reader counts');
  assert.equal(weak.parts!.find((p) => p.key === 'output')!.score, 0);
  const strong = coach(
    ex,
    'Explain lead conversion in Salesforce Sales Cloud for a new support analyst who knows Excel well but has never used Salesforce. Background: they will handle tickets about converted leads. Format: one short paragraph plus 3 bullets, under 150 words, plain English, no jargon. Use one everyday analogy, for example a shop. Check that the answer says a lead becomes an Account, a Contact and optionally an Opportunity, and flag anything you are unsure of.',
  );
  assert.ok(strong.score >= 80, JSON.stringify(strong.parts));

  const real = normaliseCoach(JSON.stringify({ parts: { goal: { score: 20, note: 'clear' }, context: { score: 12 }, output: 0, constraints: { score: 30 }, check: { score: 5 } }, verdict: 'ok' }));
  assert.deepEqual(real.parts!.map((p) => p.score), [20, 10, 0, 20, 5]);
  assert.equal(real.score, 55);
  assert.equal(normaliseCoach('{"score": 70, "verdict": "old"}').score, 70, 'a reply without parts still works');
});

test('course pack: edit a built-in, add one, revert, export and import', () => {
  const store = new Store(tmp());
  const course = new Course(store);
  const base = course.get('1-02')!;
  const n = course.list().length;

  course.save({ ...base, title: 'Lead conversion — our CRM', criteria: ['Names the reader', 'Under 100 words'] }, 'admin');
  assert.equal(course.get('1-02')!.title, 'Lead conversion — our CRM');
  assert.deepEqual(Object.keys(course.pack().edits['1-02']).sort(), ['criteria', 'title'], 'only the differences are stored');
  assert.equal(course.origin('1-02').edited, true);

  course.save({ id: 'crm-01', level: 2, kind: 'text', title: 'Explain our visit object', skill: 'Audience', minutes: 8, mission: 'Explain it.', criteria: 'Names the reader\nShort', hints: '' , track: 'salesforce' }, 'admin', true);
  assert.equal(course.list().length, n + 1);
  assert.equal(course.get('crm-01')!.track, 'salesforce');
  assert.deepEqual(course.get('crm-01')!.criteria, ['Names the reader', 'Short']);
  assert.throws(() => course.save({ ...course.get('crm-01')! }, 'admin', true), /already exists/);
  assert.throws(() => course.save({ ...base, checks: [{ label: 'x', on: 'answer', re: '(' }] }, 'admin'), /not a valid regular expression/);
  assert.throws(() => course.save({ ...base, kind: 'sql' }, 'admin'), /postgres track/);

  const pack = structuredClone(course.pack());
  assert.equal(course.remove('1-02', 'admin'), 'reverted');
  assert.equal(course.get('1-02')!.title, base.title);
  assert.equal(course.remove('crm-01', 'admin'), 'deleted');
  assert.equal(course.list().length, n);

  const other = new Course(new Store(tmp()));
  assert.deepEqual(other.import(pack, 'admin'), { edited: 1, added: 1 });
  assert.equal(other.get('1-02')!.title, 'Lead conversion — our CRM');
  assert.ok(other.get('crm-01'));
  assert.throws(() => other.import({ version: 2 }, 'admin'), /course pack/);

  other.setMeta({ domain: 'Support for our CRM built on Salesforce.', tracks: { salesforce: { title: 'Our CRM' } } }, 'admin');
  assert.equal(other.domain(), 'Support for our CRM built on Salesforce.');
  assert.equal(other.trackText('salesforce').title, 'Our CRM');
});

test('own practice data: custom objects, __r lookups and relative dates', () => {
  const { data, summary } = parsePracticeFile(PRACTICE_TEMPLATE, new Date('2026-06-15T09:00:00Z'));
  assert.deepEqual(summary.objects.map((o) => o.name), ['Account', 'Engineer__c', 'Work_Order__c']);
  const org = new PracticeOrg(data);
  const r = org.query("SELECT Account__r.Name, Owner__r.Name, Due_Date__c FROM Work_Order__c WHERE Status__c = 'Done'");
  assert.equal(r.totalSize, 1);
  assert.deepEqual(r.records[0], { attributes: { type: 'Work_Order__c' }, Account__r: { attributes: { type: 'Account' }, Name: 'Bluepeak Logistics' }, Owner__r: { attributes: { type: 'Engineer__c' }, Name: 'Maya Costa' }, Due_Date__c: '2026-06-13' });
  assert.equal(org.query('SELECT Id FROM Work_Order__c WHERE Due_Date__c = LAST_N_DAYS:30').totalSize, 1);
  assert.equal(org.query('SELECT COUNT(Id) n, Account__r.Name FROM Work_Order__c GROUP BY Account__r.Name').records.length, 2);
  assert.throws(() => org.query('SELECT Id FROM Opportunity'), /not supported/);
  assert.match(schemaText(org.schema), /Account__c \(→ Account; use Account__r\.Name\)/);

  const bad = structuredClone(PRACTICE_TEMPLATE) as any;
  bad.objects.Work_Order__c.rows[0].Account__c = 'NOPE';
  assert.throws(() => parsePracticeFile(bad), /not the Id of a Account row/);
  bad.objects.Work_Order__c.rows[0] = { Unknown__c: 1 };
  assert.throws(() => parsePracticeFile(bad), /not in "fields"/);
});

test('admin course API: editor, domain, practice data; learners see the change', async () => {
  const dir = tmp();
  const cfg = loadConfig(undefined, true);
  cfg.dataDir = dir;
  cfg.port = 0;
  const webDir = tmp();
  fs.writeFileSync(path.join(webDir, 'index.html'), '<!doctype html>');
  const srv = new DojoServer(cfg, new Store(dir), { webDir });
  const http = srv.listen();
  await new Promise<void>((r) => http.on('listening', r));
  const base = `http://127.0.0.1:${(http.address() as net.AddressInfo).port}`;
  let cookie = '';
  let csrf = '';
  const call = async (method: string, p: string, body?: unknown) => {
    const res = await fetch(base + p, { method, headers: { cookie, 'Content-Type': 'application/json', 'X-Dojo-CSRF': csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, text, json: () => JSON.parse(text) };
  };
  try {
    await fetch(`${base}/api/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: srv.auth.setupToken, name: 'anna', displayName: 'Anna Admin', email: 'anna@example.com', password: 'long-enough-pw' }) });
    const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'anna', password: 'long-enough-pw' }) });
    cookie = login.headers.get('set-cookie')!.split(';')[0];
    csrf = (await (await fetch(`${base}/api/session`, { headers: { cookie } })).json()).csrf;

    const ov = (await call('GET', '/api/admin/course')).json();
    assert.equal(ov.exercises.length, EXERCISES.length);
    assert.equal(ov.practice.custom, false);

    const ex = (await call('GET', '/api/admin/course/ex/1-02')).json().exercise;
    let r = await call('POST', '/api/admin/course/ex', { exercise: { ...ex, title: '' } });
    assert.equal(r.status, 400);
    assert.match(r.text, /Title is required/);
    r = await call('POST', '/api/admin/course/ex', { exercise: { ...ex, title: 'Changed title' } });
    assert.equal(r.status, 200, r.text);
    assert.equal((await call('GET', '/api/ex/1-02')).json().exercise.title, 'Changed title');

    r = await call('POST', '/api/admin/course/meta', { domain: 'Support for a CRM built on Salesforce, with custom work orders.', tracks: { salesforce: { title: 'Our CRM' } } });
    assert.equal(r.status, 200, r.text);
    const course = (await call('GET', '/api/course')).json();
    assert.equal(course.tracks.find((t: any) => t.id === 'salesforce').title, 'Our CRM');

    r = await call('POST', '/api/admin/course/practice', { version: 1, objects: { Thing__c: { fields: [{ name: 'Bad', type: 'nope' }] } } });
    assert.equal(r.status, 400);
    r = await call('POST', '/api/admin/course/practice', PRACTICE_TEMPLATE);
    assert.equal(r.status, 200, r.text);
    const q = await call('POST', '/api/ex/4-01/bridge', { op: 'query', soql: 'SELECT Name, Site_Type__c FROM Account ORDER BY Name' });
    assert.equal(q.status, 200, q.text);
    assert.equal(q.json().totalSize, 3);
    assert.match((await call('GET', '/api/ex/4-01')).json().crm.schema, /Work_Order__c/);
    await call('POST', '/api/admin/course/practice/remove');
    assert.equal((await call('POST', '/api/ex/4-01/bridge', { op: 'query', soql: 'SELECT Id FROM Work_Order__c' })).status, 400);
  } finally {
    http.close();
  }
});
