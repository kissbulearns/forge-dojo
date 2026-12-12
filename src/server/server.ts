import * as fs from 'node:fs';
import * as http from 'node:http';
import * as https from 'node:https';
import * as path from 'node:path';
import { LEVELS, trackOf, TRACKS, type Exercise } from '../course/types';
import { aiStatus, coach, Crm, Ctx, FileInfo, judge, listWs, runAgent, runOnce, wsPath } from './ai';
import { Auth, Profile, Role, WindowsVerifier } from './auth';
import { Budget, BudgetError, Settings, today } from './budget';
import { copiedShare, COPIED_SHARE, evaluate } from './checks';
import type { DojoConfig } from './config';
import { sendSmtp, toCsv, writeOutbox } from './mail';
import { buildPracticeData, PracticeOrg, schemaText, stripAttributes } from './practice';
import { parsePracticeFile, PracticeFileError, PracticeFileSummary, PRACTICE_TEMPLATE } from './custom-practice';
import { ExState, LastRun, needed, Progress, starsFor } from './progress';
import { runPython } from './python';
import { redact } from './redact';
import { DEFAULT_DB_LIMITS, DbLimits, sharedSchemaText, TrainingDb, dbText } from './postgres';
import { checkSoql, connectionMode, sfQuery } from './salesforce';
import { SAMPLE_FILES, writeSamples } from './samples';
import { appendLine, readLines, Store, writeJsonAtomic } from './store';
import { Course, CourseError, DEFAULT_DOMAIN } from './course';
import { CHOOSABLE, learnerTracks, needsTrackChoice, trackInfo, TrackInfo, visibleExercises } from './tracks';
import { previewCsv, previewXlsx } from './xlsx';

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

interface Ctx2 {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  params: string[];
  profile: Profile;
  csrf: string;
}

type Handler = (c: Ctx2) => unknown | Promise<unknown>;

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.wasm': 'application/wasm', '.zip': 'application/zip', '.whl': 'application/zip', '.json': 'application/json', '.tar': 'application/x-tar' };
/** The Python worker and Pyodide: WebAssembly may compile; it can only fetch from this server. */
const PY_CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; worker-src 'self'";
const DOWNLOAD_MIME: Record<string, string> = { '.sql': 'text/plain; charset=utf-8', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.csv': 'text/csv; charset=utf-8', '.py': 'text/x-python; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.html': 'text/plain; charset=utf-8', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8' };

const SPA_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
/** The CSP sandbox directive gives the page an opaque origin even without an iframe sandbox attribute (and when opened directly). */
const PLAY_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; frame-ancestors 'self'; sandbox allow-scripts allow-modals";

const safeName = (s: string): string => s.replace(/[^A-Za-z0-9._ -]/g, '_').replace(/^\.+/, '').slice(0, 80);

export class DojoServer {
  readonly auth: Auth;
  readonly budget: Budget;
  readonly progress: Progress;
  readonly course: Course;
  /** The built-in Sales Cloud sample: also feeds the Excel workbooks and the PostgreSQL shared schema. */
  private readonly builtinData = buildPracticeData();
  /** What SOQL runs against: the admin's own practice data when uploaded, else the built-in sample. */
  practice!: PracticeOrg;
  private practiceInfo: { summary?: PracticeFileSummary; error?: string } = {};
  private readonly routes: { method: string; re: RegExp; admin: boolean; handler: Handler }[] = [];
  private readonly webDir: string;
  private readonly bridgeHits = new Map<string, number[]>();
  /** Live agent-run evidence, before it is saved with the run. */
  private readonly liveEvidence = new Map<string, string[]>();
  /** Agent run_python calls waiting for the learner's browser to run the script. */
  private readonly pyPending = new Map<string, { resolve: (r: { output: string; files: string[]; exitCode: number | null; timedOut: boolean }) => void; timer: NodeJS.Timeout; ws: string }>();
  readonly db: TrainingDb;
  readonly tls: boolean;

  constructor(
    readonly cfg: DojoConfig,
    readonly store: Store,
    opts: { verifier?: WindowsVerifier; webDir?: string } = {},
  ) {
    this.auth = new Auth(store, cfg, opts.verifier);
    this.budget = new Budget(store, cfg);
    this.progress = new Progress(store);
    this.course = new Course(store);
    this.webDir = opts.webDir ?? path.join(__dirname, 'web');
    this.tls = !!(cfg.tls?.pfx || (cfg.tls?.cert && cfg.tls?.key));
    writeSamples(store.p('samples'), this.builtinData);
    this.db = new TrainingDb(cfg, store, this.builtinData, () => this.dbLimits());
    this.loadPractice();
    this.defineRoutes();
  }

  listen(): http.Server {
    const handler = (req: http.IncomingMessage, res: http.ServerResponse) => void this.handle(req, res);
    let server: http.Server;
    if (this.tls) {
      const t = this.cfg.tls!;
      const options: https.ServerOptions = t.pfx ? { pfx: fs.readFileSync(t.pfx), passphrase: t.passphraseEnv ? process.env[t.passphraseEnv] : undefined } : { cert: fs.readFileSync(t.cert!), key: fs.readFileSync(t.key!) };
      server = https.createServer({ ...options, minVersion: 'TLSv1.2' }, handler);
    } else server = http.createServer(handler);
    server.listen(this.cfg.port, this.cfg.host);
    return server;
  }

  // ───────────── helpers ─────────────

  /** Loads the admin's practice data file (course/practice.json), falling back to the built-in sample. */
  private loadPractice(): void {
    const file = this.store.p('course', 'practice.json');
    this.practiceInfo = {};
    this.practice = new PracticeOrg(this.builtinData);
    if (!fs.existsSync(file)) return;
    try {
      const { data, summary } = parsePracticeFile(JSON.parse(fs.readFileSync(file, 'utf8')));
      this.practice = new PracticeOrg(data);
      this.practiceInfo = { summary };
    } catch (e) {
      this.practiceInfo = { error: `Your practice data file could not be loaded, so the built-in sample is used: ${(e as Error).message}` };
      console.error(this.practiceInfo.error);
    }
  }

  private practiceStatus() {
    return { custom: !!this.practiceInfo.summary, ...this.practiceInfo, used: this.cfg.salesforce.source === 'practice' || this.cfg.demo };
  }

  crm(): Crm {
    const custom = !!this.practiceInfo.summary;
    if (this.cfg.salesforce.source === 'org' && !this.cfg.demo) {
      const org = this.cfg.salesforce.orgs[0];
      return {
        label: `training org "${org}" via ${connectionMode(this.cfg, org)}`,
        maxRows: this.cfg.salesforce.maxRows,
        schema: custom ? `${schemaText(this.practice.schema)}\n(The objects the course administrator described; the training org may have more fields.)` : `${schemaText()}\n(These are the standard objects used in the course; the training org may have more fields.)`,
        query: async (soql) => {
          const r = await sfQuery(this.cfg, { org, soql });
          return { totalSize: r.totalSize, records: r.records };
        },
      };
    }
    return {
      label: custom ? 'your practice org (made-up data in your own objects)' : 'the practice org built into the course',
      maxRows: this.cfg.salesforce.maxRows,
      schema: schemaText(this.practice.schema),
      query: async (soql) => {
        const q = checkSoql(soql, this.cfg.salesforce.maxRows);
        const r = this.practice.query(q, this.cfg.salesforce.maxRows);
        return { totalSize: r.totalSize, records: stripAttributes(r.records) as unknown[] };
      },
    };
  }

  dbLimits(): DbLimits {
    return { ...DEFAULT_DB_LIMITS, ...this.cfg.postgres.limits, ...this.budget.settings().dbLimits };
  }

  tracks(): TrackInfo[] {
    return trackInfo(this.budget.settings(), { postgres: this.db.configured }, this.course.list(), (id) => this.course.trackText(id));
  }

  visible(profile: Profile): Exercise[] {
    return visibleExercises(profile, this.budget.settings(), this.tracks(), this.course.list());
  }

  /** "server", "browser" or "off": where generated Python runs. */
  pythonMode(): 'server' | 'browser' | 'off' {
    return this.cfg.python.enabled ? 'server' : this.cfg.python.browser ? 'browser' : 'off';
  }

  private dir(user: string, ex: string, ...sub: string[]): string {
    return this.store.dir('work', user, ex, ...sub);
  }

  private inputs(user: string, ex: Exercise): FileInfo[] {
    const out: FileInfo[] = [];
    const add = (name: string, abs: string) => {
      let preview: string;
      try {
        const sheets = name.toLowerCase().endsWith('.csv') ? previewCsv(fs.readFileSync(abs, 'utf8')) : previewXlsx(fs.readFileSync(abs));
        preview = sheets
          .map((s) => `  sheet "${s.name}" (${s.rows} data rows)\n    columns: ${s.header.join(' | ')}\n${s.sample.map((r) => `    e.g. ${r.join(' | ')}`).join('\n')}`)
          .join('\n');
      } catch (e) {
        preview = `  (could not preview: ${(e as Error).message})`;
      }
      out.push({ name, abs, preview });
    };
    for (const f of ex.files ?? []) {
      const abs = this.store.p('samples', f);
      if (fs.existsSync(abs)) add(f, abs);
    }
    const up = this.store.p('work', user, ex.id, 'in');
    if (fs.existsSync(up)) for (const f of fs.readdirSync(up).sort()) add(f, path.join(up, f));
    return out;
  }

  /** Input files as the browser fetches them: sample or uploaded. */
  private inputRefs(user: string, ex: Exercise): Array<{ name: string; kind: 'sample' | 'in' }> {
    return this.inputs(user, ex).map((f) => ({ name: f.name, kind: (ex.files ?? []).includes(f.name) && f.abs.startsWith(this.store.p('samples')) ? 'sample' : 'in' }));
  }

  /** Files a browser run produced: at most 10, 10 MB each, safe names, no overwriting the inputs. */
  private saveFiles(dir: string, files: unknown): string[] {
    const out: string[] = [];
    if (!Array.isArray(files)) return out;
    fs.mkdirSync(dir, { recursive: true });
    for (const f of files.slice(0, 10)) {
      if (!f || typeof f.name !== 'string' || typeof f.b64 !== 'string') continue;
      const name = safeName(path.basename(f.name.replace(/\\/g, '/')));
      if (!name || name === 'main.py' || /\.(exe|bat|cmd|ps1|dll|sh)$/i.test(name)) continue;
      const buf = Buffer.from(f.b64, 'base64');
      if (buf.length > 10_000_000) continue;
      fs.writeFileSync(path.join(dir, name), buf);
      out.push(name);
    }
    return out;
  }

  private async dbTextOf(profile: Profile): Promise<string> {
    try {
      return dbText((await this.db.objects(profile)).objects);
    } catch {
      return '';
    }
  }

  private seedWorkspace(user: string, ex: Exercise, force = false): string {
    const ws = this.store.p('work', user, ex.id, 'ws');
    if (force) fs.rmSync(ws, { recursive: true, force: true });
    if (!fs.existsSync(ws)) {
      fs.mkdirSync(ws, { recursive: true });
      for (const [name, content] of Object.entries(ex.seed ?? {})) fs.writeFileSync(path.join(ws, name), content, 'utf8');
    }
    return ws;
  }

  private exercise(c: Ctx2): Exercise {
    const ex = this.course.get(c.params[0]);
    if (!ex) throw new HttpError(404, 'No such exercise.');
    const s = this.budget.settings();
    if (c.profile.role !== 'admin') {
      if (s.disabled.includes(ex.id)) throw new HttpError(403, 'This exercise is switched off by the course administrator.');
      const visible = this.visible(c.profile);
      if (!visible.some((e) => e.id === ex.id)) throw new HttpError(403, trackOf(ex) === 'postgres' && !this.db.configured ? 'The PostgreSQL track is not set up on this server yet.' : `This exercise is in the ${TRACKS[trackOf(ex) as keyof typeof TRACKS]?.title ?? trackOf(ex)} track, which is not one of yours. Add the track under My tracks.`);
      if (!this.progress.unlockedLevels(c.profile.id, s.openAll, visible).includes(ex.level)) throw new HttpError(403, `Level ${ex.level} opens when you pass 70% of your level ${ex.level - 1} missions.`);
    }
    if (trackOf(ex) === 'postgres' && !this.db.configured) throw new HttpError(403, 'The PostgreSQL track needs the training database (PG_TRAINING_* in the secrets file).');
    return ex;
  }

  private emailsToday(user: string): number {
    const d = today();
    return readLines<{ day: string; user: string }>(this.store.p('mail.jsonl')).filter((m) => m.day === d && m.user === user).length;
  }

  private exView(c: Ctx2, ex: Exercise) {
    const state = this.progress.get(c.profile.id, ex.id);
    const mineList = this.visible(c.profile);
    const list = mineList.some((e) => e.id === ex.id) ? mineList : this.course.list();
    const track = trackOf(ex);
    const outDir = this.store.p('work', c.profile.id, ex.id, 'out');
    const ws = ex.kind === 'agent' ? this.seedWorkspace(c.profile.id, ex) : undefined;
    return {
      exercise: { ...ex, seed: ex.seed ? Object.keys(ex.seed) : undefined, levelTitle: LEVELS[ex.level].title },
      state,
      files: this.inputs(c.profile.id, ex).map((f) => ({ name: f.name, preview: f.preview, uploaded: !(ex.files ?? []).includes(f.name) })),
      outputs: fs.existsSync(outDir) ? fs.readdirSync(outDir).sort() : [],
      workspace: ws ? listWs(ws) : [],
      budget: this.budget.learnerStatus(c.profile, ex.id),
      crm: (ex.kind === 'crm' || ex.kind === 'agent') && track !== 'postgres' ? { label: this.crm().label, schema: this.crm().schema } : undefined,
      db: track === 'postgres' ? { schema: this.db.nameFor(c.profile.id), shared: sharedSchemaText(), limits: this.dbLimits() } : undefined,
      track: track === 'core' ? undefined : { id: track, ...TRACKS[track], ...this.course.trackText(track) },
      python: this.pythonMode(),
      email: c.profile.email,
      mail: this.cfg.demo ? 'outbox' : this.cfg.smtp ? 'smtp' : 'none',
      maxPromptChars: this.budget.caps().maxPromptChars,
      nav: { prev: list[list.indexOf(ex) - 1]?.id, next: list[list.indexOf(ex) + 1]?.id },
    };
  }

  private recordEvidence(user: string, ex: string, op: string): void {
    const live = this.liveEvidence.get(`${user}|${ex}`);
    if (live && !live.includes(op)) live.push(op);
    this.progress.update(user, ex, (s) => {
      if (s.last && !s.last.bridge.includes(op)) s.last.bridge.push(op);
    });
  }

  private pass(user: string, ex: Exercise, s: ExState, score?: number): boolean {
    if (score !== undefined) s.bestScore = Math.max(s.bestScore ?? 0, score);
    if (s.status === 'passed') return false;
    s.status = 'passed';
    s.stars = starsFor(s.runs);
    s.passedAt = new Date().toISOString();
    this.progress.log(user, { ex: ex.id, type: 'pass', score: s.stars, note: `${s.runs} runs` });
    return true;
  }

  // ───────────── routes ─────────────

  private route(method: string, pattern: string, handler: Handler, admin = false): void {
    this.routes.push({ method, re: new RegExp(`^${pattern.replace(/:\w+/g, '([^/]+)')}$`), admin, handler });
  }

  private defineRoutes(): void {
    const { auth, budget, progress } = this;

    this.route('GET', '/api/course', (c) => {
      const s = budget.settings();
      const all = progress.all(c.profile.id);
      const tracks = this.tracks();
      const visible = this.visible(c.profile);
      // ?all=1 (admins): every exercise, for the Exercises tab.
      const list = c.url.searchParams.get('all') && c.profile.role === 'admin' ? this.course.list() : visible;
      const unlocked = c.profile.role === 'admin' ? [1, 2, 3, 4, 5] : progress.unlockedLevels(c.profile.id, s.openAll, visible);
      const mine = learnerTracks(c.profile, tracks);
      return {
        levels: Object.entries(LEVELS).map(([n, l]) => ({ n: Number(n), ...l, open: unlocked.includes(Number(n)), total: list.filter((e) => e.level === Number(n)).length, needed: needed(visible, Number(n)) })),
        exercises: list.map((e) => ({ id: e.id, level: e.level, title: e.title, kind: e.kind, track: trackOf(e), skill: e.skill, minutes: e.minutes, status: all[e.id]?.status ?? 'open', stars: all[e.id]?.stars ?? 0, started: !!all[e.id]?.runs, disabled: s.disabled.includes(e.id) })),
        summary: progress.summary(c.profile.id, visible),
        budget: budget.learnerStatus(c.profile),
        tracks: tracks.map((t) => ({ ...t, mine: mine.has(t.id) })),
        chooseTracks: needsTrackChoice(c.profile, tracks),
      };
    });

    this.route('GET', '/api/me/tracks', (c) => {
      const tracks = this.tracks();
      const mine = learnerTracks(c.profile, tracks);
      const all = progress.all(c.profile.id);
      return {
        tracks: tracks.map((t) => ({ ...t, mine: mine.has(t.id), passed: this.course.list().filter((e) => trackOf(e) === t.id && all[e.id]?.status === 'passed').length })),
        core: this.course.list().filter((e) => trackOf(e) === 'core').length,
        chosen: c.profile.tracks !== undefined,
      };
    });

    this.route('POST', '/api/me/tracks', async (c) => {
      const b = await this.body(c.req);
      if (!Array.isArray(b.tracks)) throw new HttpError(400, 'tracks must be a list.');
      const optional = new Set(this.tracks().filter((t) => t.effective === 'optional').map((t) => t.id as string));
      const p = auth.get(c.profile.id) ?? c.profile;
      p.tracks = (b.tracks as unknown[]).filter((x): x is string => typeof x === 'string' && optional.has(x));
      auth.save(p);
      c.profile.tracks = p.tracks;
      return { tracks: p.tracks };
    });

    this.route('GET', '/api/ex/:id', (c) => this.exView(c, this.exercise(c)));

    this.route('POST', '/api/ex/:id/coach', async (c) => {
      const ex = this.exercise(c);
      const b = await this.body(c.req);
      const prompt = this.promptOf(b.prompt, ex);
      const rules = ex.rules && typeof b.rules === 'string' ? b.rules.slice(0, 3000) : undefined;
      const adm = budget.admit(c.profile, ex.id, 'coach');
      const ac = new AbortController();
      c.res.on('close', () => !c.res.writableEnded && ac.abort());
      try {
        const r = await coach(await this.ctx(c.profile, ex, adm.run, ac.signal, () => undefined), prompt, rules);
        progress.update(c.profile.id, ex.id, (s) => {
          s.checks++;
          s.lastPrompt = prompt;
          if (rules !== undefined) s.lastRules = rules;
          s.lastCoach = { ...r, prompt };
        });
        progress.log(c.profile.id, { ex: ex.id, type: 'coach', prompt, score: r.score });
        return { coach: r, budget: budget.learnerStatus(c.profile, ex.id) };
      } finally {
        adm.release();
      }
    });

    this.route('POST', '/api/ex/:id/run', async (c) => {
      const ex = this.exercise(c);
      const b = await this.body(c.req);
      const prompt = this.promptOf(b.prompt, ex);
      const rules = ex.rules && typeof b.rules === 'string' && b.rules.trim() ? b.rules.slice(0, 3000) : undefined;
      const onExists = b.onExists === 'replace' ? 'replace' : 'suffix';
      const adm = budget.admit(c.profile, ex.id, ex.kind === 'agent' ? 'agent' : 'run');
      await this.stream(c, adm, async (emit, signal) => {
        const user = c.profile.id;
        const s0 = progress.update(user, ex.id, (s) => {
          s.runs++;
          s.lastPrompt = prompt;
          if (ex.rules) s.lastRules = rules ?? '';
        });
        const last: LastRun = { at: new Date().toISOString(), run: adm.run, prompt, rules, bridge: [], checks: [] };
        const ctx = await this.ctx(c.profile, ex, adm.run, signal, emit, onExists);
        let passedNow = false;

        if (ex.kind === 'text') {
          const out = await runOnce(ctx, prompt);
          last.answer = out.answer;
          emit({ t: 'status', text: 'Checking the result against the mission…' });
          last.judge = await judge(ctx, prompt, out.answer);
          last.checks = evaluate(ex, { answer: out.answer, prompt });
        } else if (ex.kind === 'page' || ex.kind === 'crm') {
          const out = await runOnce(ctx, prompt);
          last.answer = out.answer;
          if (out.code) {
            last.code = out.code;
            last.playable = true;
            fs.writeFileSync(path.join(this.dir(user, ex.id), 'page.html'), out.code, 'utf8');
          } else emit({ t: 'notice', text: 'The reply did not contain a complete HTML page. Ask for "one complete HTML file".' });
          last.checks = evaluate(ex, { code: out.code, prompt, bridge: [] });
        } else if (ex.kind === 'sql') {
          const out = await runOnce(ctx, prompt);
          last.answer = out.answer;
          if (out.code) {
            last.code = out.code;
            fs.writeFileSync(path.join(this.dir(user, ex.id), 'script.sql'), out.code, 'utf8');
            emit({ t: 'status', text: 'Running the SQL in your schema…' });
            try {
              const r = await ctx.db!.run(out.code);
              last.output = r.output;
              last.db = r.dbText;
              last.sql = { statements: r.statements.map((x) => ({ ...x, rows: x.rows?.slice(0, 200) })), error: r.error, renamed: r.renamed, replaced: r.replaced, committed: r.committed, limitErrors: r.limitErrors };
            } catch (e) {
              last.output = `Could not run the SQL: ${(e as Error).message}`;
              last.sql = { statements: [], error: { line: 0, sql: '', message: (e as Error).message }, renamed: [], replaced: [], committed: false, limitErrors: [] };
            }
          } else emit({ t: 'notice', text: 'The reply did not contain SQL. Ask for "one SQL script".' });
          last.checks = evaluate(ex, { code: out.code, prompt, output: last.output, db: last.db });
        } else if (ex.kind === 'python') {
          const out = await runOnce(ctx, prompt);
          last.answer = out.answer;
          if (out.code) {
            last.code = out.code;
            fs.writeFileSync(path.join(this.dir(user, ex.id), 'main.py'), out.code, 'utf8');
            if (this.pythonMode() === 'browser') {
              fs.rmSync(this.store.p('work', user, ex.id, 'out'), { recursive: true, force: true });
              last.output = 'Running in your browser…';
              last.browserPython = true;
              emit({ t: 'python', run: adm.run, script: out.code, inputs: this.inputRefs(user, ex) });
            } else if (this.cfg.python.enabled) {
              emit({ t: 'status', text: 'Running the script on the files…' });
              const outDir = this.store.p('work', user, ex.id, 'out');
              fs.rmSync(outDir, { recursive: true, force: true });
              const r = await runPython(this.cfg, out.code, this.inputs(user, ex).map((f) => f.abs), outDir, signal);
              last.output = redact(`${r.output}${r.timedOut ? '\n(stopped: time limit)' : ''}\n[exit code ${r.exitCode}]`);
              last.files = r.files;
            } else {
              last.output = 'Running scripts is switched off on this server. Download the script and the files, run it on your machine, and tick the checklist when it works.';
            }
          } else emit({ t: 'notice', text: 'The reply did not contain a Python script. Ask for "one complete Python script".' });
          last.checks = evaluate(ex, { code: out.code, prompt, output: last.output, files: last.files ?? [] });
          if (this.pythonMode() === 'off') last.checks = last.checks.map((k) => ({ ...k, label: `${k.label} (checked on your machine)`, ok: k.ok || /files|output/.test(String(ex.checks?.find((x) => x.label === k.label)?.on)) }));
        } else {
          const ws = this.seedWorkspace(user, ex);
          const key = `${user}|${ex.id}`;
          this.liveEvidence.set(key, []);
          try {
            const r = await runAgent(ctx, prompt, rules);
            last.answer = r.summary;
            last.steps = r.steps;
            last.bridge = [...(this.liveEvidence.get(key) ?? [])];
          } finally {
            this.liveEvidence.delete(key);
          }
          last.files = listWs(ws);
          const index = path.join(ws, 'index.html');
          if (fs.existsSync(index)) {
            last.code = fs.readFileSync(index, 'utf8');
            last.playable = true;
          }
          if (ctx.db) last.db = await this.dbTextOf(c.profile);
          last.checks = evaluate(ex, { files: last.files, bridge: last.bridge, code: last.code, prompt, db: last.db });
        }

        const state = progress.update(user, ex.id, (s) => {
          s.last = last;
          if (ex.kind === 'text' && last.judge?.pass && last.checks.every((k) => k.ok)) passedNow = this.pass(user, ex, s, last.judge.score);
          else if (last.judge) s.bestScore = Math.max(s.bestScore ?? 0, last.judge.score);
        });
        progress.log(user, { ex: ex.id, type: 'run', prompt, score: last.judge?.score, ok: last.checks.every((k) => k.ok) });
        void s0;
        emit({ t: 'result', state, passedNow, budget: budget.learnerStatus(c.profile, ex.id), workspace: ex.kind === 'agent' ? last.files : undefined, outputs: last.files });
      });
      return undefined;
    });

    this.route('POST', '/api/ex/:id/complete', async (c) => {
      const ex = this.exercise(c);
      if (ex.kind === 'text') throw new HttpError(400, 'Text exercises are checked automatically when you run them.');
      const b = await this.body(c.req);
      const ticks: unknown[] = Array.isArray(b.checklist) ? b.checklist : [];
      const state = progress.get(c.profile.id, ex.id);
      const last = state.last;
      if (!last) throw new HttpError(400, 'Run your prompt first.');
      if (ex.kind === 'agent' && trackOf(ex) === 'postgres') last.db = await this.dbTextOf(c.profile);
      const checks = evaluate(ex, { answer: last.answer, prompt: last.prompt, code: last.code, files: last.files, bridge: last.bridge, output: last.output, db: last.db });
      const fixed = this.pythonMode() !== 'off' || ex.kind !== 'python' ? checks : checks.map((k, i) => ({ ...k, ok: k.ok || ['files', 'output'].includes(ex.checks![i].on) }));
      const missing = fixed.filter((k) => !k.ok).map((k) => k.label);
      const unticked = (ex.checklist ?? []).filter((_, i) => ticks[i] !== true);
      if (missing.length || unticked.length) {
        progress.update(c.profile.id, ex.id, (s) => s.last && (s.last.checks = fixed));
        return { passed: false, missing, unticked };
      }
      let passedNow = false;
      const s = progress.update(c.profile.id, ex.id, (st) => {
        if (st.last) st.last.checks = fixed;
        passedNow = this.pass(c.profile.id, ex, st);
      });
      return { passed: true, passedNow, state: s };
    });

    this.route('POST', '/api/ex/:id/bridge', async (c) => {
      const ex = this.exercise(c);
      const b = await this.body(c.req, 2_000_000);
      const t = Date.now();
      const hits = (this.bridgeHits.get(c.profile.id) ?? []).filter((x) => t - x < 60_000);
      if (hits.length >= 120) throw new HttpError(429, 'The page is calling the bridge too often (120 a minute at most).');
      hits.push(t);
      this.bridgeHits.set(c.profile.id, hits);
      if (b.op === 'query') {
        if (typeof b.soql !== 'string' || b.soql.length > 6000) throw new HttpError(400, 'soql must be text.');
        try {
          const r = await this.crm().query(b.soql);
          this.recordEvidence(c.profile.id, ex.id, 'query');
          return r;
        } catch (e) {
          throw new HttpError(400, redact((e as Error).message));
        }
      }
      if (b.op === 'sql') {
        if (trackOf(ex) !== 'postgres') throw new HttpError(400, 'This exercise has no database. Use dojo.query (SOQL).');
        if (typeof b.sql !== 'string' || b.sql.length > 20_000) throw new HttpError(400, 'sql must be text.');
        try {
          const r = await this.db.query(c.profile, b.sql);
          this.recordEvidence(c.profile.id, ex.id, 'sql');
          return r;
        } catch (e) {
          throw new HttpError(400, redact((e as Error).message));
        }
      }
      if (b.op === 'query' && trackOf(ex) === 'postgres') throw new HttpError(400, 'This exercise reads the PostgreSQL database: use dojo.sql(query).');
      if (b.op === 'export') {
        this.recordEvidence(c.profile.id, ex.id, 'export');
        return { ok: true };
      }
      if (b.op === 'email') {
        const rows = b.rows;
        if (!Array.isArray(rows) || rows.length > 5000 || rows.some((r: unknown) => !r || typeof r !== 'object' || Array.isArray(r))) throw new HttpError(400, 'rows must be an array of objects (at most 5000).');
        const to = c.profile.email;
        if (!to) throw new HttpError(400, 'Your e-mail address is not known. Add it from the menu (your name, top right).');
        if (this.cfg.smtp?.allowedDomain && !to.toLowerCase().endsWith('@' + this.cfg.smtp.allowedDomain.toLowerCase())) throw new HttpError(400, `E-mail can only go to @${this.cfg.smtp.allowedDomain} addresses.`);
        if (this.emailsToday(c.profile.id) >= budget.caps().emailsPerDay) throw new HttpError(429, `You have sent ${budget.caps().emailsPerDay} e-mails today — the daily limit.`);
        const subject = String(b.subject || `Forge Dojo export – ${ex.title}`).slice(0, 150);
        const fileName = safeName(String(b.fileName || 'data.csv')).replace(/(\.csv)?$/i, '.csv');
        const msg = {
          from: this.cfg.smtp?.from ?? 'forge-dojo@localhost',
          to,
          subject,
          text: `Hello ${c.profile.displayName},\n\nAttached: ${rows.length} rows from exercise ${ex.id} "${ex.title}" in Forge Dojo (${this.cfg.salesforce.source === 'org' && !this.cfg.demo ? 'training org' : 'practice data, not real customers'}).\n\nForge Dojo`,
          attachment: { name: fileName, content: toCsv(rows as Array<Record<string, unknown>>) },
        };
        if (this.cfg.demo || !this.cfg.smtp) writeOutbox(this.store.p('outbox'), msg);
        else {
          try {
            await sendSmtp(this.cfg.smtp.host, this.cfg.smtp.port, msg);
          } catch (e) {
            throw new HttpError(502, (e as Error).message);
          }
        }
        appendLine(this.store.p('mail.jsonl'), { ts: new Date().toISOString(), day: today(), user: c.profile.id, ex: ex.id, to, rows: rows.length });
        this.recordEvidence(c.profile.id, ex.id, 'email');
        return { to, via: this.cfg.demo || !this.cfg.smtp ? 'outbox (demo: not really sent)' : 'smtp' };
      }
      throw new HttpError(400, 'Unknown bridge operation.');
    });

    // The learner's browser ran the generated script (Pyodide) and sends the output and files back.
    this.route('POST', '/api/ex/:id/python-result', async (c) => {
      const ex = this.exercise(c);
      if (ex.kind !== 'python') throw new HttpError(400, 'Not a Python exercise.');
      const b = await this.body(c.req, 25_000_000);
      const state = progress.get(c.profile.id, ex.id);
      if (!state.last || state.last.run !== b.run) throw new HttpError(409, 'That result is for an older run.');
      const outDir = this.store.p('work', c.profile.id, ex.id, 'out');
      fs.rmSync(outDir, { recursive: true, force: true });
      const files = this.saveFiles(outDir, b.files);
      const output = redact(`${String(b.output ?? '').slice(0, 40_000)}${b.timedOut ? '\n(stopped: time limit)' : ''}\n[exit code ${b.exitCode ?? '?'}]`);
      const s = progress.update(c.profile.id, ex.id, (st) => {
        if (!st.last) return;
        st.last.output = output;
        st.last.files = files;
        st.last.browserPython = false;
        st.last.checks = evaluate(ex, { code: st.last.code, prompt: st.last.prompt, output, files });
      });
      return { state: s, outputs: files };
    });

    this.route('POST', '/api/ex/:id/agent-python', async (c) => {
      const b = await this.body(c.req, 25_000_000);
      const key = `${c.profile.id}|${String(b.id ?? '')}`;
      const p = this.pyPending.get(key);
      if (!p) throw new HttpError(409, 'The agent is no longer waiting for this script.');
      this.pyPending.delete(key);
      clearTimeout(p.timer);
      const files = this.saveFiles(p.ws, b.files);
      p.resolve({ output: redact(String(b.output ?? '').slice(0, 40_000)), files, exitCode: typeof b.exitCode === 'number' ? b.exitCode : null, timedOut: !!b.timedOut });
      return { ok: true };
    });

    this.route('GET', '/api/ex/:id/db', async (c) => {
      const ex = this.exercise(c);
      if (trackOf(ex) !== 'postgres') throw new HttpError(400, 'This exercise has no database.');
      try {
        return await this.db.objects(c.profile);
      } catch (e) {
        throw new HttpError(502, (e as Error).message);
      }
    });

    this.route('POST', '/api/ex/:id/db-reset', async (c) => {
      const ex = this.exercise(c);
      if (trackOf(ex) !== 'postgres') throw new HttpError(400, 'This exercise has no database.');
      await this.db.resetLearner(c.profile);
      return this.db.objects(c.profile);
    });

    this.route('POST', '/api/ex/:id/upload', async (c) => {
      const ex = this.exercise(c);
      if (!ex.uploads) throw new HttpError(403, 'This exercise uses the sample files only.');
      const name = safeName(c.url.searchParams.get('name') ?? '');
      if (!/\.(xlsx|csv)$/i.test(name)) throw new HttpError(400, 'Upload .xlsx or .csv files.');
      const dir = this.dir(c.profile.id, ex.id, 'in');
      if (fs.readdirSync(dir).length >= 4 && !fs.existsSync(path.join(dir, name))) throw new HttpError(400, 'Four files at most per exercise. Remove one first.');
      const buf = await this.raw(c.req, 5_000_000);
      if (name.toLowerCase().endsWith('.xlsx')) {
        try {
          previewXlsx(buf);
        } catch (e) {
          throw new HttpError(400, (e as Error).message);
        }
      }
      fs.writeFileSync(path.join(dir, name), buf);
      return { ok: true, name };
    });

    this.route('DELETE', '/api/ex/:id/upload', (c) => {
      const ex = this.exercise(c);
      const name = safeName(c.url.searchParams.get('name') ?? '');
      fs.rmSync(path.join(this.dir(c.profile.id, ex.id, 'in'), name), { force: true });
      return { ok: true };
    });

    this.route('POST', '/api/ex/:id/reset-workspace', (c) => {
      const ex = this.exercise(c);
      if (ex.kind !== 'agent') throw new HttpError(400, 'Only agent exercises have a workspace.');
      this.seedWorkspace(c.profile.id, ex, true);
      return { workspace: listWs(this.store.p('work', c.profile.id, ex.id, 'ws')) };
    });

    this.route('GET', '/api/ex/:id/file', (c) => {
      const ex = this.exercise(c);
      const kind = c.url.searchParams.get('kind');
      const name = c.url.searchParams.get('name') ?? '';
      let abs: string;
      if (kind === 'sample' && (ex.files ?? []).includes(name)) abs = this.store.p('samples', name);
      else if (kind === 'in') abs = path.join(this.store.p('work', c.profile.id, ex.id, 'in'), safeName(name));
      else if (kind === 'out') abs = path.join(this.store.p('work', c.profile.id, ex.id, 'out'), safeName(name));
      else if (kind === 'script') abs = path.join(this.store.p('work', c.profile.id, ex.id), 'main.py');
      else if (kind === 'sql') abs = path.join(this.store.p('work', c.profile.id, ex.id), 'script.sql');
      else if (kind === 'page') abs = path.join(this.store.p('work', c.profile.id, ex.id), 'page.html');
      else if (kind === 'ws') {
        try {
          abs = wsPath(this.store.p('work', c.profile.id, ex.id, 'ws'), name);
        } catch (e) {
          throw new HttpError(400, (e as Error).message);
        }
      } else throw new HttpError(400, 'Unknown file.');
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new HttpError(404, 'That file is not there (any more).');
      const base = path.basename(abs);
      c.res.writeHead(200, {
        'Content-Type': DOWNLOAD_MIME[path.extname(base).toLowerCase()] ?? 'application/octet-stream',
        'Content-Disposition': `${c.url.searchParams.get('inline') ? 'inline' : 'attachment'}; filename="${base.replace(/"/g, '')}"`,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'no-store',
      });
      c.res.end(fs.readFileSync(abs));
      return undefined;
    });

    this.route('GET', '/api/leaderboard', (c) => {
      if (!budget.settings().leaderboard && c.profile.role !== 'admin') return { enabled: false, rows: [] };
      const rows = auth
        .all()
        .filter((p) => !p.disabled)
        .map((p) => ({ name: p.displayName, me: p.id === c.profile.id, ...progress.summary(p.id, this.visible(p)) }))
        .filter((r) => r.passed > 0 || r.me)
        .sort((a, b) => b.stars - a.stars || b.passed - a.passed)
        .slice(0, 50);
      return { enabled: true, rows };
    });

    this.route('POST', '/api/me/email', async (c) => {
      const b = await this.body(c.req);
      const email = String(b.email ?? '').trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 120) throw new HttpError(400, 'That e-mail address does not look right.');
      if (this.cfg.smtp?.allowedDomain && !email.toLowerCase().endsWith('@' + this.cfg.smtp.allowedDomain.toLowerCase())) throw new HttpError(400, `Use your @${this.cfg.smtp.allowedDomain} address.`);
      if (this.cfg.auth.mode === 'windows' && c.profile.email && c.profile.role !== 'admin') throw new HttpError(403, 'Your address comes from the directory and cannot be changed here.');
      auth.save({ ...c.profile, email });
      return { email };
    });

    // ───────────── admin ─────────────

    this.route(
      'GET',
      '/api/admin/overview',
      async () => {
        const profiles = auth.all();
        const passesByLevel: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
        let started = 0;
        for (const p of profiles) {
          const s = progress.summary(p.id, this.visible(p));
          if (s.passed) started++;
          for (const l of [1, 2, 3, 4, 5]) passesByLevel[l] += s.byLevel[l];
        }
        const names = new Map(profiles.map((p) => [p.id, p.displayName]));
        const o = budget.overview();
        return {
          ...o,
          byUser: o.byUser.map((u) => ({ ...u, name: names.get(u.id) ?? u.id })),
          learners: profiles.length,
          started,
          passesByLevel,
          ai: aiStatus(this.cfg),
          settings: budget.settings(),
          config: { demo: this.cfg.demo, auth: this.cfg.auth.mode, domain: this.cfg.auth.domain, source: this.cfg.demo ? 'practice' : this.cfg.salesforce.source, crm: this.crm().label, python: this.pythonMode(), smtp: this.cfg.smtp ? `${this.cfg.smtp.host}:${this.cfg.smtp.port}` : null, tls: this.tls },
          postgres: await this.db.status(),
          tracks: this.tracks(),
          dbLimits: this.dbLimits(),
          dbDefaults: { ...DEFAULT_DB_LIMITS, ...this.cfg.postgres.limits },
        };
      },
      true,
    );

    this.route(
      'GET',
      '/api/admin/learners',
      () =>
        auth.all().map((p) => ({
          id: p.id,
          login: p.login,
          name: p.displayName,
          email: p.email,
          role: p.role,
          disabled: !!p.disabled,
          dailyTokens: p.dailyTokens,
          lastSeen: p.lastSeen,
          tracks: [...learnerTracks(p, this.tracks())].filter((t) => t !== 'core'),
          total: this.visible(p).length,
          ...progress.summary(p.id, this.visible(p)),
          usage: budget.userTotals(p.id),
          today: budget.learnerStatus(p),
        })),
      true,
    );

    this.route(
      'GET',
      '/api/admin/learners/:id',
      (c) => {
        const p = auth.get(c.params[0]);
        if (!p) throw new HttpError(404, 'No such learner.');
        return { profile: { ...p, local: undefined }, tracks: [...learnerTracks(p, this.tracks())].filter((t) => t !== 'core'), progress: progress.all(p.id), attempts: progress.attempts(p.id).slice(-300).reverse() };
      },
      true,
    );

    this.route(
      'POST',
      '/api/admin/learners/:id',
      async (c) => {
        const p = auth.get(c.params[0]);
        if (!p) throw new HttpError(404, 'No such learner.');
        const b = await this.body(c.req);
        if (b.role !== undefined) {
          if (!['learner', 'admin'].includes(b.role)) throw new HttpError(400, 'role is learner or admin.');
          if (p.id === c.profile.id && b.role !== 'admin') throw new HttpError(400, 'You cannot remove your own admin role.');
          p.role = b.role as Role;
        }
        if (b.disabled !== undefined) {
          if (p.id === c.profile.id) throw new HttpError(400, 'You cannot disable yourself.');
          p.disabled = !!b.disabled;
          if (p.disabled) auth.endSessionsOf(p.id);
        }
        if (b.dailyTokens !== undefined) p.dailyTokens = b.dailyTokens === null || b.dailyTokens === '' ? undefined : Math.max(0, Math.round(Number(b.dailyTokens)) || 0);
        auth.save(p);
        if (b.reset === true) {
          progress.reset(p.id);
          fs.rmSync(this.store.p('work', p.id), { recursive: true, force: true });
          if (this.db.configured) await this.db.resetLearner(p).catch((e) => console.error(`Could not reset the database schema of ${p.id}: ${(e as Error).message}`));
        }
        return { ok: true };
      },
      true,
    );

    this.route(
      'POST',
      '/api/admin/settings',
      async (c) => {
        const b = await this.body(c.req);
        const s: Settings = budget.settings();
        if (typeof b.paused === 'boolean') s.paused = b.paused;
        if (typeof b.openAll === 'boolean') s.openAll = b.openAll;
        if (typeof b.leaderboard === 'boolean') s.leaderboard = b.leaderboard;
        if (typeof b.announcement === 'string') s.announcement = b.announcement.slice(0, 400);
        if (Array.isArray(b.disabled)) s.disabled = b.disabled.filter((x: unknown) => typeof x === 'string' && !!this.course.get(x));
        if (b.tracks && typeof b.tracks === 'object') {
          for (const [k, v] of Object.entries(b.tracks)) if ((CHOOSABLE as string[]).includes(k) && ['mandatory', 'optional', 'off'].includes(String(v))) (s.tracks as Record<string, string>)[k] = String(v);
        }
        if (b.dbLimits && typeof b.dbLimits === 'object') {
          for (const [k, v] of Object.entries(b.dbLimits)) {
            if (!(k in DEFAULT_DB_LIMITS)) continue;
            if (v === null || v === '') delete (s.dbLimits as Record<string, unknown>)[k];
            else if (Number.isFinite(Number(v)) && Number(v) > 0) (s.dbLimits as Record<string, number>)[k] = Number(v);
          }
        }
        if (b.budget && typeof b.budget === 'object') {
          const allowed = Object.keys(this.cfg.budget);
          for (const [k, v] of Object.entries(b.budget)) {
            if (!allowed.includes(k)) continue;
            if (v === null || v === '') delete (s.budget as Record<string, unknown>)[k];
            else if (Number.isFinite(Number(v)) && Number(v) >= 0) (s.budget as Record<string, number>)[k] = Number(v);
          }
        }
        budget.saveSettings(s);
        return s;
      },
      true,
    );

    this.route(
      'POST',
      '/api/admin/local-users',
      async (c) => {
        if (this.cfg.auth.mode !== 'local') throw new HttpError(400, 'Accounts come from Windows sign-in in this setup.');
        const b = await this.body(c.req);
        try {
          const p = auth.createLocal(String(b.name ?? ''), String(b.displayName ?? ''), b.email ? String(b.email) : undefined, String(b.password ?? ''), b.role === 'admin' ? 'admin' : 'learner');
          return { id: p.id };
        } catch (e) {
          throw new HttpError(400, (e as Error).message);
        }
      },
      true,
    );

    this.defineCourseRoutes();
  }

  // ───────────── course pack (admin) ─────────────

  private defineCourseRoutes(): void {
    const course = this.course;
    const guard = <T>(f: () => T): T => {
      try {
        return f();
      } catch (e) {
        if (e instanceof CourseError) throw new HttpError(400, e.message);
        throw e;
      }
    };
    const who = (c: Ctx2) => c.profile.displayName || c.profile.id;

    this.route(
      'GET',
      '/api/admin/course',
      () => {
        const pack = course.pack();
        const disabled = new Set(this.budget.settings().disabled);
        return {
          domain: pack.domain ?? '',
          defaultDomain: DEFAULT_DOMAIN,
          tracks: CHOOSABLE.map((id) => ({ id, ...course.trackText(id), defaultTitle: TRACKS[id].title, defaultBlurb: TRACKS[id].blurb })),
          updatedAt: pack.updatedAt,
          updatedBy: pack.updatedBy,
          exercises: course.list().map((e) => ({ id: e.id, level: e.level, title: e.title, kind: e.kind, track: trackOf(e), ...course.origin(e.id), disabled: disabled.has(e.id) })),
          practice: this.practiceStatus(),
        };
      },
      true,
    );

    this.route(
      'GET',
      '/api/admin/course/ex/:id',
      (c) => {
        const ex = course.get(c.params[0]);
        if (!ex) throw new HttpError(404, 'No such exercise.');
        return { exercise: ex, ...course.origin(ex.id), original: course.builtin(ex.id) };
      },
      true,
    );

    this.route(
      'POST',
      '/api/admin/course/ex',
      async (c) => {
        const b = await this.body(c.req, 300_000);
        const ex = guard(() => course.save(b.exercise, who(c), b.create === true));
        return { exercise: ex, ...course.origin(ex.id) };
      },
      true,
    );

    this.route(
      'POST',
      '/api/admin/course/ex/:id/remove',
      (c) => ({ result: guard(() => course.remove(c.params[0], who(c))) }),
      true,
    );

    this.route(
      'POST',
      '/api/admin/course/meta',
      async (c) => {
        const b = await this.body(c.req);
        guard(() => course.setMeta({ domain: b.domain, tracks: b.tracks }, who(c)));
        return { ok: true };
      },
      true,
    );

    this.route('GET', '/api/admin/course/export', () => course.pack(), true);

    this.route(
      'GET',
      '/api/admin/course/practice',
      (c) => {
        const file = this.store.p('course', 'practice.json');
        if (c.url.searchParams.get('template') || !fs.existsSync(file)) return PRACTICE_TEMPLATE;
        return JSON.parse(fs.readFileSync(file, 'utf8'));
      },
      true,
    );

    this.route(
      'POST',
      '/api/admin/course/practice',
      async (c) => {
        const b = await this.body(c.req, 20_000_000);
        let summary: PracticeFileSummary;
        try {
          summary = parsePracticeFile(b).summary;
        } catch (e) {
          if (e instanceof PracticeFileError) throw new HttpError(400, e.message);
          throw e;
        }
        this.store.dir('course');
        writeJsonAtomic(this.store.p('course', 'practice.json'), b);
        this.loadPractice();
        return { summary, status: this.practiceStatus() };
      },
      true,
    );

    this.route(
      'POST',
      '/api/admin/course/practice/remove',
      () => {
        fs.rmSync(this.store.p('course', 'practice.json'), { force: true });
        this.loadPractice();
        return { status: this.practiceStatus() };
      },
      true,
    );

    this.route(
      'POST',
      '/api/admin/course/import',
      async (c) => {
        const b = await this.body(c.req, 5_000_000);
        return guard(() => course.import(b, who(c)));
      },
      true,
    );
  }

  private promptOf(v: unknown, ex: Exercise): string {
    const s = typeof v === 'string' ? v.trim() : '';
    if (!s) throw new HttpError(400, 'Write your prompt first.');
    const max = this.budget.caps().maxPromptChars;
    if (s.length > max) throw new HttpError(400, `Prompts are limited to ${max} characters here. Shorter is often better!`);
    if (copiedShare(s, ex.mission) >= COPIED_SHARE) throw new HttpError(400, 'Your prompt is mostly the mission text copied. The mission says what you need; the prompt is yours to write — in your own words, with what the AI needs to know.');
    return s;
  }

  private async ctx(profile: Profile, ex: Exercise, run: string, signal: AbortSignal, emit: (e: Record<string, unknown>) => void, onExists: 'suffix' | 'replace' = 'suffix'): Promise<Ctx> {
    const ws = this.store.p('work', profile.id, ex.id, 'ws');
    const browser = async (script: string) => {
      const id = `${run}-${Date.now().toString(36)}`;
      const key = `${profile.id}|${id}`;
      fs.mkdirSync(ws, { recursive: true });
      return new Promise<{ output: string; files: string[]; exitCode: number | null; timedOut: boolean }>((resolve) => {
        const timer = setTimeout(() => {
          this.pyPending.delete(key);
          resolve({ output: 'The browser did not return a result in time (the page was closed or Python failed to load).', files: [], exitCode: null, timedOut: true });
        }, 180_000);
        this.pyPending.set(key, { resolve, timer, ws });
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          this.pyPending.delete(key);
          resolve({ output: 'Stopped.', files: [], exitCode: null, timedOut: true });
        }, { once: true });
        emit({ t: 'python', agent: true, id, script, inputs: this.inputRefs(profile.id, ex) });
      });
    };
    let db: Ctx['db'];
    if (trackOf(ex) === 'postgres') {
      const l = this.dbLimits();
      let objects = '';
      try {
        objects = dbText((await this.db.objects(profile)).objects);
      } catch (e) {
        throw new Error(`The training database cannot be reached: ${(e as Error).message}`);
      }
      db = {
        run: (sql) => this.db.run(profile, sql, { onExists }),
        schema: sharedSchemaText(),
        objects,
        limits: `${l.maxTables} tables, ${l.maxColumns} columns per table, ${l.maxRows.toLocaleString('en')} rows per table, ${l.maxMb} MB in all, ${l.timeoutSeconds} seconds per run`,
      };
    }
    const python = this.pythonMode() === 'browser'
      ? browser
      : this.cfg.python.enabled
      ? async (script: string, inputs: string[]) => {
          const ws = this.store.p('work', profile.id, ex.id, 'ws');
          const tmpOut = this.store.p('work', profile.id, ex.id, 'ws-out');
          fs.rmSync(tmpOut, { recursive: true, force: true });
          const r = await runPython(this.cfg, script, inputs, tmpOut, signal);
          for (const f of r.files) fs.copyFileSync(path.join(tmpOut, f), path.join(ws, f));
          fs.rmSync(tmpOut, { recursive: true, force: true });
          return { ...r, output: redact(r.output) };
        }
      : undefined;
    return {
      cfg: this.cfg,
      budget: this.budget,
      profile,
      ex,
      run,
      signal,
      emit,
      crm: this.crm(),
      files: this.inputs(profile.id, ex),
      ws: this.store.p('work', profile.id, ex.id, 'ws'),
      evidence: (op) => this.recordEvidence(profile.id, ex.id, op),
      python,
      db,
      domain: this.course.domain(),
    };
  }

  private async stream(c: Ctx2, adm: { release: () => void }, work: (emit: (e: Record<string, unknown>) => void, signal: AbortSignal) => Promise<void>): Promise<void> {
    const ac = new AbortController();
    c.res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff' });
    c.res.on('close', () => {
      if (!c.res.writableEnded) ac.abort();
    });
    const emit = (e: Record<string, unknown>) => {
      if (!c.res.writableEnded) c.res.write(JSON.stringify(e) + '\n');
    };
    try {
      await work(emit, ac.signal);
    } catch (e) {
      const msg = e instanceof BudgetError ? e.message : redact((e as Error).message || 'Something went wrong.');
      emit({ t: 'error', message: msg, budget: e instanceof BudgetError });
    } finally {
      adm.release();
      c.res.end();
    }
  }

  // ───────────── plumbing ─────────────

  private raw(req: http.IncomingMessage, limit: number): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on('data', (b: Buffer) => {
        size += b.length;
        if (size > limit) {
          reject(new HttpError(413, `That is too large (${Math.round(limit / 1_000_000)} MB at most).`));
          req.destroy();
        } else chunks.push(b);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }

  private async body(req: http.IncomingMessage, limit = 200_000): Promise<any> {
    const buf = await this.raw(req, limit);
    if (!buf.length) return {};
    try {
      return JSON.parse(buf.toString('utf8'));
    } catch {
      throw new HttpError(400, 'The request was not valid JSON.');
    }
  }

  private cookie(req: http.IncomingMessage, name: string): string | undefined {
    for (const part of (req.headers.cookie ?? '').split(';')) {
      const [k, ...v] = part.trim().split('=');
      if (k === name) return decodeURIComponent(v.join('='));
    }
    return undefined;
  }

  private send(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
    if (res.headersSent) {
      res.end();
      return;
    }
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
    res.end(JSON.stringify(body ?? null));
  }

  private flags(profile?: Profile) {
    const s = this.budget.settings();
    return {
      demo: this.cfg.demo,
      insecureHttp: !this.tls,
      needsSetup: this.auth.needsSetup(),
      authMode: this.cfg.auth.mode,
      domain: this.cfg.auth.domain,
      paused: s.paused,
      announcement: s.announcement,
      leaderboard: s.leaderboard,
      ai: aiStatus(this.cfg).ready,
      python: this.pythonMode(),
      trackNames: Object.fromEntries(CHOOSABLE.map((id) => [id, this.course.trackText(id).title])),
      ...(profile ? { budget: this.budget.learnerStatus(profile) } : {}),
    };
  }

  private servePlay(req: http.IncomingMessage, res: http.ServerResponse, url: URL): void {
    const sess = this.auth.session(this.cookie(req, 'dojo_sid'));
    const m = /^\/play\/([\w-]+)$/.exec(url.pathname);
    const ex = m ? this.course.get(m[1]) : undefined;
    if (!sess || !ex) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    const base = this.store.p('work', sess.profile.id, ex.id);
    const file = ex.kind === 'agent' ? path.join(base, 'ws', 'index.html') : path.join(base, 'page.html');
    let html = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '<!doctype html><p style="font-family:system-ui;color:#64748b">Nothing built yet — run your prompt.</p>';
    const user = JSON.stringify({ name: sess.profile.displayName, email: sess.profile.email ?? null }).replace(/</g, '\\u003c');
    const bridge = `<script>(function(){var P={},n=0;function call(op,payload){return new Promise(function(res,rej){var id='b'+(++n);P[id]={res:res,rej:rej};parent.postMessage({dojo:1,id:id,op:op,payload:payload},'*');setTimeout(function(){if(P[id]){delete P[id];rej(new Error('The CRM bridge did not answer in time.'))}},90000)})}
window.addEventListener('message',function(e){var d=e.data;if(!d||!d.dojoReply||!P[d.id])return;var p=P[d.id];delete P[d.id];if(d.error)p.rej(new Error(d.error));else p.res(d.result)});
window.addEventListener('error',function(e){parent.postMessage({dojo:1,op:'log',payload:{text:String(e.message)+(e.lineno?' (line '+e.lineno+')':'')}},'*')});
window.addEventListener('unhandledrejection',function(e){parent.postMessage({dojo:1,op:'log',payload:{text:'Unhandled: '+String(e.reason&&e.reason.message||e.reason)}},'*')});
window.dojo=Object.freeze({query:function(soql){return call('query',{soql:String(soql)})},sql:function(q){return call('sql',{sql:String(q)})},exportCsv:function(name,rows){return call('export',{name:String(name||'export.csv'),rows:rows})},email:function(subject,name,rows){return call('email',{subject:String(subject||''),fileName:String(name||'data.csv'),rows:rows})},user:Object.freeze(${user})});})();</script>`;
    html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (h) => `${h}${bridge}`) : `${bridge}${html}`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': PLAY_CSP, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    res.end(html);
  }

  private serveStatic(res: http.ServerResponse, pathname: string): void {
    const rel = pathname === '/' || !path.extname(pathname) ? 'index.html' : pathname.replace(/^\/+/, '');
    const abs = path.resolve(this.webDir, rel);
    if (!abs.startsWith(path.resolve(this.webDir) + path.sep) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    const py = rel === 'py-worker.js' || rel.startsWith('pyodide/');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(abs)] ?? 'application/octet-stream',
      'Content-Security-Policy': py ? PY_CSP : SPA_CSP,
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': rel === 'index.html' ? 'no-store' : rel.startsWith('pyodide/') ? 'public, max-age=604800, immutable' : 'no-cache',
    });
    fs.createReadStream(abs).pipe(res);
  }

  async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://local');
    const address = req.socket.remoteAddress ?? '?';
    try {
      if (url.pathname.startsWith('/play/')) return this.servePlay(req, res, url);
      if (!url.pathname.startsWith('/api/')) return this.serveStatic(res, url.pathname);

      const secure = this.tls ? '; Secure' : '';
      if (url.pathname === '/api/session' && req.method === 'GET') {
        const s = this.auth.session(this.cookie(req, 'dojo_sid'));
        return this.send(res, 200, { user: s ? { id: s.profile.id, name: s.profile.displayName, login: s.profile.login, email: s.profile.email, role: s.profile.role } : null, csrf: s?.session.csrf, flags: this.flags(s?.profile) });
      }
      if (url.pathname === '/api/login' && req.method === 'POST') {
        const b = await this.body(req);
        const r = await this.auth.login(String(b.login ?? ''), String(b.password ?? ''), address);
        if (!r.session) return this.send(res, 401, { error: r.error });
        return this.send(res, 200, { ok: true }, { 'Set-Cookie': `dojo_sid=${r.session.id}; HttpOnly; SameSite=Strict; Path=/${secure}` });
      }
      if (url.pathname === '/api/setup' && req.method === 'POST') {
        const b = await this.body(req);
        if (!this.auth.needsSetup()) return this.send(res, 400, { error: 'Setup is already done.' });
        if (String(b.token ?? '') !== this.auth.setupToken) return this.send(res, 403, { error: 'The setup token is not right. It is printed in the server console.' });
        try {
          this.auth.createLocal(String(b.name ?? ''), String(b.displayName ?? ''), b.email ? String(b.email) : undefined, String(b.password ?? ''), 'admin');
        } catch (e) {
          return this.send(res, 400, { error: (e as Error).message });
        }
        return this.send(res, 200, { ok: true });
      }

      const sess = this.auth.session(this.cookie(req, 'dojo_sid'));
      if (url.pathname === '/api/logout' && req.method === 'POST') {
        if (sess && req.headers['x-dojo-csrf'] === sess.session.csrf) this.auth.logout(sess.session.id);
        return this.send(res, 200, { ok: true }, { 'Set-Cookie': `dojo_sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}` });
      }
      if (!sess) return this.send(res, 401, { error: 'Please sign in.' });
      if (req.method !== 'GET' && req.headers['x-dojo-csrf'] !== sess.session.csrf) return this.send(res, 403, { error: 'The page is out of date. Reload it.' });

      for (const r of this.routes) {
        if (r.method !== req.method) continue;
        const m = r.re.exec(url.pathname);
        if (!m) continue;
        if (r.admin && sess.profile.role !== 'admin') return this.send(res, 403, { error: 'Only course administrators can do that.' });
        const out = await r.handler({ req, res, url, params: m.slice(1).map(decodeURIComponent), profile: sess.profile, csrf: sess.session.csrf });
        if (!res.headersSent) this.send(res, 200, out);
        return;
      }
      return this.send(res, 404, { error: 'Not found.' });
    } catch (e) {
      if (e instanceof BudgetError) return this.send(res, 429, { error: e.message, budget: true });
      if (e instanceof HttpError) return this.send(res, e.status, { error: e.message });
      console.error(e);
      return this.send(res, 500, { error: redact((e as Error).message || 'Something went wrong.') });
    }
  }
}
