import { renderAdmin } from './admin';
import { $, $$, api, applyTrackNames, attempt, esc, isAdmin, kindOf, S, setFuel, stars, toast, TRACK_CHIP } from './core';
import { renderExercise, leaveExercise } from './exercise';
import { LEVEL_GUIDE } from '../course/guide';
import { RUBRIC } from '../course/rubric';

/** How to do well in a level, in plain words. Open by itself until the learner passes a mission there. */
function levelGuide(n: number, open: boolean): string {
  const g = LEVEL_GUIDE[n];
  if (!g) return '';
  const tips = g.tips
    .map((t) => {
      const r = RUBRIC.find((x) => x.key === t.part)!;
      return `<li><b>${r.icon} ${esc(r.label)}</b> — ${esc(t.plain)}<span class="g-eg">e.g. “${esc(t.example)}”</span></li>`;
    })
    .join('');
  return `<details class="level-guide"${open ? ' open' : ''}>
    <summary>💡 How to do well in this level</summary>
    <p>${esc(g.intro)}</p>
    <h4>${n === 1 ? 'The five things the coach looks for' : 'What matters most here'}</h4>
    <ul class="g-tips">${tips}</ul>
    <div class="g-compare"><div><span class="g-tag weak">Weak prompt</span><p>${esc(g.before)}</p></div><div><span class="g-tag strong">Better prompt</span><p>${esc(g.after)}</p></div></div>
  </details>`;
}

const app = $('#app');

// ───────────── theme ─────────────

function applyTheme(t: string | null): void {
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
}
function currentTheme(): 'light' | 'dark' {
  const t = document.documentElement.dataset.theme;
  if (t === 'light' || t === 'dark') return t;
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
try {
  applyTheme(localStorage.getItem('dojo-theme'));
} catch {
  // storage blocked: follow the system
}
function toggleTheme(): void {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  try {
    localStorage.setItem('dojo-theme', next);
  } catch {
    // fine
  }
  const b = $('#theme');
  if (b) b.textContent = next === 'dark' ? '☀️' : '🌙';
}

// ───────────── shell ─────────────

const LOGO = `<svg class="logo" viewBox="0 0 32 32" aria-hidden="true"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#38bdf8"/><stop offset="1" stop-color="#1d4ed8"/></linearGradient></defs><rect width="32" height="32" rx="9" fill="url(#lg)"/><path d="M9 22l7-12 7 12M12 18h8" stroke="#fff" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function banners(): string {
  const f = S.flags;
  const out: string[] = [];
  if (f.demo) out.push('<div class="banner demo">Demo mode — a scripted model and the practice org. No Azure calls, no cost; answers are samples.</div>');
  if (f.paused) out.push('<div class="banner warn">AI is paused by the course administrator. You can read and write prompts; coach and run are off for now.</div>');
  if (f.announcement) out.push(`<div class="banner info">📣 ${esc(f.announcement)}</div>`);
  return out.join('');
}

function shell(): void {
  const route = location.hash.split('/')[1] || 'course';
  app.innerHTML = `
  <header class="top">
    <a class="brand" href="#/course">${LOGO}<span>Forge <b>Dojo</b></span></a>
    <nav>
      <a href="#/course" class="${route === 'course' || route === 'ex' ? 'on' : ''}">Course</a>
      ${S.flags.leaderboard || isAdmin() ? `<a href="#/board" class="${route === 'board' ? 'on' : ''}">Leaderboard</a>` : ''}
      ${isAdmin() ? `<a href="#/admin" class="${route === 'admin' ? 'on' : ''}">Admin</a>` : ''}
    </nav>
    <div class="spacer"></div>
    <div id="fuel" class="fuel"></div>
    <button id="theme" class="icon-btn" title="Light / dark">${currentTheme() === 'dark' ? '☀️' : '🌙'}</button>
    <div class="me">
      <button id="me-btn" class="me-btn"><span class="avatar">${esc(initials(S.user!.name))}</span><span class="me-name">${esc(S.user!.name)}</span></button>
      <div id="me-menu" class="menu" hidden>
        <div class="menu-head"><b>${esc(S.user!.name)}</b><small>${esc(S.user!.login)}</small><small>${esc(S.user!.email ?? 'no e-mail address yet')}</small></div>
        <a href="#/tracks" class="menu-link">My tracks</a>
        <button data-act="email">${S.user!.email ? 'Change' : 'Add'} my e-mail address</button>
        <button data-act="logout">Sign out</button>
      </div>
    </div>
  </header>
  <div id="banners">${banners()}</div>
  <main id="view"></main>
  <footer class="foot">${S.flags.insecureHttp ? '<span title="This site is served over plain HTTP. Your password and session travel unencrypted on the office network.">⚠ plain HTTP connection</span> · ' : ''}Forge Dojo · practise with AI, every day a little</footer>`;
  setFuel(S.flags.budget);
  $('#theme').onclick = toggleTheme;
  const menu = $('#me-menu');
  $('#me-btn').onclick = (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
  };
  document.addEventListener('click', () => (menu.hidden = true));
  menu.onclick = async (e) => {
    const act = (e.target as HTMLElement).dataset.act;
    if (act === 'logout') {
      await api('POST', '/api/logout').catch(() => undefined);
      location.hash = '';
      location.reload();
    }
    if (act === 'email') {
      const email = prompt('Your work e-mail address (exports are sent only to you):', S.user!.email ?? '');
      if (email) {
        const r = await attempt(() => api('POST', '/api/me/email', { email }), 'Saved.');
        if (r) {
          S.user!.email = r.email;
          shell();
          route_();
        }
      }
    }
  };
}

const initials = (n: string): string =>
  n
    .split(/[\s.\\_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((x) => x[0]!.toUpperCase())
    .join('') || '?';

// ───────────── login ─────────────

function renderLogin(): void {
  const f = S.flags;
  const setup = f.needsSetup;
  app.innerHTML = `
  <div class="login">
    <section class="hero">
      <div class="brand big">${LOGO}<span>Forge <b>Dojo</b></span></div>
      <h1>You don't learn AI.<br><span class="grad">You adopt it.</span></h1>
      <p class="lead">60 hands-on missions in your choice of tracks — from your first good prompt to an agent that builds a working tool for you. Write the prompt, get coached, run it, see it work.</p>
      <ul class="pillars">
        <li><b>✍️ Ask well</b><span>Get exactly what you need, first time</span></li>
        <li><b>🧩 Build</b><span>Tools and games straight from a prompt</span></li>
        <li><b>☁️ 🐘 📊 Your data</b><span>Salesforce, PostgreSQL, Excel — you choose</span></li>
        <li><b>🤖 Agentic</b><span>One prompt, a working solution</span></li>
      </ul>
    </section>
    <section class="login-card card">
      ${banners()}
      ${
        setup
          ? `<h2>Set up the course</h2><p class="muted">Create the first administrator. The setup token is printed in the server console.</p>
        <form id="f" autocomplete="off">
          <label>Setup token<input name="token" required></label>
          <label>User name<input name="name" required pattern="[A-Za-z0-9._\-]{2,40}" autocomplete="username"></label>
          <label>Display name<input name="displayName" required></label>
          <label>E-mail<input name="email" type="email"></label>
          <label>Password (10+ characters)<input name="password" type="password" required minlength="10" autocomplete="new-password"></label>
          <button class="btn primary wide">Create administrator</button>
        </form>`
          : `<h2>Sign in</h2><p class="muted">${f.authMode === 'windows' ? `Use your Windows account: <b>${esc((f.domain ?? '').split('.')[0].toUpperCase())}\\your.name</b> and your usual password.` : 'Use the account your course administrator gave you.'}</p>
        <form id="f">
          <label>${f.authMode === 'windows' ? 'Domain\\user name' : 'User name'}<input name="login" required autocomplete="username" placeholder="${f.authMode === 'windows' ? esc((f.domain ?? 'DOMAIN').split('.')[0].toUpperCase()) + '\\jane.doe' : ''}"></label>
          <label>Password<input name="password" type="password" required autocomplete="current-password"></label>
          <button class="btn primary wide">Sign in</button>
        </form>
        <p class="fine">Your prompts, progress and AI usage are visible to the course administrators.${f.insecureHttp ? ' This site uses plain HTTP inside the office network.' : ''}</p>`
      }
      <div id="err" class="err" hidden></div>
    </section>
  </div>`;
  const form = $<HTMLFormElement>('#f');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    const btn = $<HTMLButtonElement>('button', form);
    btn.disabled = true;
    btn.textContent = setup ? 'Creating…' : 'Signing in…';
    try {
      await api('POST', setup ? '/api/setup' : '/api/login', data);
      if (setup) {
        await api('POST', '/api/login', { login: data.name, password: data.password });
      }
      await boot();
    } catch (err) {
      const box = $('#err');
      box.hidden = false;
      box.textContent = (err as Error).message;
      btn.disabled = false;
      btn.textContent = setup ? 'Create administrator' : 'Sign in';
    }
  };
}

// ───────────── course map ─────────────

async function renderCourse(view: HTMLElement): Promise<void> {
  const d = await api('GET', '/api/course');
  if (d.chooseTracks) {
    location.hash = '#/tracks/first';
    return;
  }
  setFuel(d.budget);
  const mine = d.tracks.filter((t: any) => t.mine);
  const total = d.exercises.length;
  const pct = Math.round((d.summary.passed / total) * 100);
  const next = d.exercises.find((e: any) => e.status !== 'passed' && !e.disabled && d.levels.find((l: any) => l.n === e.level)?.open);
  view.innerHTML = `
  <section class="course-hero card">
    <div>
      <h1>Hi ${esc(S.user!.name.split(/[\s.]/)[0])} 👋</h1>
      <p class="muted">${d.summary.passed ? `You have passed ${d.summary.passed} of your ${total} missions. Keep the streak going.` : `${total} missions, one at a time. Each one: write a prompt, get coached, run it, check it.`}</p>
      <p class="tracks-line">Your tracks: <span class="chip">✍️ Core</span>${mine.map((t: any) => `<span class="chip">${t.icon} ${esc(t.title)}${t.effective === 'mandatory' ? ' · required' : ''}</span>`).join('')} <a class="link small" href="#/tracks">change</a></p>
      ${next ? `<a class="btn primary" href="#/ex/${next.id}">${d.summary.passed ? 'Continue' : 'Start'}: ${esc(next.id)} ${esc(next.title)} →</a>` : '<p><b>All open missions done. 🎉</b></p>'}
    </div>
    <div class="ring-wrap">
      <svg viewBox="0 0 120 120" class="ring"><circle cx="60" cy="60" r="50" class="ring-bg"/>${pct ? `<circle cx="60" cy="60" r="50" class="ring-fg" stroke-dasharray="${(pct / 100) * 314} 314"/>` : ''}</svg>
      <div class="ring-txt"><b>${pct}%</b><small>${d.summary.stars} ★</small></div>
    </div>
  </section>
  ${d.levels
    .map((l: any) => {
      const items = d.exercises.filter((e: any) => e.level === l.n);
      if (!items.length) return '';
      const done = items.filter((e: any) => e.status === 'passed').length;
      return `<section class="level ${l.open ? '' : 'locked'}">
      <div class="level-head"><div><span class="lvl">Level ${l.n}</span><h2>${esc(l.title)}</h2><p class="muted">${esc(l.blurb)}</p></div>
        <div class="level-prog"><span>${done}/${l.total}</span><span class="bar"><i style="width:${Math.round((done / l.total) * 100)}%"></i></span>${l.open ? '' : `<small>🔒 opens at ${d.levels.find((x: any) => x.n === l.n - 1)?.needed ?? '?'} passes in level ${l.n - 1}</small>`}</div></div>
      ${levelGuide(l.n, l.open && done === 0)}
      <div class="grid">${items
        .map((e: any) => {
          const k = kindOf(e);
          const cls = e.status === 'passed' ? 'passed' : e.started ? 'started' : '';
          const inner = `<div class="ex-top"><span class="ex-id">${esc(e.id)}</span><span class="kind k-${e.kind}">${k.icon} ${k.label}</span></div>
            <h3>${esc(e.title)}</h3><p class="muted small">${esc(e.skill)} · ${e.minutes} min${e.track !== 'core' ? ` · <span class="track-tag">${TRACK_CHIP[e.track] ?? ''}</span>` : ''}</p>
            <div class="ex-foot">${e.disabled ? '<span class="muted small">switched off</span>' : e.status === 'passed' ? stars(e.stars) : e.started ? '<span class="small accent">in progress</span>' : l.open ? '<span class="small muted">not started</span>' : '<span class="small muted">🔒</span>'}</div>`;
          return l.open && !e.disabled ? `<a class="ex-card ${cls}" href="#/ex/${e.id}">${inner}</a>` : `<div class="ex-card off ${cls}">${inner}</div>`;
        })
        .join('')}</div></section>`;
    })
    .join('')}`;
}

// ───────────── tracks ─────────────

async function renderTracks(view: HTMLElement, first: boolean): Promise<void> {
  const d = await api('GET', '/api/me/tracks');
  const shown = d.tracks.filter((t: any) => t.effective !== 'off' || t.mode !== 'off');
  view.innerHTML = `<section class="card tracks-head">
    <h1>${first ? 'Welcome! Choose your tracks' : 'My tracks'}</h1>
    <p class="muted">Everyone does the <b>core</b> missions (${d.core}): asking well, building pages and games, agents. Add the tracks that match your work — you can change this any time here. Your progress in a track is kept if you switch it off and on again.</p></section>
  <div class="track-grid">${shown
    .map((t: any) => {
      const locked = t.effective === 'mandatory';
      const off = t.effective === 'off';
      return `<label class="card track-card ${off ? 'off' : ''} ${t.mine ? 'on' : ''}">
        <div class="track-top"><span class="track-icon">${t.icon}</span><div><h2>${esc(t.title)}</h2><span class="muted small">${t.exercises} missions${t.passed ? ` · ${t.passed} passed` : ''}</span></div>
          <span class="spacer"></span>${off ? `<span class="chip">${t.available ? 'switched off' : 'not set up yet'}</span>` : locked ? '<span class="chip">required by your course</span>' : `<span class="toggle"><input type="checkbox" data-track="${t.id}" ${t.mine ? 'checked' : ''}><span></span></span>`}</div>
        <p>${esc(t.blurb)}</p>
        <ul class="learn">${t.learn.map((x: string) => `<li>${esc(x)}</li>`).join('')}</ul>
      </label>`;
    })
    .join('')}</div>
  <div class="row-end"><button class="btn primary" id="save-tracks">${first ? 'Start the course →' : 'Save'}</button></div>`;
  $$<HTMLInputElement>('[data-track]').forEach((cb) => (cb.onchange = () => cb.closest('.track-card')!.classList.toggle('on', cb.checked)));
  $('#save-tracks').onclick = async () => {
    const tracks = $$<HTMLInputElement>('[data-track]')
      .filter((x) => x.checked)
      .map((x) => x.dataset.track!);
    const r = await attempt(() => api('POST', '/api/me/tracks', { tracks }), 'Your tracks are saved.');
    if (r) location.hash = '#/course';
  };
}

// ───────────── leaderboard ─────────────

async function renderBoard(view: HTMLElement): Promise<void> {
  const d = await api('GET', '/api/leaderboard');
  if (!d.enabled) {
    view.innerHTML = '<div class="card empty">The leaderboard is switched off.</div>';
    return;
  }
  view.innerHTML = `<section class="card">
    <h1>Leaderboard</h1><p class="muted">Stars reward getting there in few runs: ★★★ within 2 runs, ★★ within 4.</p>
    <table class="table"><thead><tr><th>#</th><th>Name</th><th>Passed</th><th>Stars</th><th>By level</th></tr></thead><tbody>
    ${d.rows
      .map(
        (r: any, i: number) => `<tr class="${r.me ? 'me-row' : ''}"><td>${i < 3 ? ['🥇', '🥈', '🥉'][i] : i + 1}</td><td>${esc(r.name)}${r.me ? ' <span class="chip">you</span>' : ''}</td><td>${r.passed}</td><td>${r.stars} ★</td>
        <td><div class="mini-levels">${[1, 2, 3, 4, 5].map((l) => `<span title="Level ${l}: ${r.byLevel[l]}" style="--v:${r.byLevel[l]}"></span>`).join('')}</div></td></tr>`,
      )
      .join('') || '<tr><td colspan="5" class="muted">Nobody has passed a mission yet. Be the first.</td></tr>'}
    </tbody></table></section>`;
}

// ───────────── router ─────────────

async function route_(): Promise<void> {
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  const view = $('#view');
  if (!view) return;
  leaveExercise();
  const page = parts[0] || 'course';
  document.querySelectorAll('header nav a').forEach((a) => a.classList.toggle('on', a.getAttribute('href') === `#/${page === 'ex' ? 'course' : page}`));
  view.innerHTML = '<div class="loading">Loading…</div>';
  try {
    if (page === 'ex' && parts[1]) await renderExercise(view, parts[1]);
    else if (page === 'board') await renderBoard(view);
    else if (page === 'tracks') await renderTracks(view, parts[1] === 'first');
    else if (page === 'admin' && isAdmin()) await renderAdmin(view, parts[1]);
    else await renderCourse(view);
    window.scrollTo(0, 0);
  } catch (e) {
    view.innerHTML = `<div class="card empty"><h2>That did not load</h2><p>${esc((e as Error).message)}</p><a class="btn" href="#/course">Back to the course</a></div>`;
  }
}

async function boot(): Promise<void> {
  const s = await api('GET', '/api/session');
  S.user = s.user;
  S.csrf = s.csrf ?? '';
  S.flags = s.flags;
  applyTrackNames(s.flags.trackNames);
  if (!S.user) return renderLogin();
  shell();
  await route_();
}

window.addEventListener('hashchange', () => {
  if (S.user) void route_();
});
boot().catch((e) => toast((e as Error).message, true));
