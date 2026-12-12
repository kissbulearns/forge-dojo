import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { EXERCISES } from '../src/course/exercises';
import { normaliseCoach, wsPath } from '../src/server/ai';
import { Auth } from '../src/server/auth';
import { Budget, BudgetError } from '../src/server/budget';
import { copiedShare, COPIED_SHARE, evaluate, extractBlock } from '../src/server/checks';
import { loadConfig } from '../src/server/config';
import { sendSmtp, toCsv } from '../src/server/mail';
import { PracticeOrg, SoqlError } from '../src/server/practice';
import { checkSoql } from '../src/server/salesforce';
import { DojoServer } from '../src/server/server';
import { Store } from '../src/server/store';
import { previewXlsx, writeXlsx } from '../src/server/xlsx';

const tmp = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'dojo-test-'));

test('exercises per level', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map((l) => EXERCISES.filter((e) => e.level === l).length), [10, 13, 10, 18, 9]);
});

test('a prompt copied from the mission is caught; a prompt in your own words is not', () => {
  for (const e of EXERCISES) {
    const plain = e.mission.replace(/[*`]/g, '');
    assert.ok(copiedShare(plain, e.mission) >= COPIED_SHARE, `${e.id}: pasted mission`);
    assert.ok(copiedShare(`Please do this for me. ${plain} Thanks!`, e.mission) >= COPIED_SHARE, `${e.id}: pasted mission with a line around it`);
  }
  const m1 = EXERCISES.find((e) => e.id === '1-01')!.mission;
  assert.ok(copiedShare('Our new support analyst starts Monday. She is great with Excel pivots and VLOOKUP but has never opened Salesforce. Explain what happens when a lead is converted, in under 150 words, with one everyday analogy she will remember. Say if anything is unclear.', m1) < COPIED_SHARE);
  assert.ok(copiedShare('Explain lead conversion for a new support analyst who knows Excel. Under 150 words, one analogy.', m1) < COPIED_SHARE);
  const m2 = EXERCISES.find((e) => e.id === '1-02')!.mission;
  assert.ok(copiedShare('Write a status e-mail for sales managers about this morning\'s sync problem, using my notes above. Give it a subject line and three sections: What happened, Impact, Next update. Keep the body under 120 words, plain business language, leave out error codes and server names. Check the word count before you answer.', m2) < COPIED_SHARE);
  assert.equal(copiedShare('Build the overdue page.', m1), 0);
});

test('a coach reply that calls the prompt restated is capped and not ready', () => {
  const full = { goal: { score: 20 }, context: { score: 20 }, output: { score: 20 }, constraints: { score: 15 }, check: { score: 5 } };
  const own = normaliseCoach(JSON.stringify({ restated: false, parts: full, verdict: 'Good.' }));
  assert.equal(own.score, 80);
  assert.equal(own.ready, true);
  const copied = normaliseCoach(JSON.stringify({ restated: true, parts: full, verdict: 'This repeats the mission.' }));
  assert.equal(copied.restated, true);
  assert.equal(copied.score, 45);
  assert.equal(copied.ready, false);
  assert.ok(copied.parts!.every((p) => p.score <= 10));
});

test('practice org answers SOQL like Salesforce', () => {
  const org = new PracticeOrg();
  const top = org.query('SELECT Name, AnnualRevenue, Owner.Name FROM Account ORDER BY AnnualRevenue DESC LIMIT 5');
  assert.equal(top.records.length, 5);
  assert.ok((top.records[0].AnnualRevenue as number) >= (top.records[1].AnnualRevenue as number));
  assert.equal(typeof (top.records[0].Owner as any).Name, 'string');

  const g = org.query("SELECT StageName, COUNT(Id) n, SUM(Amount) FROM Opportunity WHERE IsClosed = false GROUP BY StageName ORDER BY SUM(Amount) DESC");
  assert.ok(g.records.length >= 3 && g.records.length <= 5);
  assert.ok('n' in g.records[0] && 'expr0' in g.records[0]);

  const count = org.query('SELECT COUNT() FROM Case WHERE IsClosed = false');
  assert.ok(count.totalSize > 0 && count.records.length === 0);

  const overdue = org.query('SELECT Id, CloseDate FROM Opportunity WHERE IsClosed = false AND CloseDate < TODAY');
  const today = new Date().toISOString().slice(0, 10);
  assert.ok(overdue.records.length > 0 && overdue.records.every((r) => String(r.CloseDate) < today));

  const like = org.query("SELECT Subject FROM Case WHERE Subject LIKE '%log in%' AND Priority IN ('High','Critical')");
  assert.ok(like.records.every((r) => /log in/i.test(String(r.Subject))));

  const recent = org.query('SELECT Id FROM Case WHERE CreatedDate = LAST_N_DAYS:30');
  assert.ok(recent.records.length > 0);

  assert.throws(() => org.query('SELECT Foo FROM Account'), SoqlError);
  assert.throws(() => org.query('SELECT Name FROM Widget__c'), SoqlError);
  assert.throws(() => org.query('SELECT Name, (SELECT Id FROM Contacts) FROM Account'), /subqueries/);
  assert.throws(() => checkSoql('DELETE FROM Account', 200), /Only SELECT/);
});

test('xlsx round trip and preview', () => {
  const buf = writeXlsx([{ name: 'Data', rows: [['A', 'B & C'], [1, 'x<y'], [2, null]] }]);
  const p = previewXlsx(buf);
  assert.equal(p[0].name, 'Data');
  assert.deepEqual(p[0].header, ['A', 'B & C']);
  assert.deepEqual(p[0].sample[0], ['1', 'x<y']);
  assert.equal(p[0].rows, 2);
});

test('checks and code extraction', () => {
  const ex = EXERCISES.find((e) => e.id === '2-05')!;
  const ok = evaluate(ex, { answer: '```json\n{"users_requested": 45}\n```' });
  assert.ok(ok.every((c) => c.ok));
  assert.equal(extractBlock('Here:\n```html\n<!doctype html><p>hi</p>\n```\nDone', 'html'), '<!doctype html><p>hi</p>');
  assert.equal(extractBlock('```python\nprint(1)\n```', 'python'), 'print(1)');
  const no = EXERCISES.find((e) => e.id === '1-02')!;
  assert.equal(evaluate(no, { answer: 'error ORA-12170 at 16:00' }).find((c) => c.label.startsWith('No error'))!.ok, false);
});

test('agent workspace paths cannot escape', () => {
  const ws = tmp();
  assert.ok(wsPath(ws, 'index.html').startsWith(ws));
  assert.ok(wsPath(ws, 'sub/a.md').startsWith(ws));
  for (const bad of ['../x', '/etc/passwd', 'C:\\x', 'a/../../b', '']) assert.throws(() => wsPath(ws, bad));
});

test('budget gate refuses before spending', () => {
  const dir = tmp();
  const cfg = loadConfig(undefined, true);
  cfg.dataDir = dir;
  cfg.pricing = { inputPerMillion: 2, cachedInputPerMillion: 0.5, outputPerMillion: 8 };
  cfg.budget = { ...cfg.budget, dailyUsd: 0.01, checksPerExercisePerDay: 2, requestsPerMinute: 100 };
  const store = new Store(dir);
  const b = new Budget(store, cfg);
  const p = { id: 'local.a', login: 'a', displayName: 'A', role: 'learner' as const, createdAt: '' };
  const a1 = b.admit(p, '1-01', 'coach');
  assert.throws(() => b.admit(p, '1-01', 'coach'), /already have an AI request/);
  b.record({ user: p.id, ex: '1-01', purpose: 'coach', run: a1.run, input: 100, cached: 0, output: 10, light: true });
  a1.release();
  const a2 = b.admit(p, '1-01', 'coach');
  b.record({ user: p.id, ex: '1-01', purpose: 'coach', run: a2.run, input: 100, cached: 0, output: 10, light: true });
  a2.release();
  assert.throws(() => b.admit(p, '1-01', 'coach'), /coach checks/);
  b.record({ user: p.id, ex: '1-02', purpose: 'run', run: 'x', input: 5000, cached: 0, output: 1000, light: false });
  assert.throws(() => b.admit(p, '1-03', 'run'), BudgetError);
  b.saveSettings({ ...b.settings(), paused: true });
  assert.throws(() => b.checkSpend(p), /paused/);
});

test('windows sign-in checks the domain and never stores the password', async () => {
  const dir = tmp();
  const cfg = loadConfig(undefined, false);
  cfg.auth = { mode: 'windows', domain: 'corp.example', admins: ['CORP\\boss'] };
  const seen: string[] = [];
  const auth = new Auth(new Store(dir), cfg, async (d, u, pw) => {
    seen.push(`${d}|${u}`);
    return pw === 'right-password' ? { ok: true, displayName: 'Jane Doe', email: 'jane@corp.example', enabled: true } : { ok: false };
  });
  assert.match((await auth.login('OTHER\\jane', 'right-password', '1.1.1.1')).error!, /Only corp.example/);
  assert.match((await auth.login('CORP\\jane', 'nope', '1.1.1.1')).error!, /not right/);
  const ok = await auth.login('corp\\jane', 'right-password', '1.1.1.2');
  assert.ok(ok.session);
  assert.equal(ok.profile!.email, 'jane@corp.example');
  assert.equal(ok.profile!.role, 'learner');
  const boss = await auth.login('CORP\\boss', 'right-password', '1.1.1.3');
  assert.equal(boss.profile!.role, 'admin');
  assert.ok(!fs.readFileSync(path.join(dir, 'users.json'), 'utf8').includes('right-password'));
  assert.deepEqual(seen.slice(0, 1), ['corp.example|jane']);
});

test('SMTP client sends a CSV attachment to a relay without credentials', async () => {
  const lines: string[] = [];
  const server = net.createServer((s) => {
    s.write('220 test\r\n');
    let data = false;
    let buf = '';
    s.on('data', (b) => {
      buf += b.toString();
      let i: number;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        lines.push(line);
        if (data) {
          if (line === '.') {
            data = false;
            s.write('250 queued\r\n');
          }
          continue;
        }
        if (line.startsWith('EHLO')) s.write('250-test\r\n250 OK\r\n');
        else if (line.startsWith('MAIL') || line.startsWith('RCPT')) s.write('250 OK\r\n');
        else if (line === 'DATA') {
          data = true;
          s.write('354 go\r\n');
        } else if (line === 'QUIT') s.end('221 bye\r\n');
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as net.AddressInfo).port;
  await sendSmtp('127.0.0.1', port, { from: 'dojo@corp.example', to: 'jane@corp.example', subject: 'Overdue deals', text: 'hi', attachment: { name: 'deals.csv', content: toCsv([{ a: 1, b: '=cmd' }]) } });
  server.close();
  assert.ok(lines.includes('RCPT TO:<jane@corp.example>'));
  assert.ok(lines.some((l) => l.includes('filename="deals.csv"')));
  assert.ok(!lines.some((l) => /AUTH/i.test(l)));
  assert.equal(toCsv([{ a: '=1+1' }]).split('\r\n')[1], "'=1+1");
});

async function call(base: string, cookie: string, csrf: string, method: string, p: string, body?: unknown) {
  const res = await fetch(base + p, { method, headers: { cookie, 'Content-Type': 'application/json', 'X-Dojo-CSRF': csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, text: await res.text(), res };
}

test('end to end in demo mode: setup, coach, run, bridge, submit, caps', async () => {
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
  try {
    let r = await fetch(`${base}/api/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: srv.auth.setupToken, name: 'anna', displayName: 'Anna Admin', email: 'anna@example.com', password: 'long-enough-pw' }) });
    assert.equal(r.status, 200);
    r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'anna', password: 'long-enough-pw' }) });
    assert.equal(r.status, 200);
    const cookie = r.headers.get('set-cookie')!.split(';')[0];
    const sess = await (await fetch(`${base}/api/session`, { headers: { cookie } })).json();
    const csrf = sess.csrf;
    assert.equal(sess.user.role, 'admin');

    assert.equal((await call(base, cookie, 'wrong', 'POST', '/api/ex/1-01/coach', { prompt: 'x' })).status, 403);

    const coach = JSON.parse((await call(base, cookie, csrf, 'POST', '/api/ex/1-01/coach', { prompt: 'Explain lead conversion for a new support analyst who knows Excel. Under 150 words, one analogy.' })).text);
    assert.ok(coach.coach.score > 0);

    const run = await call(base, cookie, csrf, 'POST', '/api/ex/1-01/run', { prompt: 'You are writing for a new support analyst who knows Excel well but has never used Salesforce. Explain lead conversion in under 150 words, in bullet points, with one everyday analogy. Make sure it mentions which records are created.' });
    const events = run.text.trim().split('\n').map((l) => JSON.parse(l));
    const result = events.find((e) => e.t === 'result');
    assert.ok(result, run.text);
    assert.equal(result.state.status, 'passed');
    assert.equal(result.state.stars, 3);

    // A CRM page: run, then use the bridge as the page would, then submit.
    const crm = await call(base, cookie, csrf, 'POST', '/api/ex/4-05/run', { prompt: 'Build the overdue page.' });
    assert.ok(crm.text.includes('"t":"result"'));
    const page = await fetch(`${base}/play/4-05`, { headers: { cookie } });
    assert.match(page.headers.get('content-security-policy')!, /sandbox allow-scripts/);
    assert.match(await page.text(), /window\.dojo=/);
    let sub = JSON.parse((await call(base, cookie, csrf, 'POST', '/api/ex/4-05/complete', { checklist: [true, true, true, true] })).text);
    assert.equal(sub.passed, false);
    const q = JSON.parse((await call(base, cookie, csrf, 'POST', '/api/ex/4-05/bridge', { op: 'query', soql: 'SELECT Name, Owner.Name FROM Opportunity WHERE IsClosed = false AND CloseDate < TODAY' })).text);
    assert.ok(q.records.length > 0 && !('attributes' in q.records[0]));
    const mail = JSON.parse((await call(base, cookie, csrf, 'POST', '/api/ex/4-05/bridge', { op: 'email', subject: 'Overdue', fileName: 'overdue', rows: q.records.map((x: any) => ({ Name: x.Name })) })).text);
    assert.equal(mail.to, 'anna@example.com');
    assert.equal(fs.readdirSync(path.join(dir, 'outbox')).length, 1);
    sub = JSON.parse((await call(base, cookie, csrf, 'POST', '/api/ex/4-05/complete', { checklist: [true, true, true, true] })).text);
    assert.equal(sub.passed, true);

    // Agent: scripted run writes real files into the workspace.
    const ag = await call(base, cookie, csrf, 'POST', '/api/ex/5-01/run', { prompt: 'Plan then build.' });
    const agRes = ag.text.trim().split('\n').map((l) => JSON.parse(l)).find((e) => e.t === 'result');
    assert.ok(agRes.workspace.includes('index.html') && agRes.workspace.includes('PLAN.md'));
    assert.ok(agRes.state.last.checks.every((c: any) => c.ok));

    // Caps: pausing AI refuses with 429 before anything runs.
    await call(base, cookie, csrf, 'POST', '/api/admin/settings', { paused: true });
    const paused = await call(base, cookie, csrf, 'POST', '/api/ex/1-02/coach', { prompt: 'hello there' });
    assert.equal(paused.status, 429);
    const ov = JSON.parse((await call(base, cookie, csrf, 'GET', '/api/admin/overview')).text);
    assert.ok(ov.today.calls >= 4);
  } finally {
    http.close();
  }
});
