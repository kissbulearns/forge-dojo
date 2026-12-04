import { $, $$, ago, api, attempt, esc, fmtNum, fmtUsd, kindOf, S, toast, TRACK_CHIP } from './core';

const TABS: Array<[string, string]> = [
  ['overview', 'Overview'],
  ['learners', 'Learners'],
  ['exercises', 'Course'],
  ['settings', 'Settings & budget'],
];

export async function renderAdmin(view: HTMLElement, tab = 'overview'): Promise<void> {
  const sub = tab.startsWith('learner:') || tab.startsWith('edit:') || tab === 'new' || tab.startsWith('new:');
  if (!TABS.some(([k]) => k === tab) && !sub) tab = 'overview';
  view.innerHTML = `<div class="admin-head"><h1>Admin</h1><div class="tabs pills">${TABS.map(([k, l]) => `<a href="#/admin/${k}" class="${tab === k || (k === 'learners' && tab.startsWith('learner:')) || (k === 'exercises' && (tab.startsWith('edit:') || tab.startsWith('new'))) ? 'on' : ''}">${l}</a>`).join('')}</div></div><div id="admin-body"><div class="loading">Loading…</div></div>`;
  const body = $('#admin-body');
  if (tab === 'overview') await overview(body);
  else if (tab === 'learners') await learners(body);
  else if (tab.startsWith('learner:')) await learner(body, decodeURIComponent(tab.slice(8)));
  else if (tab === 'exercises') await exercises(body);
  else if (tab.startsWith('edit:')) await editor(body, decodeURIComponent(tab.slice(5)));
  else if (tab.startsWith('new')) await editor(body, undefined, tab.startsWith('new:') ? decodeURIComponent(tab.slice(4)) : undefined);
  else await settings(body);
}

const meter = (used: number, cap: number): string => {
  const p = Math.min(100, Math.round((used / Math.max(cap, 0.0001)) * 100));
  return `<span class="bar ${p >= 90 ? 'hot' : p >= 70 ? 'warm' : ''}"><i style="width:${p}%"></i></span>`;
};

async function overview(body: HTMLElement): Promise<void> {
  const o = await api('GET', '/api/admin/overview');
  const max = Math.max(0.01, ...o.byDay.map(([, c]: [string, number]) => c));
  body.innerHTML = `
  ${o.config.demo ? '<div class="banner info">Demo mode: spend is calculated from example rates, not your Azure prices.</div>' : ''}
  ${!o.priced ? '<div class="banner warn">Pricing is not set in dojo.config.json, so spend shows $0 and only the token caps protect the budget. Enter your Azure rates under "pricing".</div>' : ''}
  ${!o.ai.ready ? `<div class="banner warn">AI connection: ${esc(o.ai.detail)}</div>` : ''}
  <div class="kpi-grid">
    <div class="card kpi"><span>Spend today</span><b>${fmtUsd(o.today.cost)}</b>${meter(o.today.cost, o.caps.dailyUsd)}<small>cap ${fmtUsd(o.caps.dailyUsd)} · ${fmtNum(o.today.tokens)} tokens · ${o.today.calls} calls</small></div>
    <div class="card kpi"><span>Spend this month</span><b>${fmtUsd(o.month.cost)}</b>${meter(o.month.cost, o.caps.monthlyUsd)}<small>cap ${fmtUsd(o.caps.monthlyUsd)} · ${fmtNum(o.month.tokens)} tokens</small></div>
    <div class="card kpi"><span>Learners</span><b>${o.learners}</b><small>${o.activeToday} active today · ${o.started} have passed a mission</small></div>
    <div class="card kpi"><span>AI</span><b>${o.settings.paused ? '⏸ Paused' : o.ai.ready ? '● On' : '○ Not set up'}</b><button class="btn small ${o.settings.paused ? 'primary' : 'danger'}" id="pause">${o.settings.paused ? 'Resume AI' : 'Pause AI now'}</button><small>${esc(o.ai.detail)}</small></div>
  </div>
  <div class="two">
    <section class="card"><h3>Spend per day this month</h3>
      ${o.byDay.length ? `<div class="spark">${o.byDay.map(([d, c]: [string, number]) => `<span title="${d}: ${fmtUsd(c)}" style="height:${Math.max(3, Math.round((c / max) * 100))}%"></span>`).join('')}</div><div class="spark-axis"><span>${o.byDay[0][0]}</span><span>${o.byDay[o.byDay.length - 1][0]}</span></div>` : '<p class="muted">No AI calls yet this month.</p>'}
      <h3>Passes per level</h3><div class="hbars">${[1, 2, 3, 4, 5].map((l) => `<div><span>Level ${l}</span><span class="bar"><i style="width:${Math.min(100, (o.passesByLevel[l] / Math.max(1, o.learners * 10)) * 100)}%"></i></span><b>${o.passesByLevel[l]}</b></div>`).join('')}</div>
    </section>
    <section class="card"><h3>Top learners by tokens (month)</h3>
      <table class="table compact"><tbody>${o.byUser.map((u: any) => `<tr><td><a href="#/admin/learner:${encodeURIComponent(u.id)}">${esc(u.name)}</a></td><td>${fmtNum(u.tokens)}</td><td>${fmtUsd(u.cost)}</td><td class="muted">${u.calls} calls</td></tr>`).join('') || '<tr><td class="muted">None yet.</td></tr>'}</tbody></table>
      <h3>Top exercises by tokens (month)</h3>
      <table class="table compact"><tbody>${o.byExercise.map((u: any) => `<tr><td>${esc(u.id)}</td><td>${fmtNum(u.tokens)}</td><td>${fmtUsd(u.cost)}</td><td class="muted">${u.calls} calls</td></tr>`).join('') || '<tr><td class="muted">None yet.</td></tr>'}</tbody></table>
    </section>
  </div>
  <section class="card"><h3>Setup</h3><div class="facts">
    <span>Mode</span><b>${o.config.demo ? 'Demo' : 'Live'}</b>
    <span>Sign-in</span><b>${o.config.auth === 'windows' ? `Windows (${esc(o.config.domain)})` : 'Local accounts'}</b>
    <span>CRM data</span><b>${esc(o.config.crm)}</b>
    <span>E-mail</span><b>${o.config.demo ? 'demo outbox folder' : o.config.smtp ? esc(o.config.smtp) : 'not configured (outbox folder)'}</b>
    <span>Python</span><b>${o.config.python === 'server' ? 'runs on the server' : o.config.python === 'browser' ? "runs in each learner's browser (Pyodide)" : 'off (learners download scripts)'}</b>
    <span>PostgreSQL</span><b>${o.postgres.ok ? `${esc(o.postgres.detail)} · ${o.postgres.learners} learner schemas` : o.postgres.detail === 'not configured' ? 'not configured (track off)' : `⚠ ${esc(o.postgres.detail)}`}</b>
    <span>Tracks</span><b>${o.tracks.map((t: any) => `${t.icon} ${esc(t.title)}: ${t.effective}${!t.available ? ' (not set up)' : ''}`).join(' · ')}</b>
    <span>Transport</span><b>${o.config.tls ? 'HTTPS' : 'plain HTTP ⚠'}</b>
  </div></section>`;
  $('#pause').onclick = async () => {
    await attempt(() => api('POST', '/api/admin/settings', { paused: !o.settings.paused }), o.settings.paused ? 'AI resumed.' : 'AI paused for everyone.');
    S.flags.paused = !o.settings.paused;
    void overview(body);
  };
}

async function learners(body: HTMLElement): Promise<void> {
  const rows: any[] = await api('GET', '/api/admin/learners');
  rows.sort((a, b) => b.passed - a.passed || (b.lastSeen ?? '').localeCompare(a.lastSeen ?? ''));
  body.innerHTML = `
  ${S.flags.authMode === 'local' ? `<section class="card"><h3>Add a local account</h3><form id="add" class="inline-form">
    <input name="name" placeholder="user name" required pattern="[A-Za-z0-9._\-]{2,40}"><input name="displayName" placeholder="display name" required><input name="email" type="email" placeholder="e-mail">
    <input name="password" type="password" placeholder="password (10+)" required minlength="10" autocomplete="new-password"><select name="role"><option value="learner">learner</option><option value="admin">admin</option></select><button class="btn primary">Add</button></form></section>` : ''}
  <section class="card"><div class="card-head"><h3>${rows.length} learners</h3><input id="filter" placeholder="Filter by name…" class="filter"></div>
  <table class="table" id="lt"><thead><tr><th>Name</th><th>Tracks</th><th>Passed</th><th>Stars</th><th>Today</th><th>All-time tokens</th><th>Last seen</th><th></th></tr></thead><tbody>
  ${rows
    .map(
      (r) => `<tr data-name="${esc((r.name + ' ' + r.login).toLowerCase())}"><td><a href="#/admin/learner:${encodeURIComponent(r.id)}">${esc(r.name)}</a> ${r.role === 'admin' ? '<span class="chip">admin</span>' : ''}${r.disabled ? '<span class="chip bad">disabled</span>' : ''}<br><small class="muted">${esc(r.login)}</small></td>
      <td class="small">${r.tracks.map((t: string) => TRACK_CHIP[t]?.split(' ')[0] ?? t).join(' ') || '<span class="muted">core</span>'}</td><td>${r.passed}/${r.total}</td><td>${r.stars}</td><td>${fmtNum(r.today.tokensToday)} / ${fmtNum(r.today.tokenLimit)}</td><td>${fmtNum(r.usage.tokens)} · ${fmtUsd(r.usage.cost)}</td><td>${ago(r.lastSeen)}</td>
      <td><a class="link" href="#/admin/learner:${encodeURIComponent(r.id)}">open</a></td></tr>`,
    )
    .join('')}</tbody></table></section>`;
  const f = $<HTMLInputElement>('#filter');
  f.oninput = () => $$('#lt tbody tr').forEach((tr) => (tr.style.display = tr.dataset.name!.includes(f.value.toLowerCase()) ? '' : 'none'));
  const add = $<HTMLFormElement>('#add');
  if (add)
    add.onsubmit = async (e) => {
      e.preventDefault();
      const r = await attempt(() => api('POST', '/api/admin/local-users', Object.fromEntries(new FormData(add).entries())), 'Account added.');
      if (r) void learners(body);
    };
}

async function learner(body: HTMLElement, id: string): Promise<void> {
  const d = await api('GET', `/api/admin/learners/${encodeURIComponent(id)}`);
  const p = d.profile;
  const prog = Object.entries(d.progress as Record<string, any>).sort(([a], [b]) => a.localeCompare(b));
  body.innerHTML = `<a href="#/admin/learners" class="link">← all learners</a>
  <section class="card"><div class="card-head"><h2>${esc(p.displayName)}</h2><span class="muted">${esc(p.login)} · ${esc(p.email ?? 'no e-mail')} · last seen ${ago(p.lastSeen)} · tracks: ${d.tracks.map((t: string) => TRACK_CHIP[t] ?? t).join(', ') || 'core only'}</span></div>
    <div class="inline-form">
      <label>Role <select id="role"><option ${p.role === 'learner' ? 'selected' : ''}>learner</option><option ${p.role === 'admin' ? 'selected' : ''}>admin</option></select></label>
      <label>Daily token cap <input id="cap" type="number" min="0" step="10000" placeholder="default" value="${p.dailyTokens ?? ''}"></label>
      <button class="btn" id="save">Save</button>
      <span class="spacer"></span>
      <button class="btn ${p.disabled ? '' : 'danger'}" id="dis">${p.disabled ? 'Enable account' : 'Disable account'}</button>
      <button class="btn danger" id="reset">Reset progress</button>
    </div></section>
  <section class="card"><h3>Progress</h3>${prog.length ? `<table class="table compact"><thead><tr><th>Exercise</th><th>Status</th><th>Runs</th><th>Coach</th><th>Best</th><th>Last prompt</th></tr></thead><tbody>${prog.map(([ex, s]) => `<tr><td>${esc(ex)}</td><td>${s.status === 'passed' ? `✓ ${'★'.repeat(s.stars)}` : 'open'}</td><td>${s.runs}</td><td>${s.checks}</td><td>${s.bestScore ?? ''}</td><td class="clip" title="${esc(s.lastPrompt ?? '')}">${esc((s.lastPrompt ?? '').slice(0, 140))}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Not started.</p>'}</section>
  <section class="card"><h3>Recent attempts</h3><div class="attempts">${d.attempts
    .slice(0, 80)
    .map((a: any) => `<details><summary><span class="muted">${new Date(a.ts).toLocaleString()}</span> <b>${esc(a.ex)}</b> ${esc(a.type)}${a.score !== undefined ? ` · ${a.type === 'pass' ? `${a.score}★` : `score ${a.score}`}` : ''}${a.note ? ` · ${esc(a.note)}` : ''}</summary>${a.prompt ? `<pre>${esc(a.prompt)}</pre>` : ''}</details>`)
    .join('') || '<p class="muted">None.</p>'}</div></section>`;
  const post = (b: unknown, ok: string) => attempt(() => api('POST', `/api/admin/learners/${encodeURIComponent(id)}`, b), ok).then(() => learner(body, id));
  $('#save').onclick = () => void post({ role: $<HTMLSelectElement>('#role').value, dailyTokens: $<HTMLInputElement>('#cap').value }, 'Saved.');
  $('#dis').onclick = () => void post({ disabled: !p.disabled }, p.disabled ? 'Enabled.' : 'Disabled and signed out.');
  $('#reset').onclick = () => {
    if (confirm(`Reset all progress and files of ${p.displayName}, and empty their database schema? This cannot be undone.`)) void post({ reset: true }, 'Progress reset.');
  };
}


const KINDS: Array<[string, string]> = [
  ['text', 'Text answer'],
  ['page', 'Page or game'],
  ['crm', 'CRM page (reads the org)'],
  ['python', 'Python on workbooks'],
  ['sql', 'SQL (PostgreSQL track)'],
  ['agent', 'Agent'],
];
const TRACK_OPTS: Array<[string, string]> = [
  ['core', 'Core (everyone)'],
  ['salesforce', 'Salesforce / CRM'],
  ['excel', 'Excel and Python'],
  ['postgres', 'PostgreSQL'],
];

function pickFile(accept: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return resolve(undefined);
      if (f.size > 20_000_000) {
        toast('That file is over 20 MB.', true);
        return resolve(undefined);
      }
      void f.text().then(resolve);
    };
    input.click();
  });
}

function saveJson(name: string, value: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function parseJsonText(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    toast(`${what} is not valid JSON.`, true);
    return undefined;
  }
}

async function exercises(body: HTMLElement): Promise<void> {
  const c = await api('GET', '/api/admin/course');
  const p = c.practice;
  const changed = c.exercises.filter((e: any) => e.edited || !e.builtin).length;
  body.innerHTML = `
  <div class="two">
  <section class="card"><h3>Your team and system</h3>
    <p class="muted small">Tells the coach and the model what kind of work this is, so feedback and answers fit your CRM. Example: "Support for our CRM built on Salesforce. We use custom objects for work orders and engineers, not leads or opportunities." Leave empty for the built-in wording.</p>
    <label>Description<textarea id="domain" rows="4" maxlength="2000" placeholder="${esc(c.defaultDomain)}">${esc(c.domain)}</textarea></label>
    <div class="caps">${c.tracks.map((t: any) => `<label>Name of the ${esc(t.defaultTitle)} track<input data-tt="${t.id}" maxlength="60" value="${t.title === t.defaultTitle ? '' : esc(t.title)}" placeholder="${esc(t.defaultTitle)}"></label>`).join('')}</div>
    <button class="btn primary" id="save-meta">Save</button>
  </section>
  <section class="card"><h3>Practice data for CRM missions</h3>
    <p class="muted small">CRM pages, SOQL missions and agents query a practice org. Upload your own objects with <b>made-up</b> rows (a JSON file), and they query those instead of the Sales Cloud sample. The file stays in the server's data folder.</p>
    ${p.error ? `<div class="banner warn">${esc(p.error)}</div>` : ''}
    <p>${p.custom ? `<b>Your data</b>${p.summary.description ? ` — ${esc(p.summary.description)}` : ''}<br><span class="small">${p.summary.objects.map((o: any) => `${esc(o.name)} (${o.fields} fields, ${o.rows} rows)`).join(' · ')}</span>` : '<b>Built-in sample</b> <span class="muted small">(Account, Contact, Opportunity, Case, Lead, User)</span>'}</p>
    ${!p.used ? '<p class="muted small">This server reads a real training org, so this file is used only to describe your objects to the model.</p>' : ''}
    <div class="inline-form">
      <button class="btn" id="pd-template">Download example</button>
      ${p.custom ? '<button class="btn" id="pd-current">Download current</button>' : ''}
      <button class="btn primary" id="pd-upload">Upload file…</button>
      ${p.custom ? '<button class="btn danger" id="pd-remove">Use the built-in sample</button>' : ''}
    </div>
  </section></div>
  <section class="card"><div class="card-head"><h3>Exercises <span class="muted small">${c.exercises.length} · ${changed} edited or added${c.updatedAt ? ` · last change ${ago(c.updatedAt)} by ${esc(c.updatedBy ?? '')}` : ''}</span></h3>
    <div class="inline-form"><button class="btn" id="pack-export">Export course pack</button><button class="btn" id="pack-import">Import…</button><a class="btn primary" href="#/admin/new">+ New exercise</a></div></div>
    <p class="muted small">Edit any mission, its "what good looks like" and hints — the coach and the judge use them. <b>Edit</b> keeps the original so you can go back. Untick to hide an exercise; hidden ones do not count toward level unlocking. Your edits live in the data folder, not in the code.</p>
    <input id="ex-filter" class="filter" placeholder="Filter…">
    <table class="table compact" id="ex-table"><thead><tr><th>On</th><th>#</th><th>Title</th><th>Track</th><th>Kind</th><th></th><th></th></tr></thead><tbody>
    ${c.exercises
      .map(
        (e: any) => `<tr data-name="${esc(`${e.id} ${e.title} ${e.track}`.toLowerCase())}"><td><input type="checkbox" data-ex="${e.id}" ${e.disabled ? '' : 'checked'}></td><td>${esc(e.id)}</td><td><a href="#/ex/${encodeURIComponent(e.id)}">${esc(e.title)}</a></td><td class="small">${TRACK_CHIP[e.track] ?? 'Core'}</td><td>${kindOf(e).icon} ${kindOf(e).label}</td>
        <td>${!e.builtin ? '<span class="chip good">yours</span>' : e.edited ? '<span class="chip">edited</span>' : ''}</td><td><a class="link" href="#/admin/edit:${encodeURIComponent(e.id)}">edit</a></td></tr>`,
      )
      .join('')}
    </tbody></table></section>`;

  const disabled = new Set<string>(c.exercises.filter((e: any) => e.disabled).map((e: any) => e.id));
  $$<HTMLInputElement>('[data-ex]').forEach(
    (cb) =>
      (cb.onchange = async () => {
        if (cb.checked) disabled.delete(cb.dataset.ex!);
        else disabled.add(cb.dataset.ex!);
        await attempt(() => api('POST', '/api/admin/settings', { disabled: [...disabled] }), cb.checked ? `${cb.dataset.ex} on.` : `${cb.dataset.ex} hidden.`);
      }),
  );
  const f = $<HTMLInputElement>('#ex-filter');
  f.oninput = () => $$('#ex-table tbody tr').forEach((tr) => (tr.style.display = tr.dataset.name!.includes(f.value.toLowerCase()) ? '' : 'none'));

  $('#save-meta').onclick = async () => {
    const tracks: Record<string, { title: string }> = {};
    $$<HTMLInputElement>('[data-tt]').forEach((i) => (tracks[i.dataset.tt!] = { title: i.value }));
    const ok = await attempt(() => api('POST', '/api/admin/course/meta', { domain: $<HTMLTextAreaElement>('#domain').value, tracks }), 'Saved. The coach and the model use it from the next call.');
    if (ok) location.reload();
  };
  $('#pd-template').onclick = async () => saveJson('practice-data-example.json', await api('GET', '/api/admin/course/practice?template=1'));
  const cur = $('#pd-current');
  if (cur) cur.onclick = async () => saveJson('practice-data.json', await api('GET', '/api/admin/course/practice'));
  $('#pd-upload').onclick = async () => {
    const text = await pickFile('.json,application/json');
    const data = text === undefined ? undefined : parseJsonText(text, 'The file');
    if (data === undefined) return;
    const r = await attempt(() => api('POST', '/api/admin/course/practice', data), 'Practice data loaded.');
    if (r) void exercises(body);
  };
  const rm = $('#pd-remove');
  if (rm)
    rm.onclick = async () => {
      if (!confirm('Go back to the built-in Sales Cloud sample? Your file is deleted from the server (download it first if you need it).')) return;
      await attempt(() => api('POST', '/api/admin/course/practice/remove'), 'Back to the built-in sample.');
      void exercises(body);
    };
  $('#pack-export').onclick = async () => saveJson(`course-pack-${new Date().toISOString().slice(0, 10)}.json`, await api('GET', '/api/admin/course/export'));
  $('#pack-import').onclick = async () => {
    const text = await pickFile('.json,application/json');
    const data = text === undefined ? undefined : parseJsonText(text, 'The file');
    if (data === undefined) return;
    if (!confirm('Replace all your edits and added exercises with this pack? Export the current pack first if you may need it.')) return;
    const r = await attempt(() => api('POST', '/api/admin/course/import', data));
    if (r) {
      toast(`Imported: ${r.edited} edited, ${r.added} added.`);
      void exercises(body);
    }
  };
}

const linesOf = (a?: string[]): string => (a ?? []).join('\n');

async function editor(body: HTMLElement, id?: string, copyFrom?: string): Promise<void> {
  const src = id ?? copyFrom;
  const d = src ? await api('GET', `/api/admin/course/ex/${encodeURIComponent(src)}`) : undefined;
  const isNew = !id;
  const e = d ? { ...d.exercise } : { id: '', level: 1, kind: 'text', track: 'core', title: '', skill: '', minutes: 10, mission: '', why: '', criteria: [], hints: [] };
  if (copyFrom) {
    e.id = '';
    e.title = `${e.title} (copy)`;
  }
  const builtin = !isNew && d?.builtin;
  body.innerHTML = `<a href="#/admin/exercises" class="link">← all exercises</a>
  <form class="card ex-editor" id="exf" novalidate>
    <div class="card-head"><h2>${isNew ? (copyFrom ? `New exercise (copy of ${esc(copyFrom)})` : 'New exercise') : `Edit ${esc(e.id)}`}</h2>
      <span class="muted small">${builtin ? (d.edited ? 'Built-in exercise, edited by you' : 'Built-in exercise') : isNew ? '' : 'Your exercise'}</span></div>
    <div class="ed-grid">
      <label>Id<input name="id" value="${esc(e.id)}" ${isNew ? 'required pattern="[A-Za-z0-9][A-Za-z0-9-]{0,23}" placeholder="e.g. 2-20 or crm-01"' : 'readonly'}></label>
      <label>Level<select name="level">${[1, 2, 3, 4, 5].map((l) => `<option ${e.level === l ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>Track<select name="track">${TRACK_OPTS.map(([k, l]) => `<option value="${k}" ${(e.track ?? 'core') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>Kind<select name="kind" ${builtin ? 'disabled title="The kind of a built-in exercise cannot change; copy it as a new exercise instead."' : ''}>${KINDS.map(([k, l]) => `<option value="${k}" ${e.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>Minutes<input name="minutes" type="number" min="1" max="180" value="${e.minutes}"></label>
    </div>
    <label>Title<input name="title" maxlength="80" required value="${esc(e.title)}"></label>
    <label>Skill it trains <small class="muted">a few words, e.g. "Name the reader"</small><input name="skill" maxlength="80" required value="${esc(e.skill)}"></label>
    <label>Mission <small class="muted">what to produce; Markdown, **bold** works</small><textarea name="mission" rows="4" maxlength="4000" required>${esc(e.mission)}</textarea></label>
    <label>Why it matters<textarea name="why" rows="2" maxlength="600">${esc(e.why)}</textarea></label>
    <div class="two">
      <label>What good looks like <small class="muted">one per line; the coach and the judge use these</small><textarea name="criteria" rows="5" required>${esc(linesOf(e.criteria))}</textarea></label>
      <label>Hints <small class="muted">one per line, revealed one at a time</small><textarea name="hints" rows="5">${esc(linesOf(e.hints))}</textarea></label>
    </div>
    <label>Checklist <small class="muted">things the learner confirms by hand before submitting (pages, Python, agents); one per line</small><textarea name="checklist" rows="3">${esc(linesOf(e.checklist))}</textarea></label>
    <label>Material <small class="muted">text, code or data shown on the page and given to the model (optional)</small><textarea name="material" rows="6" class="mono">${esc(e.material ?? '')}</textarea></label>
    <details class="advanced"><summary>Advanced: automatic checks, files, workspace</summary>
      <p class="muted small">Checks are regular expressions (case-insensitive) tested against: answer, prompt, code, files, bridge, output or db. Example: <code>[{"label": "Uses an analogy", "on": "answer", "re": "like a|imagine"}]</code></p>
      <label>Checks (JSON)<textarea name="checks" rows="6" class="mono">${esc(e.checks ? JSON.stringify(e.checks, null, 2) : '')}</textarea></label>
      <div class="two">
        <label>Sample workbooks <small class="muted">file names, one per line</small><textarea name="files" rows="2" class="mono">${esc(linesOf(e.files))}</textarea></label>
        <label>Agent workspace files (JSON: name → content)<textarea name="seed" rows="2" class="mono">${esc(e.seed ? JSON.stringify(e.seed, null, 2) : '')}</textarea></label>
      </div>
      <label class="switch"><input type="checkbox" name="uploads" ${e.uploads ? 'checked' : ''}><span></span> Learners may upload their own files</label>
      <label class="switch"><input type="checkbox" name="rules" ${e.rules ? 'checked' : ''}><span></span> Agent: show the standing-rules box</label>
    </details>
    <div class="inline-form ed-actions">
      <button class="btn primary" type="submit">${isNew ? 'Create' : 'Save'}</button>
      ${!isNew ? `<a class="btn" href="#/ex/${encodeURIComponent(e.id)}">Open as a learner</a><a class="btn" href="#/admin/new:${encodeURIComponent(e.id)}">Copy as new</a>` : ''}
      <span class="spacer"></span>
      ${builtin && d.edited ? '<button class="btn danger" type="button" id="revert">Back to the original</button>' : ''}
      ${!isNew && !builtin ? '<button class="btn danger" type="button" id="delete">Delete</button>' : ''}
    </div>
  </form>`;

  const form = $<HTMLFormElement>('#exf');
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const v = (n: string) => (form.elements.namedItem(n) as HTMLInputElement).value;
    const on = (n: string) => (form.elements.namedItem(n) as HTMLInputElement).checked;
    const json = (n: string, what: string): unknown => {
      const t = v(n).trim();
      if (!t) return null;
      const r = parseJsonText(t, what);
      if (r === undefined) throw new Error('bad json');
      return r;
    };
    let checks: unknown;
    let seed: unknown;
    try {
      checks = json('checks', 'Checks');
      seed = json('seed', 'Workspace files');
    } catch {
      return;
    }
    const exercise = {
      ...e,
      id: v('id').trim(),
      level: Number(v('level')),
      track: v('track'),
      kind: builtin ? e.kind : v('kind'),
      minutes: Number(v('minutes')),
      title: v('title'),
      skill: v('skill'),
      mission: v('mission'),
      why: v('why'),
      criteria: v('criteria'),
      hints: v('hints'),
      checklist: v('checklist'),
      material: v('material'),
      files: v('files'),
      checks,
      seed,
      uploads: on('uploads'),
      rules: on('rules'),
    };
    const r = await attempt(() => api('POST', '/api/admin/course/ex', { exercise, create: isNew }), isNew ? 'Exercise created.' : 'Saved.');
    if (r) location.hash = `#/admin/edit:${encodeURIComponent(r.exercise.id)}`;
    if (r && !isNew) void editor(body, r.exercise.id);
  };
  const rev = $('#revert');
  if (rev)
    rev.onclick = async () => {
      if (!confirm(`Throw away your changes to ${e.id} and go back to the built-in version?`)) return;
      if (await attempt(() => api('POST', `/api/admin/course/ex/${encodeURIComponent(e.id)}/remove`), 'Back to the original.')) void editor(body, e.id);
    };
  const del = $('#delete');
  if (del)
    del.onclick = async () => {
      if (!confirm(`Delete exercise ${e.id}? Learners' progress on it is kept but no longer shown.`)) return;
      if (await attempt(() => api('POST', `/api/admin/course/ex/${encodeURIComponent(e.id)}/remove`), 'Deleted.')) location.hash = '#/admin/exercises';
    };
}

const CAPS: Array<[string, string, string]> = [
  ['monthlyUsd', 'Monthly cap (USD)', 'All AI stops for everyone when reached.'],
  ['dailyUsd', 'Daily cap (USD)', 'Resets at midnight server time.'],
  ['dailyTokensPerLearner', 'Tokens per learner per day', 'The "fuel" each learner sees.'],
  ['checksPerExercisePerDay', 'Coach checks per exercise per day', ''],
  ['runsPerExercisePerDay', 'Runs per exercise per day', 'Text, page, CRM and Python exercises.'],
  ['agentRunsPerExercisePerDay', 'Agent runs per exercise per day', ''],
  ['agentSteps', 'Agent steps per run', 'Model turns an agent may take.'],
  ['requestsPerMinute', 'Requests per learner per minute', ''],
  ['maxPromptChars', 'Longest prompt (characters)', ''],
  ['emailsPerDay', 'E-mails per learner per day', ''],
];

const DBL: Array<[string, string]> = [
  ['maxTables', 'Tables per learner'],
  ['maxColumns', 'Columns per table'],
  ['maxRows', 'Rows per table'],
  ['maxMb', 'Size per learner (MB)'],
  ['timeoutSeconds', 'Seconds per run'],
  ['resultRows', 'Rows shown per result'],
];

async function settings(body: HTMLElement): Promise<void> {
  const o = await api('GET', '/api/admin/overview');
  const s = o.settings;
  body.innerHTML = `<div class="two">
  <section class="card"><h3>Course</h3>
    <label class="switch"><input type="checkbox" id="paused" ${s.paused ? 'checked' : ''}><span></span> Pause AI for everyone</label>
    <label class="switch"><input type="checkbox" id="openAll" ${s.openAll ? 'checked' : ''}><span></span> Open all levels (no 70% rule)</label>
    <label class="switch"><input type="checkbox" id="leaderboard" ${s.leaderboard ? 'checked' : ''}><span></span> Show the leaderboard</label>
    <label>Announcement banner<textarea id="ann" rows="2" maxlength="400" placeholder="e.g. Dojo hour every Thursday 15:00 in room 2">${esc(s.announcement)}</textarea></label>
    <button class="btn primary" id="save-course">Save</button>
  </section>
  <section class="card"><h3>Budget caps</h3><p class="muted small">Blank = the value from dojo.config.json (shown greyed). Changes apply immediately.</p>
    <div class="caps">${CAPS.map(([k, l, hint]) => `<label>${l}<input type="number" min="0" step="any" data-cap="${k}" value="${s.budget[k] ?? ''}" placeholder="${o.caps[k]}">${hint ? `<small class="muted">${hint}</small>` : ''}</label>`).join('')}</div>
    <button class="btn primary" id="save-caps">Save caps</button>
  </section></div>
  <div class="two">
  <section class="card"><h3>Tracks</h3><p class="muted small">Core missions are for everyone. <b>Mandatory</b>: every learner does it. <b>Optional</b>: learners choose it at first sign-in or under My tracks. <b>Off</b>: hidden. Progress is kept when a track is switched off.</p>
    <div class="caps">${o.tracks.map((t: any) => `<label>${t.icon} ${esc(t.title)} <span class="muted small">(${t.exercises} missions)</span><select data-track="${t.id}">${['mandatory', 'optional', 'off'].map((m) => `<option ${t.mode === m ? 'selected' : ''}>${m}</option>`).join('')}</select>${t.available ? '' : '<small class="warn-text">Not set up: add PG_TRAINING_* to the secrets file. Until then it counts as off.</small>'}</label>`).join('')}</div>
    <button class="btn primary" id="save-tracks">Save tracks</button>
  </section>
  <section class="card"><h3>Training database limits</h3><p class="muted small">Per learner, checked at the end of every run; a run that breaks a limit is rolled back. Blank = default (shown greyed).</p>
    <div class="caps">${DBL.map(([k, l]) => `<label>${l}<input type="number" min="1" step="any" data-dbl="${k}" value="${s.dbLimits?.[k] ?? ''}" placeholder="${o.dbDefaults[k]}"></label>`).join('')}</div>
    <button class="btn primary" id="save-dbl">Save limits</button>
  </section></div>`;
  $('#save-tracks').onclick = async () => {
    const tracks: Record<string, string> = {};
    $$<HTMLSelectElement>('[data-track]').forEach((x) => (tracks[x.dataset.track!] = x.value));
    await attempt(() => api('POST', '/api/admin/settings', { tracks }), 'Tracks saved.');
    void settings(body);
  };
  $('#save-dbl').onclick = async () => {
    const dbLimits: Record<string, string> = {};
    $$<HTMLInputElement>('[data-dbl]').forEach((x) => (dbLimits[x.dataset.dbl!] = x.value));
    await attempt(() => api('POST', '/api/admin/settings', { dbLimits }), 'Limits saved.');
    void settings(body);
  };
  $('#save-course').onclick = async () => {
    const r = await attempt(() => api('POST', '/api/admin/settings', { paused: $<HTMLInputElement>('#paused').checked, openAll: $<HTMLInputElement>('#openAll').checked, leaderboard: $<HTMLInputElement>('#leaderboard').checked, announcement: $<HTMLTextAreaElement>('#ann').value }), 'Saved.');
    if (r) {
      S.flags.paused = r.paused;
      S.flags.announcement = r.announcement;
      S.flags.leaderboard = r.leaderboard;
    }
  };
  $('#save-caps').onclick = async () => {
    const budget: Record<string, string> = {};
    $$<HTMLInputElement>('[data-cap]').forEach((i) => (budget[i.dataset.cap!] = i.value));
    await attempt(() => api('POST', '/api/admin/settings', { budget }), 'Caps saved.');
    void settings(body);
  };

}
