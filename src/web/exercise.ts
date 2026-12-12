import { $, $$, api, attempt, csv, download, esc, kindOf, md, S, setFuel, stars, streamApi, toast, TRACK_CHIP } from './core';
import { b64, runPython, stopPython } from './py';
import { PART_MAX, RUBRIC } from '../course/rubric';

interface View {
  id: string;
  d: any;
  busy: boolean;
  abort?: AbortController;
  tab: string;
  hintsShown: number;
  consoleLines: string[];
  live: string;
  steps: Array<{ tool: string; summary?: string; ok?: boolean; status: string; args?: any }>;
  /** A Python run the browser still has to do after the stream ends. */
  pendingPy?: any;
}

let V: View | undefined;

const draftKey = (id: string): string => `dojo-draft-${S.user?.id}-${id}`;
const readDraft = (id: string): string | null => {
  try {
    return localStorage.getItem(draftKey(id));
  } catch {
    return null;
  }
};
const saveDraft = (id: string, text: string): void => {
  try {
    localStorage.setItem(draftKey(id), text);
  } catch {
    // storage blocked: the server keeps the last prompt anyway
  }
};

export function leaveExercise(): void {
  V?.abort?.abort();
  if (V?.busy) stopPython();
  V = undefined;
}

// ───────────── bridge between the sandboxed page and the server ─────────────

window.addEventListener('message', async (e) => {
  if (!V) return;
  const frame = $<HTMLIFrameElement>('#play');
  if (!frame || e.source !== frame.contentWindow) return;
  const m = e.data;
  if (!m || m.dojo !== 1) return;
  const reply = (result?: unknown, error?: string) => frame.contentWindow?.postMessage({ dojoReply: 1, id: m.id, result, error }, '*');
  const log = (t: string) => {
    if (!V) return;
    V.consoleLines.push(`${new Date().toLocaleTimeString()}  ${t}`);
    const c = $('#console');
    if (c) c.textContent = V.consoleLines.join('\n');
    const badge = $('#console-badge');
    if (badge) badge.textContent = String(V.consoleLines.length);
  };
  const id = V.id;
  try {
    if (m.op === 'log') return log(`⚠ ${m.payload?.text}`);
    if (m.op === 'query') {
      log(`query: ${String(m.payload?.soql).slice(0, 160)}`);
      const r = await api('POST', `/api/ex/${id}/bridge`, { op: 'query', soql: m.payload?.soql });
      log(`  → ${r.totalSize} rows`);
      markBridge('query');
      return reply(r);
    }
    if (m.op === 'sql') {
      log(`sql: ${String(m.payload?.sql).replace(/\s+/g, ' ').slice(0, 160)}`);
      const r = await api('POST', `/api/ex/${id}/bridge`, { op: 'sql', sql: m.payload?.sql });
      log(`  → ${r.rows.length} rows${r.truncated ? ' (cut at 500)' : ''}`);
      markBridge('sql');
      return reply(r);
    }
    if (m.op === 'export') {
      const rows = Array.isArray(m.payload?.rows) ? m.payload.rows : [];
      download(String(m.payload?.name || 'export.csv').replace(/(\.csv)?$/i, '.csv'), csv(rows));
      log(`export: ${rows.length} rows → ${m.payload?.name}`);
      await api('POST', `/api/ex/${id}/bridge`, { op: 'export', name: m.payload?.name });
      markBridge('export');
      return reply({ ok: true, rows: rows.length });
    }
    if (m.op === 'email') {
      log(`e-mail: ${m.payload?.fileName} (${Array.isArray(m.payload?.rows) ? m.payload.rows.length : '?'} rows)`);
      const r = await api('POST', `/api/ex/${id}/bridge`, { op: 'email', subject: m.payload?.subject, fileName: m.payload?.fileName, rows: m.payload?.rows });
      log(`  → sent to ${r.to} via ${r.via}`);
      toast(`E-mail sent to ${r.to}${r.via.startsWith('outbox') ? ' (demo outbox)' : ''}`);
      markBridge('email');
      return reply({ to: r.to });
    }
    reply(undefined, 'Unknown bridge call.');
  } catch (err) {
    log(`✗ ${(err as Error).message}`);
    reply(undefined, (err as Error).message);
  }
});

function markBridge(op: string): void {
  const last = V?.d.state.last;
  if (last && !last.bridge.includes(op)) {
    last.bridge.push(op);
    renderVerify();
  }
}

// ───────────── page ─────────────

export async function renderExercise(view: HTMLElement, id: string): Promise<void> {
  const d = await api('GET', `/api/ex/${encodeURIComponent(id)}`);
  V = { id, d, busy: false, tab: '', hintsShown: 0, consoleLines: [], live: '', steps: [] };
  setFuel(d.budget);
  const ex = d.exercise;
  const k = kindOf(ex);
  const st = d.state;
  view.innerHTML = `
  <div class="crumbs"><a href="#/course">Course</a> <span>›</span> Level ${ex.level} · ${esc(ex.levelTitle)} <span>›</span> ${esc(ex.id)}</div>
  <header class="ex-head">
    <div>
      <div class="ex-meta"><span class="kind k-${ex.kind}">${k.icon} ${k.label}</span>${d.track ? `<span class="chip">${TRACK_CHIP[d.track.id] ?? esc(d.track.title)}</span>` : ''}<span class="chip">${esc(ex.skill)}</span><span class="muted small">~${ex.minutes} min</span></div>
      <h1>${esc(ex.title)}</h1>
    </div>
    <div class="ex-nav">
      <span id="status-badge">${st.status === 'passed' ? `<span class="passed-badge">Passed ${stars(st.stars)}</span>` : ''}</span>
      ${d.nav.prev ? `<a class="btn ghost" href="#/ex/${d.nav.prev}" title="Previous">←</a>` : ''}
      ${d.nav.next ? `<a class="btn ghost" href="#/ex/${d.nav.next}" title="Next">→</a>` : ''}
    </div>
  </header>
  <div class="ex-grid">
    <div class="col-left">
      <section class="card mission">
        <h2>Your mission</h2>
        <div class="md">${md(ex.mission)}</div>
        <p class="why">💡 ${esc(ex.why)}</p>
        <details open><summary>What good looks like</summary><ul class="criteria">${ex.criteria.map((c: string) => `<li>${esc(c)}</li>`).join('')}</ul></details>
        ${ex.material ? `<details open class="material"><summary>Material <button class="link" id="copy-mat">copy</button></summary><div class="md">${md(ex.material)}</div></details>` : ''}
        ${filesBlock(d)}
        ${d.db ? dbBlock(d) : ''}
        ${d.crm ? `<details><summary>CRM objects you can use <span class="muted small">(${esc(d.crm.label)})</span></summary><pre class="schema">${esc(d.crm.schema)}</pre></details>` : ''}
        ${ex.kind === 'agent' ? workspaceBlock(d.workspace) : ''}
        <div class="hints"><div id="hint-list"></div>${ex.hints.length ? `<button class="btn ghost small" id="hint-btn">💡 Show a hint (${ex.hints.length})</button>` : ''}</div>
      </section>
    </div>
    <div class="col-right">
      <section class="card prompt-card">
        <div class="card-head"><h2>Your prompt</h2><span class="muted small" id="left"></span></div>
        ${ex.rules ? `<label class="rules-label">Rules <span class="muted small">— standing instructions, like Cursor rules (optional)</span><textarea id="rules" rows="4" placeholder="One rule per line, e.g.\n- Always write a README.md\n- Use our blue #1d4ed8\n- No external libraries">${esc(st.lastRules ?? '')}</textarea></label>` : ''}
        ${ex.kind === 'sql' || (d.db && ex.kind === 'agent') ? `<div class="exists-opt muted small">If a table already exists: <label><input type="radio" name="onExists" value="suffix" checked> keep both (create <i>name_2</i>)</label> <label><input type="radio" name="onExists" value="replace"> replace mine</label></div>` : ''}
        <textarea id="prompt" rows="9" placeholder="Write the prompt you would give an AI assistant. Nothing is filled in for you — that's the exercise."></textarea>
        <div class="prompt-bar">
          <span class="muted small" id="count"></span>
          <span class="spacer"></span>
          <button class="btn" id="coach-btn" title="Ctrl+Shift+Enter">🎯 Ask the coach</button>
          <button class="btn primary" id="run-btn" title="Ctrl+Enter">▶ Run</button>
        </div>
        <p class="muted tiny">The coach reviews your prompt (cheap). Run executes it for real. Ctrl+Enter runs.</p>
      </section>
      <section class="card" id="coach" hidden></section>
      <section class="card" id="result" hidden></section>
      <section class="card" id="verify" hidden></section>
    </div>
  </div>`;

  const ta = $<HTMLTextAreaElement>('#prompt');
  ta.value = readDraft(id) ?? st.lastPrompt ?? '';
  const count = () => {
    $('#count').textContent = `${ta.value.length.toLocaleString()} / ${d.maxPromptChars.toLocaleString()}`;
    $('#count').classList.toggle('over', ta.value.length > d.maxPromptChars);
  };
  count();
  ta.oninput = () => {
    count();
    saveDraft(id, ta.value);
  };
  const keys = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) void doCoach();
      else void doRun();
    }
  };
  ta.onkeydown = keys;
  const rules = $<HTMLTextAreaElement>('#rules');
  if (rules) rules.onkeydown = keys;
  $('#coach-btn').onclick = () => void doCoach();
  $('#run-btn').onclick = () => void doRun();
  const hb = $<HTMLButtonElement>('#hint-btn');
  if (hb)
    hb.onclick = () => {
      V!.hintsShown++;
      $('#hint-list').innerHTML = ex.hints
        .slice(0, V!.hintsShown)
        .map((h: string, i: number) => `<div class="hint">💡 <b>Hint ${i + 1}.</b> ${esc(h)}</div>`)
        .join('');
      if (V!.hintsShown >= ex.hints.length) hb.remove();
      else hb.textContent = `💡 Another hint (${ex.hints.length - V!.hintsShown} left)`;
    };
  const cm = $('#copy-mat');
  if (cm)
    cm.onclick = (e) => {
      e.preventDefault();
      void navigator.clipboard?.writeText(ex.material).then(() => toast('Material copied — paste it into your prompt.'), () => toast('Copy is blocked here; select the text instead.', true));
    };
  wireFiles();
  wireDb();
  updateLeft();
  if (st.lastCoach) renderCoach(st.lastCoach);
  if (st.last) {
    V.steps = (st.last.steps ?? []).map((s: any) => ({ ...s, status: 'done' }));
    renderResult();
    renderVerify();
  }
}

function filesBlock(d: any): string {
  const ex = d.exercise;
  if (!d.files.length && !ex.uploads) return '';
  return `<details open class="files"><summary>Files</summary>
    ${d.files
      .map(
        (f: any) => `<div class="file"><div class="file-row"><span>📄 <b>${esc(f.name)}</b>${f.uploaded ? ' <span class="chip">yours</span>' : ''}</span>
        <span><a class="link" href="/api/ex/${ex.id}/file?kind=${f.uploaded ? 'in' : 'sample'}&name=${encodeURIComponent(f.name)}">download</a>${f.uploaded ? ` · <button class="link" data-del="${esc(f.name)}">remove</button>` : ''}</span></div>
        <details class="preview"><summary class="small muted">columns and sample rows</summary><pre>${esc(f.preview)}</pre></details></div>`,
      )
      .join('')}
    ${ex.uploads ? `<label class="upload">⬆ Upload your own .xlsx or .csv (5 MB, no customer personal data)<input type="file" id="upload" accept=".xlsx,.csv" hidden></label>` : ''}
    <p class="muted tiny">The model is told the file names, columns and a few sample rows — not the whole file.</p>
  </details>`;
}

function dbBlock(d: any): string {
  const l = d.db.limits;
  return `<details open class="files db-block"><summary>Your schema <span class="muted small">${esc(d.db.schema)}</span></summary>
      <div id="db-list" class="muted small">Loading…</div>
      <div class="row-start"><button class="btn ghost small" id="db-refresh">↻ Refresh</button><button class="btn ghost small" id="db-reset">Reset my schema</button></div>
      <p class="muted tiny">Limits: ${l.maxTables} tables · ${l.maxColumns} columns each · ${Number(l.maxRows).toLocaleString()} rows each · ${l.maxMb} MB · ${l.timeoutSeconds} s per run. A run that breaks a limit is rolled back.</p>
    </details>
    <details class="schema-shared"><summary>Tables you can use <span class="muted small">(dojo_shared, read-only)</span></summary><pre class="schema">${esc(d.db.shared)}</pre></details>`;
}

function dbList(objects: any[]): string {
  if (!objects.length) return '<p class="muted small">Empty. Your tables, views and functions appear here.</p>';
  const icon: Record<string, string> = { table: '▦', view: '◫', function: 'ƒ', index: '⌗', sequence: '#', type: 'T' };
  return objects
    .filter((o) => o.kind !== 'sequence')
    .map((o) => `<div class="db-obj"><span class="db-kind" title="${o.kind}">${icon[o.kind] ?? '·'}</span><b>${esc(o.name)}</b>${o.kind === 'table' ? ` <span class="muted small">${o.rows} rows</span>` : ''}${o.columns ? `<div class="muted tiny">${o.columns.map((c: any) => `${esc(c.name)} <i>${esc(c.type)}</i>`).join(', ')}</div>` : ''}</div>`)
    .join('');
}

async function refreshDb(): Promise<void> {
  if (!V?.d.db) return;
  const el = $('#db-list');
  try {
    const r = await api('GET', `/api/ex/${V.id}/db`);
    if (el) el.innerHTML = dbList(r.objects);
  } catch (e) {
    if (el) el.innerHTML = `<span class="err">${esc((e as Error).message)}</span>`;
  }
}

function wireDb(): void {
  if (!V?.d.db) return;
  void refreshDb();
  $('#db-refresh').onclick = () => void refreshDb();
  $('#db-reset').onclick = async () => {
    if (!confirm('Delete every table, view and function in your schema? Your progress is kept; the objects are gone for good.')) return;
    const r = await attempt(() => api('POST', `/api/ex/${V!.id}/db-reset`), 'Your schema is empty again.');
    if (r) $('#db-list').innerHTML = dbList(r.objects);
  };
}

function workspaceBlock(files: string[]): string {
  return `<details open class="files" id="ws-block"><summary>Agent workspace</summary><div id="ws-list">${wsList(files)}</div>
    <button class="btn ghost small" id="ws-reset">Reset workspace</button></details>`;
}

const wsList = (files: string[]): string =>
  files.length ? files.map((f) => `<div class="file-row"><span>📄 ${esc(f)}</span><a class="link" href="/api/ex/${V!.id}/file?kind=ws&name=${encodeURIComponent(f)}">download</a></div>`).join('') : '<p class="muted small">Empty. The agent writes its files here.</p>';

function wireFiles(): void {
  const up = $<HTMLInputElement>('#upload');
  if (up)
    up.onchange = async () => {
      const f = up.files?.[0];
      if (!f || !V) return;
      const res = await fetch(`/api/ex/${V.id}/upload?name=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { 'X-Dojo-CSRF': S.csrf, 'Content-Type': 'application/octet-stream' }, body: f });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) return toast(j.error || 'Upload failed.', true);
      toast(`Uploaded ${j.name}.`);
      void refreshFiles();
    };
  $$('[data-del]').forEach(
    (b) =>
      (b.onclick = async (e) => {
        e.preventDefault();
        await attempt(() => api('DELETE', `/api/ex/${V!.id}/upload?name=${encodeURIComponent(b.dataset.del!)}`));
        void refreshFiles();
      }),
  );
  const reset = $('#ws-reset');
  if (reset)
    reset.onclick = async () => {
      if (!confirm('Delete everything in the agent workspace and start fresh?')) return;
      const r = await attempt(() => api('POST', `/api/ex/${V!.id}/reset-workspace`));
      if (r) $('#ws-list').innerHTML = wsList(r.workspace);
    };
}

async function refreshFiles(): Promise<void> {
  if (!V) return;
  const d = await api('GET', `/api/ex/${V.id}`);
  V.d.files = d.files;
  const block = $('details.files');
  if (block) block.outerHTML = filesBlock(V.d);
  wireFiles();
}

function updateLeft(): void {
  if (!V) return;
  const b = V.d.budget;
  const runs = V.d.exercise.kind === 'agent' ? b.agentRunsLeft : b.runsLeft;
  $('#left').textContent = `${b.coachLeft} coach checks · ${runs} runs left today`;
  setFuel(b);
}

function setBusy(on: boolean, label?: string): void {
  if (!V) return;
  V.busy = on;
  const run = $<HTMLButtonElement>('#run-btn');
  const coach = $<HTMLButtonElement>('#coach-btn');
  if (!run) return;
  coach.disabled = on;
  run.disabled = false;
  run.textContent = on ? '■ Stop' : '▶ Run';
  run.classList.toggle('danger', on);
  if (label) coach.textContent = label;
  else coach.textContent = '🎯 Ask the coach';
}

const promptText = (): string => $<HTMLTextAreaElement>('#prompt').value.trim();
const rulesText = (): string | undefined => $<HTMLTextAreaElement>('#rules')?.value;
const onExists = (): string => $<HTMLInputElement>('input[name=onExists]:checked')?.value ?? 'suffix';

/** Runs a script the server handed to the browser (Pyodide), then reports the result back. */
async function browserPython(v: View, e: any): Promise<void> {
  const status = (t: string) => {
    const el = $('#run-status');
    if (el && V === v) el.innerHTML = `<span class="dot-pulse"></span> 🐍 ${esc(t)}`;
  };
  status('Fetching the input files…');
  const files = await Promise.all(
    (e.inputs ?? []).map(async (f: any) => ({ name: f.name, data: await (await fetch(`/api/ex/${v.id}/file?kind=${f.kind}&name=${encodeURIComponent(f.name)}`, { credentials: 'same-origin' })).arrayBuffer() })),
  );
  const r = await runPython(e.script, files, status, 60);
  const payload = { output: r.output, exitCode: r.exitCode, timedOut: r.timedOut, files: r.files.map((f) => ({ name: f.name, b64: b64(f.data) })) };
  if (e.agent) {
    await api('POST', `/api/ex/${v.id}/agent-python`, { id: e.id, ...payload }).catch((err) => toast((err as Error).message, true));
    return;
  }
  const res = await api('POST', `/api/ex/${v.id}/python-result`, { run: e.run, ...payload });
  if (V !== v) return;
  v.d.state = res.state;
  v.d.outputs = res.outputs;
  v.tab = 'output';
  renderResult();
  renderVerify();
}

// ───────────── coach ─────────────

async function doCoach(): Promise<void> {
  if (!V || V.busy) return;
  const prompt = promptText();
  if (!prompt) return toast('Write your prompt first.', true);
  setBusy(true, '🎯 Coaching…');
  $<HTMLButtonElement>('#run-btn').disabled = true;
  const box = $('#coach');
  box.hidden = false;
  box.innerHTML = '<div class="thinking"><span></span><span></span><span></span> The coach is reading your prompt…</div>';
  try {
    const r = await api('POST', `/api/ex/${V.id}/coach`, { prompt, rules: rulesText() });
    V.d.budget = r.budget;
    renderCoach({ ...r.coach, prompt });
    updateLeft();
  } catch (e) {
    box.innerHTML = `<div class="err">${esc((e as Error).message)}</div>`;
  } finally {
    setBusy(false);
  }
}

const RESTATED = '🪞 Your prompt mostly repeats the mission. The mission says what you need; the prompt should add something of your own — more about the reader, an example, a structure, or how the AI should check its work.';

function renderCoach(c: any): void {
  const box = $('#coach');
  if (!box) return;
  box.hidden = false;
  const tone = c.score >= 80 ? 'good' : c.score >= 55 ? 'ok' : 'low';
  const stale = c.prompt && c.prompt !== promptText();
  box.innerHTML = `<div class="card-head"><h2>Coach</h2>${stale ? '<span class="muted small">for an earlier version of your prompt</span>' : ''}</div>
    <div class="coach">
      <div class="score ${tone}" style="--p:${c.score}"><b>${c.score}</b><small>/100</small></div>
      <div class="coach-body">${c.restated ? `<p class="note">${RESTATED}</p>` : ''}<p class="verdict">${esc(c.verdict)}</p>
        ${c.parts?.length ? rubricHtml(c.parts) : ''}
        <div class="coach-cols">
          ${!c.parts?.length && c.strengths?.length ? `<div><h4>✅ Strong</h4><ul>${c.strengths.map((s: string) => `<li>${esc(s)}</li>`).join('')}</ul></div>` : ''}
          ${!c.parts?.length && c.gaps?.length ? `<div><h4>🧩 Missing</h4><ul>${c.gaps.map((s: string) => `<li>${esc(s)}</li>`).join('')}</ul></div>` : ''}
          ${c.suggestions?.length ? `<div><h4>👉 Try next</h4><ul>${c.suggestions.map((s: string) => `<li>${esc(s)}</li>`).join('')}</ul></div>` : ''}
        </div>
      </div>
    </div>`;
}

/** The five parts every prompt is scored on, the same in every exercise. */
function rubricHtml(parts: Array<{ key: string; score: number; note: string }>): string {
  return `<ul class="rubric" title="Every prompt is scored on the same five parts, 20 points each">${RUBRIC.map((r) => {
    const p = parts.find((x) => x.key === r.key);
    const n = p?.score ?? 0;
    return `<li class="${n >= PART_MAX ? 'full' : n > 0 ? 'half' : 'none'}"><span class="r-label" title="${esc(r.ask)}">${r.icon} ${esc(r.label)}</span><span class="r-bar"><i style="width:${(n / PART_MAX) * 100}%"></i></span><b>${n}</b><span class="r-note">${esc(p?.note ?? '')}</span></li>`;
  }).join('')}</ul>`;
}

// ───────────── run ─────────────

async function doRun(): Promise<void> {
  if (!V) return;
  if (V.busy) {
    V.abort?.abort();
    return;
  }
  const prompt = promptText();
  if (!prompt) return toast('Write your prompt first.', true);
  const v = V;
  v.abort = new AbortController();
  v.live = '';
  v.steps = [];
  v.consoleLines = [];
  v.tab = '';
  setBusy(true);
  const box = $('#result');
  box.hidden = false;
  $('#verify').hidden = true;
  box.innerHTML = `<div class="card-head"><h2>Result</h2><span class="muted small" id="run-status"><span class="dot-pulse"></span> Starting…</span></div>
    ${v.d.exercise.kind === 'agent' ? '<ol class="steps" id="steps"></ol>' : ''}<div id="live" class="live ${v.d.exercise.kind === 'text' ? 'md' : 'code'}"></div>`;
  let gotResult = false;
  try {
    await streamApi(
      `/api/ex/${v.id}/run`,
      { prompt, rules: rulesText(), onExists: onExists() },
      (e) => {
        if (V !== v) return;
        if (e.t === 'status') $('#run-status').innerHTML = `<span class="dot-pulse"></span> ${esc(e.text)}`;
        else if (e.t === 'delta') {
          v.live += e.text;
          const live = $('#live');
          if (v.d.exercise.kind === 'text') live.innerHTML = md(v.live);
          else live.textContent = v.live.slice(-6000);
          live.scrollTop = live.scrollHeight;
        } else if (e.t === 'notice') toast(e.text, true);
        else if (e.t === 'python') {
          // Agent: the server waits for this result, so run it now. Python exercise: after the stream.
          if (e.agent) void browserPython(v, e);
          else v.pendingPy = e;
        }
        else if (e.t === 'step') {
          if (e.status === 'running') v.steps.push({ tool: e.tool, args: e.args, status: 'running' });
          else {
            const s = [...v.steps].reverse().find((x) => x.tool === e.tool && x.status === 'running');
            if (s) Object.assign(s, { status: 'done', summary: e.summary, ok: e.ok });
          }
          renderSteps();
        } else if (e.t === 'error') {
          $('#run-status').textContent = '';
          $('#live').insertAdjacentHTML('afterend', `<div class="err">${esc(e.message)}</div>`);
        } else if (e.t === 'result') {
          gotResult = true;
          v.d.state = e.state;
          v.d.budget = e.budget;
          if (e.workspace) {
            v.d.workspace = e.workspace;
            const wl = $('#ws-list');
            if (wl) wl.innerHTML = wsList(e.workspace);
          }
          if (v.d.exercise.kind === 'python') v.d.outputs = e.outputs ?? [];
          renderResult();
          renderVerify();
          updateBadge();
          if (e.passedNow) celebrate(e.state.stars);
        }
      },
      v.abort.signal,
    );
  } catch (e) {
    if ((e as Error).name !== 'AbortError') {
      $('#run-status') && ($('#run-status').textContent = '');
      $('#live')?.insertAdjacentHTML('afterend', `<div class="err">${esc((e as Error).message)}</div>`);
    } else toast('Stopped.');
  } finally {
    if (V === v && v.pendingPy && !v.abort.signal.aborted) {
      const job = v.pendingPy;
      v.pendingPy = undefined;
      v.abort.signal.addEventListener('abort', stopPython, { once: true });
      try {
        await browserPython(v, job);
      } catch (err) {
        toast((err as Error).message, true);
      }
    }
    if (V === v) {
      setBusy(false);
      updateLeft();
      if (v.d.db) void refreshDb();
      if (!gotResult) {
        const s = $('#run-status');
        if (s && s.textContent?.includes('…')) s.textContent = '';
      }
    }
  }
}

function renderSteps(): void {
  const el = $('#steps');
  if (!el || !V) return;
  const icon: Record<string, string> = { list_files: '📂', read_file: '📖', write_file: '✏️', query_org: '☁️', run_sql: '🐘', run_python: '🐍', finish: '🏁' };
  el.innerHTML = V.steps
    .map((s) => `<li class="${s.status} ${s.ok === false ? 'bad' : ''}"><span>${icon[s.tool] ?? '🔧'}</span><b>${esc(s.tool.replace('_', ' '))}</b> <span class="muted">${esc(s.summary ?? (s.args?.path || s.args?.soql || String(s.args?.sql ?? '').replace(/\s+/g, ' ').slice(0, 120) || '…'))}</span></li>`)
    .join('');
}

function tabsFor(kind: string, last: any): Array<[string, string]> {
  if (kind === 'text') return [['answer', 'Answer']];
  if (kind === 'page' || kind === 'crm') return [['preview', 'Preview'], ['code', 'Code'], ['console', 'Console'], ['notes', 'AI notes']];
  if (kind === 'python') return [['output', 'Output'], ['code', 'Script'], ['files', 'Files']];
  if (kind === 'sql') return [['results', 'Results'], ['code', 'SQL'], ['schema', 'Your schema'], ['notes', 'AI notes']];
  return [...(last.playable ? ([['preview', 'Preview']] as Array<[string, string]>) : []), ['steps', 'Steps'], ['summary', 'Summary'], ['files', 'Files'], ...(last.playable ? ([['console', 'Console']] as Array<[string, string]>) : [])];
}

function renderResult(): void {
  if (!V) return;
  const last = V.d.state.last;
  const box = $('#result');
  if (!last || !box) return;
  box.hidden = false;
  const kind = V.d.exercise.kind;
  const tabs = tabsFor(kind, last);
  if (!V.tab || !tabs.some(([k]) => k === V!.tab)) V.tab = tabs[0][0];
  box.innerHTML = `<div class="card-head"><h2>Result</h2><span class="muted small">run ${V.d.state.runs} · ${new Date(last.at).toLocaleTimeString()}</span></div>
    <div class="tabs">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${V!.tab === k ? 'on' : ''}">${l}${k === 'console' ? ` <span class="badge" id="console-badge">${V!.consoleLines.length || ''}</span>` : ''}</button>`).join('')}</div>
    <div class="tab-body" id="tab-body"></div>`;
  $$('[data-tab]', box).forEach((b) => (b.onclick = () => ((V!.tab = b.dataset.tab!), renderResult())));
  const body = $('#tab-body');
  const t = V.tab;
  if (t === 'answer') body.innerHTML = `<div class="md answer">${md(last.answer ?? '')}</div><div class="row-end"><button class="btn ghost small" id="copy-ans">Copy answer</button></div>`;
  else if (t === 'preview')
    body.innerHTML = `<div class="frame-wrap"><iframe id="play" src="/play/${V.id}?v=${encodeURIComponent(last.run)}" title="Your page"></iframe></div>
      <div class="row-end"><span class="muted tiny">Runs sandboxed: no network, no storage.${kind !== 'page' ? ' CRM calls go through the course bridge.' : ''}</span><button class="btn ghost small" id="reload">↻ Reload</button><button class="btn ghost small" id="full">⛶ Full screen</button></div>`;
  else if (t === 'code') body.innerHTML = `<pre class="code-view">${esc(last.code ?? '(no code found in the reply)')}</pre><div class="row-end">${last.code ? `<a class="btn ghost small" href="/api/ex/${V.id}/file?kind=${kind === 'python' ? 'script' : kind === 'sql' ? 'sql' : 'page'}">Download</a>` : ''}</div>`;
  else if (t === 'results') body.innerHTML = sqlResults(last);
  else if (t === 'schema') body.innerHTML = last.db ? `<pre class="console">${esc(last.db)}</pre>` : '<p class="muted">Your schema was empty after this run.</p>';
  else if (t === 'console') body.innerHTML = `<pre class="console" id="console">${esc(V.consoleLines.join('\n') || 'Bridge calls and page errors appear here.')}</pre>`;
  else if (t === 'notes' || t === 'summary') body.innerHTML = `<div class="md">${md(t === 'notes' ? (last.answer ?? '').replace(/```[\s\S]*?(```|$)/g, '*(code — see the Code tab)*') : last.answer ?? '')}</div>`;
  else if (t === 'output') body.innerHTML = last.browserPython && !V.busy ? `<p class="muted">The script has not run yet (the page was left during the run). Run again to execute it in your browser.</p>` : `<pre class="console">${esc(last.output ?? '')}</pre>${V.d.python === 'browser' ? '<p class="muted tiny">Ran in your browser (Python via WebAssembly) — nothing runs on the server, and the script has no network access.</p>' : ''}`;
  else if (t === 'steps') {
    body.innerHTML = '<ol class="steps" id="steps"></ol>';
    renderSteps();
  } else if (t === 'files') {
    const files: string[] = kind === 'python' ? (V.d.outputs?.length ? V.d.outputs : (last.files ?? [])) : (last.files ?? []);
    body.innerHTML = files.length
      ? `<div class="file-list">${files.map((f) => `<div class="file-row"><span>📄 ${esc(f)}</span><a class="link" href="/api/ex/${V!.id}/file?kind=${kind === 'python' ? 'out' : 'ws'}&name=${encodeURIComponent(f)}">download</a></div>`).join('')}</div>`
      : '<p class="muted">No files were produced.</p>';
    if (kind === 'python' && last.code) body.innerHTML += `<div class="row-end"><a class="btn ghost small" href="/api/ex/${V.id}/file?kind=script">Download script</a></div>`;
  }
  const ca = $('#copy-ans');
  if (ca) ca.onclick = () => void navigator.clipboard?.writeText(last.answer ?? '').then(() => toast('Copied.'));
  const rl = $('#reload');
  if (rl) rl.onclick = () => ((V!.consoleLines = []), renderResult());
  const full = $('#full');
  if (full) full.onclick = () => void $('.frame-wrap')?.requestFullscreen?.();
}

function sqlResults(last: any): string {
  const r = last.sql;
  if (!r) return `<pre class="console">${esc(last.output ?? 'No SQL ran.')}</pre>`;
  const notes: string[] = [];
  for (const x of r.renamed ?? []) notes.push(`<div class="note">ℹ <b>${esc(x.from)}</b> already existed, so this run created <b>${esc(x.to)}</b>. Choose “replace mine” above to overwrite instead.</div>`);
  if (r.replaced?.length) notes.push(`<div class="note">ℹ Replaced ${r.replaced.map(esc).join(', ')}.</div>`);
  if (r.error) notes.push(`<div class="err">✗ ${r.error.line ? `Line ${r.error.line}: ` : ''}${esc(r.error.message)}</div>`);
  for (const l of r.limitErrors ?? []) notes.push(`<div class="err">⛔ ${esc(l)}</div>`);
  notes.push(r.committed ? '<div class="ok-note">✓ Saved in your schema.</div>' : r.statements.length ? '<div class="note">Nothing was saved — the whole run was rolled back.</div>' : '');
  const blocks = r.statements.map((st: any) => {
    const head = `<div class="stmt-head"><code>${esc(st.sql.replace(/\s+/g, ' ').slice(0, 110))}${st.sql.length > 110 ? '…' : ''}</code><span class="muted small">${esc(st.command)}${st.rowCount !== null && st.rowCount !== undefined ? ` · ${st.rowCount} row${st.rowCount === 1 ? '' : 's'}` : ''} · ${st.ms} ms</span></div>`;
    if (!st.fields) return `<div class="stmt">${head}</div>`;
    const rows = (st.rows ?? []).slice(0, 100);
    const plan = st.command === 'EXPLAIN';
    const table = plan
      ? `<pre class="console">${esc(rows.map((x: any[]) => x[0]).join('\n'))}</pre>`
      : `<div class="table-scroll"><table class="table compact result"><thead><tr>${st.fields.map((f: string) => `<th>${esc(f)}</th>`).join('')}</tr></thead><tbody>${rows.map((row: any[]) => `<tr>${row.map((v) => `<td>${v === null ? '<span class="muted">NULL</span>' : esc(typeof v === 'object' ? JSON.stringify(v) : v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${(st.rows?.length ?? 0) > 100 || st.truncated ? `<p class="muted tiny">Showing ${rows.length} of ${st.rowCount} rows.</p>` : ''}`;
    return `<div class="stmt">${head}${table}</div>`;
  });
  return `${notes.join('')}${blocks.join('')}`;
}

function renderVerify(): void {
  if (!V) return;
  const last = V.d.state.last;
  const box = $('#verify');
  if (!last || !box) return;
  box.hidden = false;
  const ex = V.d.exercise;
  const passed = V.d.state.status === 'passed';
  const checks = (last.checks as Array<{ label: string; ok: boolean }>).map((c) => {
    // Bridge checks can turn green while the learner uses the page.
    const def = ex.checks?.find((d: any) => d.label === c.label);
    if (def?.on === 'bridge') return { ...c, ok: !!def.re && new RegExp(def.re, 'i').test(last.bridge.join('\n')) };
    return c;
  });
  const checkList = checks.length ? `<ul class="checks">${checks.map((c) => `<li class="${c.ok ? 'ok' : 'no'}">${c.ok ? '✓' : '○'} ${esc(c.label)}</li>`).join('')}</ul>` : '';
  if (ex.kind === 'text') {
    const j = last.judge;
    box.innerHTML = `<div class="card-head"><h2>Check</h2>${j ? `<span class="verdict-chip ${j.pass && checks.every((c) => c.ok) ? 'pass' : 'fail'}">${j.pass && checks.every((c) => c.ok) ? 'Passed' : 'Not yet'} · ${j.score}/100</span>` : ''}</div>
      ${j ? `${j.restated ? `<p class="note">${RESTATED}</p>` : ''}<p>${esc(j.feedback)}</p>${j.criteria?.length ? `<ul class="checks">${j.criteria.map((c: any) => `<li class="${c.met ? 'ok' : 'no'}">${c.met ? '✓' : '○'} ${esc(c.label)}</li>`).join('')}</ul>` : ''}` : ''}
      ${checkList ? `<h4>Automatic checks</h4>${checkList}` : ''}
      ${passed ? `<div class="pass-row">${stars(V.d.state.stars)} Mission passed. ${V.d.nav.next ? `<a class="btn primary" href="#/ex/${V.d.nav.next}">Next mission →</a>` : ''}</div>` : '<p class="muted small">Improve the prompt — not the answer — and run again. Fewer runs earn more stars.</p>'}`;
    return;
  }
  const list: string[] = ex.checklist ?? [];
  box.innerHTML = `<div class="card-head"><h2>Test it, then submit</h2>${passed ? `<span class="verdict-chip pass">Passed</span>` : ''}</div>
    ${checkList ? `<h4>Automatic checks</h4>${checkList}` : ''}
    ${list.length ? `<h4>Your checks</h4><div class="ticks">${list.map((c, i) => `<label><input type="checkbox" data-tick="${i}" ${passed ? 'checked' : ''}> ${esc(c)}</label>`).join('')}</div>` : ''}
    ${
      passed
        ? `<div class="pass-row">${stars(V.d.state.stars)} Mission passed. ${V.d.nav.next ? `<a class="btn primary" href="#/ex/${V.d.nav.next}">Next mission →</a>` : ''}</div>`
        : `<div class="row-end"><span class="muted small">${ex.kind === 'crm' || (ex.kind === 'agent' && last.playable) ? 'Use the page in the Preview tab: its real queries, exports and e-mails count.' : ''}</span><button class="btn primary" id="submit">Submit</button></div><div id="submit-msg"></div>`
    }`;
  const sub = $('#submit');
  if (sub)
    sub.onclick = async () => {
      const ticks = $$<HTMLInputElement>('[data-tick]').map((x) => x.checked);
      const r = await attempt(() => api('POST', `/api/ex/${V!.id}/complete`, { checklist: ticks }));
      if (!r || !V) return;
      if (!r.passed) {
        const parts = [...(r.missing ?? []).map((m: string) => `Automatic check not met: ${m}`), ...(r.unticked?.length ? [`Tick your ${r.unticked.length} remaining check${r.unticked.length > 1 ? 's' : ''} after testing.`] : [])];
        $('#submit-msg').innerHTML = `<div class="err">${parts.map(esc).join('<br>')}</div>`;
        return;
      }
      V.d.state = r.state;
      renderVerify();
      updateBadge();
      if (r.passedNow) celebrate(r.state.stars);
    };
}

function updateBadge(): void {
  if (!V) return;
  const st = V.d.state;
  const b = $('#status-badge');
  if (b) b.innerHTML = st.status === 'passed' ? `<span class="passed-badge">Passed ${stars(st.stars)}</span>` : '';
}

function celebrate(n: number): void {
  const next = V?.d.nav.next;
  const el = document.createElement('div');
  el.className = 'celebrate';
  const bits = Array.from({ length: 36 }, (_, i) => `<i style="--x:${Math.round(Math.random() * 100)}vw;--d:${(Math.random() * 0.8 + 0.6).toFixed(2)}s;--h:${(i * 37) % 360}"></i>`).join('');
  el.innerHTML = `${bits}<div class="celebrate-card card"><div class="big-stars">${stars(n)}</div><h2>Mission passed!</h2><p class="muted">${n === 3 ? 'Within two runs — that is a sharp prompt.' : n === 2 ? 'Nicely done. Try for three stars next time.' : 'Done. Next time, ask the coach before you run.'}</p>
    <div class="row-center">${next ? `<a class="btn primary" href="#/ex/${next}">Next mission →</a>` : ''}<button class="btn ghost" id="cel-close">Stay here</button></div></div>`;
  document.body.append(el);
  const close = () => el.remove();
  $('#cel-close', el).onclick = close;
  el.onclick = (e) => {
    if (e.target === el || (e.target as HTMLElement).tagName === 'A') close();
  };
}
