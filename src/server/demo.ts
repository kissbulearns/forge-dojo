import type { Exercise } from '../course/types';
import { extractBlock } from './checks';
import type { CoachResult, JudgeResult } from './progress';
import { RUBRIC, RubricPart } from '../course/rubric';

/**
 * Demo mode: a scripted stand-in for the model, so the whole course can be shown with no Azure
 * connection and no cost. It says so in every answer. Pages, scripts and agent files it produces
 * are real and work.
 */

export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new Error('Stopped'));
    }, { once: true });
  });
}

export async function stream(text: string, emit: (e: Record<string, unknown>) => void, signal?: AbortSignal): Promise<void> {
  const size = Math.max(12, Math.ceil(text.length / 60));
  for (let i = 0; i < text.length; i += size) {
    emit({ t: 'delta', text: text.slice(i, i + size) });
    await pause(25, signal);
  }
}

const has = (p: string, re: RegExp): boolean => re.test(p);

/** A rule-of-thumb coach on the same five parts as the real one. Real coaching comes from the model; this only shows the flow. */
export function coach(ex: Exercise, prompt: string): CoachResult {
  const t = prompt.trim();
  const words = t.split(/\s+/).filter(Boolean).length;
  const reader = has(t, /\b(for (an? |the |our |my )?(new |junior |senior )?[a-z]+s?\b|audience|reader|you are|act as|new (to|joiner|starter|hire)|i'?m new|i am new|knows?|familiar with|expert|beginner|non-technical|managers?|analysts?|colleagues?|team|users?|customers?)/i);
  const background = has(t, /\b(below|above|attached|notes|material|given|following|this data|these|context|background|because|so that|we use|our )\b|"|"""|:\s*\n/i) || words >= 40;
  const pointsToMaterial = !ex.material || has(t, /\b(below|above|attached|notes|material|given|following|this|these|pasted)\b|"""|```/i);
  const format = has(t, /\b(bullets?|table|json|csv|list|sections?|steps|html|page|format|columns?|file|sheet|headings?|paragraphs?|markdown|query|script|sql)\b/i);
  const length = has(t, /\b\d+\s*(words?|lines?|bullets?|sentences?|items?|points?|rows?|characters?)\b|\b(short|brief|concise|one[- ](line|sentence|paragraph)|under|max(imum)?|no more than|at most)\b/i);
  const rules = has(t, /\b(must|only|avoid|don'?t|do not|never|exactly|at least|include|exclude|without|tone|plain (english|language)|no jargon)\b/i);
  const example = has(t, /\b(e\.g\.|for example|for instance|example|analogy|like a|such as|sample)\b/i);
  const check = has(t, /\b(check|test|make sure|verify|validate|if (you are |you're )?unsure|ask me|flag|double-check|done when|definition of done|assumptions?)\b/i);
  const goalVerb = has(t, /\?|\b(write|explain|create|build|make|give|list|draft|summari[sz]e|compare|find|generate|translate|classify|fix|review|plan|calculate|describe)\b/i);

  const part = (key: RubricPart['key'], score: number, good: string, bad: string, half = bad): RubricPart => ({ key, label: RUBRIC.find((r) => r.key === key)!.label, score, note: score >= 20 ? good : score > 0 ? half : bad });
  const parts: RubricPart[] = [
    part('goal', goalVerb ? (words >= 8 ? 20 : 10) : words >= 8 ? 10 : 0, 'Clear task', 'Say what you want the AI to produce', 'Say exactly what you want back'),
    part('context', (reader ? 10 : 0) + (background && pointsToMaterial ? 10 : 0), 'Reader and background are clear', 'Say who it is for and what the AI needs to know', reader ? 'Add the background (or point to the material)' : 'Say who the result is for and what they know'),
    part('output', (format ? 10 : 0) + (length ? 10 : 0), 'Format and length are set', 'Say the format and the length', format ? 'Add a length limit' : 'Say the format (bullets, table, page…)'),
    part('constraints', (rules ? 10 : 0) + (example ? 10 : 0), 'Limits and an example given', 'Add a must/avoid and an example or analogy', rules ? 'Add an example or analogy' : 'Add a must / must-not'),
    part('check', check ? 20 : 0, 'Asks the AI to check itself', 'Ask it to check its work or flag doubts'),
  ];
  const score = parts.reduce((a, p) => a + p.score, 0);
  const ok = parts.filter((p) => p.score >= 20);
  const missing = parts.filter((p) => p.score < 20);
  return {
    score,
    parts,
    verdict: `(Demo coach — rule of thumb, not the model.) ${score >= 80 ? 'This looks ready to run.' : score >= 55 ? 'Good start; one or two additions will make it reliable.' : 'Add more of what the AI needs before running.'}`,
    strengths: ok.map((p) => p.note).slice(0, 3),
    gaps: missing.map((p) => `${p.label}: ${p.note}`).slice(0, 3),
    suggestions: missing.map((p) => p.note).slice(0, 3),
    ready: score >= 80,
  };
}

export function judge(ex: Exercise, prompt: string, answer: string): JudgeResult {
  const c = coach(ex, prompt);
  const generic = answer.includes('(demo: generic answer)');
  const pass = c.score >= 55 && !generic;
  return {
    pass,
    score: generic ? Math.min(c.score, 40) : c.score,
    feedback: `(Demo judge.) ${pass ? 'The scripted answer meets the mission.' : generic ? 'Demo mode has no scripted answer for this exercise, so it cannot pass here — it will with the real model.' : `The prompt needs more: ${c.gaps[0] ?? 'detail'}.`}`,
    criteria: ex.criteria.slice(0, 5).map((label, i) => ({ label, met: pass || i < 2 })),
  };
}

const TEXT: Record<string, string> = {
  '1-01': `**Lead conversion, in plain terms**

A *lead* is someone who might buy — a name and a company on a sign-up form, nothing more. When a salesperson confirms they are a real prospect, they **convert** the lead. Salesforce then creates three linked records in one go:

- an **Account** (the company),
- a **Contact** (the person, attached to the account),
- optionally an **Opportunity** (the deal being worked).

Think of a spreadsheet of business cards: converting is moving a card from the "maybe" pile into your proper customer folder, with a fresh sheet for the deal clipped to it. The lead itself is then marked converted and kept for reporting.

*(Demo answer — 112 words.)*`,
  '1-02': `**Subject: CRM update – yesterday's credit limits shown this morning (resolved)**

**What happened**
The overnight update that copies customer details from the finance system into the CRM did not finish because of a network change.

**Impact**
Until 09:05 you saw yesterday's credit limits. 172 accounts are still missing an update because their country is blank in the finance system.

**Next update**
The data team is correcting those 172 accounts, which will refresh tonight at 22:00. We will update you by **16:00** today.

*(Demo answer.)*`,
  '2-01': `\`\`\`sql
SELECT Name, Account.Name, Amount, StageName, CloseDate
FROM Opportunity
WHERE IsClosed = false
  AND Amount > 50000
  AND CloseDate = THIS_QUARTER
ORDER BY Amount DESC
\`\`\`

- **SELECT** – the opportunity name, its account's name (through the Account relationship), amount, stage and close date.
- **FROM Opportunity** – the object being queried.
- **IsClosed = false** – only open deals (not Closed Won or Closed Lost).
- **Amount > 50000** – only deals over 50,000.
- **CloseDate = THIS_QUARTER** – a date literal for the current calendar quarter.
- **ORDER BY Amount DESC** – largest first.

*(Demo answer.)*`,
  '2-05': `\`\`\`json
{
  "company": "Larkspur Hotels",
  "contact_name": "Tara Mensah",
  "contact_email": "tara.mensah@larkspurhotels.example",
  "users_requested": 45,
  "products": ["Service Desk", "Field Sales"],
  "go_live": "2025-09-01",
  "budget_gbp": null
}
\`\`\``,
};

const GAME = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Bug Squash</title>
<style>
:root{--b:#1d4ed8;--bg:#eef4ff;--card:#fff;--ink:#0f172a}
*{box-sizing:border-box}body{margin:0;font-family:Segoe UI,system-ui,sans-serif;background:var(--bg);color:var(--ink);display:grid;place-items:center;min-height:100vh}
.wrap{width:min(860px,96vw)}header{display:flex;gap:12px;align-items:center;justify-content:space-between;margin-bottom:10px}
.pill{background:var(--card);border-radius:999px;padding:8px 16px;font-weight:700;box-shadow:0 2px 10px #1d4ed81a}
#field{position:relative;height:440px;background:linear-gradient(135deg,#fff,#dbeafe);border-radius:18px;overflow:hidden;box-shadow:0 10px 30px #1d4ed826;cursor:crosshair}
.thing{position:absolute;font-size:38px;user-select:none;transition:transform .1s}.thing:hover{transform:scale(1.15)}
button{background:var(--b);color:#fff;border:0;border-radius:12px;padding:10px 18px;font-size:16px;font-weight:600;cursor:pointer}
#over{position:absolute;inset:0;display:grid;place-items:center;text-align:center;background:#ffffffd9}
.pop{position:absolute;font-weight:800;animation:up .6s forwards}@keyframes up{to{transform:translateY(-30px);opacity:0}}
</style></head><body><div class="wrap">
<header><h2 style="margin:0">🐞 Bug Squash</h2><span class="pill">Score <span id="score">0</span></span><span class="pill">⏱ <span id="time">30</span>s</span></header>
<div id="field"><div id="over"><div><h1>Squash the bugs 🐞</h1><p>+1 per bug · −2 if you squash a feature ✨ · 30 seconds</p><button id="play">Play</button></div></div></div>
<p style="opacity:.7">Demo mode: a scripted sample, not the result of your prompt.</p></div>
<script>
var field=document.getElementById('field'),over=document.getElementById('over'),scoreEl=document.getElementById('score'),timeEl=document.getElementById('time');
var score=0,left=30,spawnT=null,tickT=null,speed=900;
function pop(x,y,t,c){var p=document.createElement('div');p.className='pop';p.style.left=x+'px';p.style.top=y+'px';p.style.color=c;p.textContent=t;field.appendChild(p);setTimeout(function(){p.remove()},600)}
function spawn(){var isBug=Math.random()<0.75,el=document.createElement('div');el.className='thing';el.textContent=isBug?'🐞':'✨';
el.style.left=Math.random()*(field.clientWidth-50)+'px';el.style.top=Math.random()*(field.clientHeight-50)+'px';
el.onclick=function(e){e.stopPropagation();score+=isBug?1:-2;scoreEl.textContent=score;pop(el.offsetLeft,el.offsetTop,isBug?'+1':'−2',isBug?'#16a34a':'#dc2626');el.remove()};
field.appendChild(el);setTimeout(function(){el.remove()},Math.max(500,speed*1.6));spawnT=setTimeout(spawn,speed)}
function start(){score=0;left=30;speed=900;scoreEl.textContent=0;timeEl.textContent=30;over.style.display='none';
[].slice.call(field.querySelectorAll('.thing')).forEach(function(t){t.remove()});spawn();
tickT=setInterval(function(){left--;timeEl.textContent=left;speed=Math.max(320,speed-25);if(left<=0)end()},1000)}
function end(){clearInterval(tickT);clearTimeout(spawnT);[].slice.call(field.querySelectorAll('.thing')).forEach(function(t){t.remove()});
over.innerHTML='<div><h1>Time! Score: '+score+'</h1><p>'+(score>=25?'Bug-squashing legend 🏆':score>=12?'Solid support engineer 💪':'Keep practising 🙂')+'</p><button id="again">Play again</button></div>';
over.style.display='grid';document.getElementById('again').onclick=start}
document.getElementById('play').onclick=start;
</script></body></html>`;

const CRM = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pipeline</title>
<style>
:root{--b:#1d4ed8;--bg:#f5f8ff;--card:#fff;--ink:#0f172a;--mute:#64748b}
*{box-sizing:border-box}body{margin:0;padding:20px;font-family:Segoe UI,system-ui,sans-serif;background:var(--bg);color:var(--ink)}
h1{margin:0 0 4px;font-size:22px}.sub{color:var(--mute);margin-bottom:16px}
.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:16px}.kpi{background:var(--card);border-radius:14px;padding:14px;box-shadow:0 2px 12px #1d4ed814}
.kpi b{display:block;font-size:24px;color:var(--b)}.card{background:var(--card);border-radius:14px;padding:16px;box-shadow:0 2px 12px #1d4ed814;margin-bottom:14px}
table{width:100%;border-collapse:collapse}td,th{padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:left}td.n{text-align:right}
button{background:var(--b);color:#fff;border:0;border-radius:10px;padding:8px 14px;font-weight:600;cursor:pointer;margin-right:6px}button.ghost{background:#e0e7ff;color:var(--b)}
#msg{margin-top:8px;color:var(--mute)}
</style></head><body>
<h1>Open pipeline by stage</h1><div class="sub">Live from the CRM org · <span id="when">loading…</span> · demo mode sample page</div>
<div class="kpis"><div class="kpi">Total pipeline<b id="k1">…</b></div><div class="kpi">Weighted pipeline<b id="k2">…</b></div><div class="kpi">Closing this month<b id="k3">…</b></div></div>
<div class="card"><svg id="chart" width="100%" height="230"></svg></div>
<div class="card"><table><thead><tr><th>Stage</th><th class="n">Deals</th><th class="n">Amount</th></tr></thead><tbody id="rows"></tbody></table>
<div style="margin-top:12px"><button id="exp">Export CSV</button><button id="mail" class="ghost">E-mail me</button><button id="ref" class="ghost">Refresh</button></div><div id="msg"></div></div>
<script>
var ORDER=['Prospecting','Qualification','Needs Analysis','Proposal/Price Quote','Negotiation/Review'];var rows=[];
var money=function(n){return (n||0).toLocaleString(undefined,{style:'currency',currency:'USD',maximumFractionDigits:0})};
async function load(){document.getElementById('msg').textContent='';try{
var g=await dojo.query("SELECT StageName, COUNT(Id) n, SUM(Amount) total FROM Opportunity WHERE IsClosed = false GROUP BY StageName");
var w=await dojo.query("SELECT Amount, Probability FROM Opportunity WHERE IsClosed = false");
var m=await dojo.query("SELECT COUNT() FROM Opportunity WHERE IsClosed = false AND CloseDate = THIS_MONTH");
rows=g.records.map(function(r){return {Stage:r.StageName,Deals:r.n,Amount:r.total}}).sort(function(a,b){return ORDER.indexOf(a.Stage)-ORDER.indexOf(b.Stage)});
var total=rows.reduce(function(s,r){return s+r.Amount},0),weighted=w.records.reduce(function(s,r){return s+(r.Amount||0)*(r.Probability||0)/100},0);
document.getElementById('k1').textContent=money(total);document.getElementById('k2').textContent=money(weighted);document.getElementById('k3').textContent=m.totalSize;
document.getElementById('rows').innerHTML=rows.map(function(r){return '<tr><td>'+r.Stage+'</td><td class="n">'+r.Deals+'</td><td class="n">'+money(r.Amount)+'</td></tr>'}).join('');
draw();document.getElementById('when').textContent='refreshed '+new Date().toLocaleTimeString();
}catch(e){document.getElementById('msg').textContent='Could not load: '+e.message}}
function draw(){var svg=document.getElementById('chart'),W=svg.clientWidth||700,H=230,max=Math.max.apply(null,rows.map(function(r){return r.Amount}).concat([1])),bw=(W-40)/rows.length;
svg.innerHTML=rows.map(function(r,i){var h=(r.Amount/max)*(H-60),x=20+i*bw+8,y=H-30-h;return '<rect x="'+x+'" y="'+y+'" width="'+(bw-16)+'" height="'+h+'" rx="8" fill="#1d4ed8" opacity="'+(0.55+0.45*(i+1)/rows.length)+'"></rect><text x="'+(x+(bw-16)/2)+'" y="'+(y-6)+'" text-anchor="middle" font-size="12">'+money(r.Amount)+'</text><text x="'+(x+(bw-16)/2)+'" y="'+(H-10)+'" text-anchor="middle" font-size="11" fill="#64748b">'+r.Stage+'</text>'}).join('')}
document.getElementById('exp').onclick=function(){dojo.exportCsv('pipeline-by-stage.csv',rows)};
document.getElementById('mail').onclick=async function(){try{var r=await dojo.email('Pipeline by stage','pipeline-by-stage.csv',rows);document.getElementById('msg').textContent='Sent to '+r.to}catch(e){document.getElementById('msg').textContent='E-mail failed: '+e.message}};
document.getElementById('ref').onclick=load;load();
</script></body></html>`;

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Welcome</title>
<style>
:root{--b:#1d4ed8;--bg:#eef4ff;--card:#fff;--ink:#0f172a;--mute:#64748b}
body.dark{--bg:#0b1220;--card:#121c31;--ink:#e2e8f0;--mute:#94a3b8}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:Segoe UI,system-ui,sans-serif;background:var(--bg);color:var(--ink);transition:background .3s}
.card{background:var(--card);width:min(440px,92vw);border-radius:20px;padding:28px;box-shadow:0 20px 50px #1d4ed82a}
.av{width:64px;height:64px;border-radius:50%;background:linear-gradient(135deg,#60a5fa,#1d4ed8);display:grid;place-items:center;color:#fff;font-size:26px;font-weight:700}
h1{margin:12px 0 2px;font-size:24px}.role{color:var(--mute);margin-bottom:18px}
label{display:flex;gap:10px;align-items:center;padding:10px 12px;border-radius:12px;background:#1d4ed80d;margin-bottom:8px;cursor:pointer}
.bar{height:10px;background:#1d4ed81f;border-radius:99px;overflow:hidden;margin:14px 0 6px}.bar i{display:block;height:100%;width:0;background:var(--b);transition:width .3s}
button{float:right;background:var(--b);color:#fff;border:0;border-radius:10px;padding:8px 12px;cursor:pointer}
</style></head><body><div class="card"><button id="t">🌙</button><div class="av">AS</div><h1>Welcome, Alex Smith!</h1><div class="role">CRM Support Analyst · demo mode sample page</div>
<label><input type="checkbox"> Get your CRM login and set up MFA</label><label><input type="checkbox"> Shadow a senior analyst on three tickets</label><label><input type="checkbox"> Read the team's runbook and raise one question</label>
<div class="bar"><i id="p"></i></div><small id="pt">0 of 3 done</small></div>
<script>
var boxes=document.querySelectorAll('input[type=checkbox]');
function upd(){var n=[].filter.call(boxes,function(b){return b.checked}).length;document.getElementById('p').style.width=(n/boxes.length*100)+'%';document.getElementById('pt').textContent=n+' of '+boxes.length+' done'+(n===boxes.length?' 🎉':'')}
[].forEach.call(boxes,function(b){b.onchange=upd});
document.getElementById('t').onclick=function(){document.body.classList.toggle('dark');this.textContent=document.body.classList.contains('dark')?'☀️':'🌙'};
</script></body></html>`;

const PY_COMPARE = `import pandas as pd

crm = pd.read_excel("accounts_crm.xlsx")
fin = pd.read_excel("accounts_finance.xlsx")
crm = crm.rename(columns={"Account Number": "key", "Account Name": "name", "City": "city", "Annual Revenue": "revenue"})
fin = fin.rename(columns={"Customer No": "key", "Customer Name": "name", "City": "city", "Annual Revenue (USD)": "revenue"})

def norm(s):
    return " ".join(str(s).lower().split()).removesuffix(" ltd")

only_crm = crm[~crm["key"].isin(fin["key"])]
only_fin = fin[~fin["key"].isin(crm["key"])]
both = crm.merge(fin, on="key", suffixes=(" (CRM)", " (Finance)"))

rows = []
for _, r in both.iterrows():
    diffs = []
    if norm(r["name (CRM)"]) != norm(r["name (Finance)"]):
        diffs.append("name")
    if norm(r["city (CRM)"]) != norm(r["city (Finance)"]):
        diffs.append("city")
    if r["revenue (CRM)"] != r["revenue (Finance)"]:
        diffs.append("revenue")
    if diffs:
        rows.append({**r.to_dict(), "Differs in": ", ".join(diffs)})
different = pd.DataFrame(rows)

with pd.ExcelWriter("comparison.xlsx") as xl:
    only_crm.to_excel(xl, sheet_name="Only in CRM", index=False)
    only_fin.to_excel(xl, sheet_name="Only in Finance", index=False)
    different.to_excel(xl, sheet_name="Different", index=False)

print(f"Only in CRM: {len(only_crm)}  Only in Finance: {len(only_fin)}  Different: {len(different)}")
print("Wrote comparison.xlsx")`;

const PY_GENERIC = `# Demo mode: a scripted sample that uses only the standard library.
import csv, glob, re, zipfile

rows = []
for name in sorted(glob.glob("*.xlsx")):
    with zipfile.ZipFile(name) as z:
        sheet = z.read("xl/worksheets/sheet1.xml").decode("utf-8")
    count = max(0, len(re.findall(r"<row ", sheet)) - 1)
    rows.append({"file": name, "data rows": count})
    print(f"{name}: {count} rows")

with open("summary.csv", "w", newline="", encoding="utf-8") as f:
    w = csv.DictWriter(f, fieldnames=["file", "data rows"])
    w.writeheader()
    w.writerows(rows)
print("Wrote summary.csv")`;

// ───────────── PostgreSQL track (scripted SQL that really runs on the shared practice tables) ─────────────

const Q_SPAN = (n: number): string => `date_trunc('quarter', close_date) = date_trunc('quarter', current_date) + interval '${n * 3} months'`;

const SQL: Record<string, string> = {
  '2-11': `-- Demo mode: a scripted sample, not the result of your prompt.
CREATE TABLE customer_feedback (
  id          serial PRIMARY KEY,
  customer    text        NOT NULL,
  feedback    text        NOT NULL,
  sentiment   text        NOT NULL CHECK (sentiment IN ('positive', 'neutral', 'negative')),
  received_at timestamptz NOT NULL DEFAULT now(),
  logged_by   text        NOT NULL
);

INSERT INTO customer_feedback (customer, feedback, sentiment, received_at, logged_by) VALUES
  ('Bluepeak Bank',        'The new dashboard saves me an hour every week.',      'positive', now() - interval '1 day',  'Maya Costa'),
  ('Granite Power',        'Exports still time out at month end.',                'negative', now() - interval '2 days', 'Liam Murphy'),
  ('Harborline Logistics', 'Training session was fine, slides could be shorter.', 'neutral',  now() - interval '3 days', 'Priya Sharma'),
  ('Ironwood Industries',  'Quick fix on the approval issue, thank you!',         'positive', now() - interval '5 days', 'Maya Costa'),
  ('Lakeside Hotels',      'Mobile app shows yesterday''s data.',                 'negative', now() - interval '6 days', 'Wei Li'),
  ('Skyline Telecom',      'No complaints this month.',                           'neutral',  now() - interval '8 days', 'Liam Murphy');

SELECT customer, sentiment, received_at::date AS received, logged_by, feedback
FROM customer_feedback
ORDER BY received_at DESC;`,
  '2-12': `-- Demo mode: a scripted sample, not the result of your prompt.
SELECT a.name        AS account,
       a.industry,
       u.name        AS owner,
       count(o.id)   AS open_opportunities,
       sum(o.amount) AS open_amount
FROM dojo_shared.accounts a
JOIN dojo_shared.opportunities o ON o.account_id = a.id AND NOT o.is_closed
LEFT JOIN dojo_shared.users u    ON u.id = a.owner_id
GROUP BY a.name, a.industry, u.name
ORDER BY open_amount DESC
LIMIT 10;`,
  '4-13': `-- Demo mode: a scripted sample, not the result of your prompt.
CREATE OR REPLACE VIEW pipeline_by_quarter AS
SELECT stage_name AS stage,
       coalesce(sum(amount) FILTER (WHERE ${Q_SPAN(0)}), 0) AS this_quarter,
       coalesce(sum(amount) FILTER (WHERE ${Q_SPAN(1)}), 0) AS next_quarter,
       coalesce(sum(amount) FILTER (WHERE ${Q_SPAN(2)}), 0) AS quarter_3,
       coalesce(sum(amount) FILTER (WHERE ${Q_SPAN(3)}), 0) AS quarter_4,
       coalesce(sum(amount) FILTER (WHERE close_date >= date_trunc('quarter', current_date)
                                      AND close_date <  date_trunc('quarter', current_date) + interval '12 months'), 0) AS total
FROM dojo_shared.opportunities
WHERE NOT is_closed
GROUP BY stage_name;

SELECT * FROM pipeline_by_quarter ORDER BY total DESC;`,
  '4-14': `-- Demo mode: a scripted sample, not the result of your prompt.
CREATE OR REPLACE VIEW contact_issues AS
WITH c AS (
  SELECT c.*,
         count(*) OVER (PARTITION BY lower(c.email))            AS same_email,
         count(*) OVER (PARTITION BY c.account_id, lower(c.name)) AS same_name
  FROM dojo_shared.contacts c
)
SELECT id, name, email, 'duplicate e-mail' AS issue FROM c WHERE coalesce(email, '') <> '' AND same_email > 1
UNION ALL
SELECT id, name, email, 'missing e-mail' FROM c WHERE coalesce(email, '') = ''
UNION ALL
SELECT id, name, email, 'missing phone' FROM c WHERE coalesce(phone, '') = ''
UNION ALL
SELECT id, name, email, 'same name on the same account' FROM c WHERE same_name > 1;

SELECT issue, count(*) AS contacts FROM contact_issues GROUP BY issue ORDER BY contacts DESC;`,
  '4-15': `-- Demo mode: a scripted sample, not the result of your prompt.
CREATE TABLE recon_result AS
WITH j AS (
  SELECT a.account_number, f.customer_no,
         a.name AS crm_name, f.customer_name AS finance_name,
         a.annual_revenue AS crm_revenue, f.annual_revenue_usd AS finance_revenue
  FROM dojo_shared.accounts a
  FULL OUTER JOIN dojo_shared.finance_customers f ON f.customer_no = a.account_number
), k AS (
  SELECT *, lower(regexp_replace(trim(crm_name), '\\s+', ' ', 'g')) AS crm_key,
            lower(regexp_replace(trim(finance_name), '\\s+', ' ', 'g')) AS finance_key
  FROM j
)
SELECT coalesce(account_number, customer_no) AS account_number, 'only in CRM' AS difference, crm_name, finance_name, crm_revenue, finance_revenue FROM k WHERE customer_no IS NULL
UNION ALL
SELECT coalesce(account_number, customer_no), 'only in finance', crm_name, finance_name, crm_revenue, finance_revenue FROM k WHERE account_number IS NULL
UNION ALL
SELECT account_number, 'name differs', crm_name, finance_name, crm_revenue, finance_revenue FROM k WHERE account_number IS NOT NULL AND customer_no IS NOT NULL AND crm_key <> finance_key
UNION ALL
SELECT account_number, 'revenue differs by more than 5%', crm_name, finance_name, crm_revenue, finance_revenue FROM k
 WHERE account_number IS NOT NULL AND customer_no IS NOT NULL AND abs(crm_revenue - finance_revenue) > 0.05 * greatest(abs(crm_revenue), 1);

SELECT difference, count(*) AS rows FROM recon_result GROUP BY difference ORDER BY rows DESC;`,
  '4-17': `-- Demo mode: a scripted sample, not the result of your prompt.
CREATE TABLE my_cases AS SELECT * FROM dojo_shared.cases;
ANALYZE my_cases;

-- Before: no index
EXPLAIN
SELECT case_number, subject, priority, created_date FROM my_cases
WHERE account_id = (SELECT id FROM dojo_shared.accounts ORDER BY name LIMIT 1)
  AND NOT is_closed AND priority IN ('High', 'Critical')
ORDER BY created_date DESC;

-- An index that matches the filter (account, open only) and the sort (newest first)
CREATE INDEX ON my_cases (account_id, created_date DESC) WHERE NOT is_closed;
ANALYZE my_cases;

-- With about 200 rows a sequential scan is still cheapest; switch it off to see the index plan
SET enable_seqscan = off;
EXPLAIN
SELECT case_number, subject, priority, created_date FROM my_cases
WHERE account_id = (SELECT id FROM dojo_shared.accounts ORDER BY name LIMIT 1)
  AND NOT is_closed AND priority IN ('High', 'Critical')
ORDER BY created_date DESC;`,
  '4-18': `-- Demo mode: a scripted sample, not the result of your prompt.
CREATE OR REPLACE FUNCTION business_days(start_date date, end_date date) RETURNS integer
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN end_date < start_date THEN 0
              ELSE (SELECT count(*)::int
                      FROM generate_series(start_date, end_date, interval '1 day') AS d
                     WHERE extract(isodow FROM d) < 6)
         END
$$;

SELECT t.test, t.expected, business_days(t.s, t.e) AS actual, t.expected = business_days(t.s, t.e) AS ok
FROM (VALUES
  ('same weekday',     date '2026-03-02', date '2026-03-02', 1),
  ('one full week',    date '2026-03-02', date '2026-03-08', 5),
  ('weekend only',     date '2026-03-07', date '2026-03-08', 0),
  ('two weeks',        date '2026-03-02', date '2026-03-13', 10),
  ('end before start', date '2026-03-10', date '2026-03-02', 0)
) AS t(test, s, e, expected);`,
};

const DB_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Support dashboard</title>
<style>
:root{--b:#1d4ed8;--bg:#f5f8ff;--card:#fff;--ink:#0f172a;--mute:#64748b}
*{box-sizing:border-box}body{margin:0;padding:20px;font-family:Segoe UI,system-ui,sans-serif;background:var(--bg);color:var(--ink)}
h1{margin:0 0 4px;font-size:22px}.sub{color:var(--mute);margin-bottom:14px}.bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:14px}
select,button{font:inherit;border-radius:10px;padding:8px 12px;border:1px solid #c7d2fe}button{background:var(--b);color:#fff;border:0;font-weight:600;cursor:pointer}button.ghost{background:#e0e7ff;color:var(--b)}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}@media(max-width:760px){.grid{grid-template-columns:1fr}}
.card{background:var(--card);border-radius:14px;padding:14px;box-shadow:0 2px 12px #1d4ed814}
table{width:100%;border-collapse:collapse;font-size:14px}td,th{padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:left}td.n{text-align:right}#msg{color:var(--mute);margin-top:8px}
</style></head><body>
<h1>Support dashboard</h1><div class="sub">Live from the training database · <span id="when">loading…</span> · demo mode sample page</div>
<div class="bar"><label>Industry <select id="ind"><option value="">All industries</option></select></label><button id="exp">Export CSV</button><button id="mail" class="ghost">E-mail me</button></div>
<div class="grid"><div class="card"><b>Open cases by priority</b><svg id="chart" width="100%" height="220"></svg></div>
<div class="card"><b>Cases by priority and status</b><table><thead><tr><th>Priority</th><th>Status</th><th class="n">Cases</th></tr></thead><tbody id="ps"></tbody></table></div></div>
<div class="card" style="margin-top:14px"><b>10 oldest open cases</b><table><thead><tr><th>Case</th><th>Subject</th><th>Priority</th><th>Account</th><th>Created</th></tr></thead><tbody id="old"></tbody></table><div id="msg"></div></div>
<script>
var PRI=['Critical','High','Medium','Low'],oldest=[];
var q=function(s){return "'"+String(s).replace(/'/g,"''")+"'"};
function filter(){var v=document.getElementById('ind').value;return v?' AND a.industry = '+q(v):''}
async function init(){try{var r=await dojo.sql('SELECT DISTINCT industry FROM dojo_shared.accounts WHERE industry IS NOT NULL ORDER BY 1');
document.getElementById('ind').innerHTML+=r.rows.map(function(x){return '<option>'+x.industry+'</option>'}).join('');}catch(e){msg(e)}load()}
async function load(){try{
var ps=await dojo.sql('SELECT c.priority, c.status, count(*)::int AS cases FROM dojo_shared.cases c JOIN dojo_shared.accounts a ON a.id = c.account_id WHERE true'+filter()+' GROUP BY 1, 2 ORDER BY 1, 2');
var od=await dojo.sql('SELECT c.case_number, c.subject, c.priority, a.name AS account, c.created_date::date AS created FROM dojo_shared.cases c JOIN dojo_shared.accounts a ON a.id = c.account_id WHERE NOT c.is_closed'+filter()+' ORDER BY c.created_date LIMIT 10');
oldest=od.rows;
document.getElementById('ps').innerHTML=ps.rows.map(function(r){return '<tr><td>'+r.priority+'</td><td>'+r.status+'</td><td class="n">'+r.cases+'</td></tr>'}).join('');
document.getElementById('old').innerHTML=oldest.map(function(r){return '<tr><td>'+r.case_number+'</td><td>'+r.subject+'</td><td>'+r.priority+'</td><td>'+r.account+'</td><td>'+String(r.created).slice(0,10)+'</td></tr>'}).join('');
var open={};ps.rows.filter(function(r){return r.status!=='Closed'}).forEach(function(r){open[r.priority]=(open[r.priority]||0)+r.cases});draw(open);
document.getElementById('when').textContent='refreshed '+new Date().toLocaleTimeString();msg('');}catch(e){msg(e)}}
function draw(open){var svg=document.getElementById('chart'),W=svg.clientWidth||420,H=220,max=Math.max.apply(null,PRI.map(function(p){return open[p]||0}).concat([1])),bw=(W-20)/PRI.length;
svg.innerHTML=PRI.map(function(p,i){var v=open[p]||0,h=v/max*(H-55),x=10+i*bw+10,y=H-28-h;return '<rect x="'+x+'" y="'+y+'" width="'+(bw-20)+'" height="'+h+'" rx="8" fill="#1d4ed8" opacity="'+(1-i*0.18)+'"></rect><text x="'+(x+(bw-20)/2)+'" y="'+(y-6)+'" text-anchor="middle" font-size="13">'+v+'</text><text x="'+(x+(bw-20)/2)+'" y="'+(H-8)+'" text-anchor="middle" font-size="12" fill="#64748b">'+p+'</text>'}).join('')}
function msg(e){document.getElementById('msg').textContent=e?(e.message?'Could not load: '+e.message:e):''}
document.getElementById('ind').onchange=load;
document.getElementById('exp').onclick=function(){dojo.exportCsv('oldest-open-cases.csv',oldest)};
document.getElementById('mail').onclick=async function(){try{var r=await dojo.email('Oldest open cases','oldest-open-cases.csv',oldest);msg('Sent to '+r.to)}catch(e){msg(e)}};
init();
</script></body></html>`;

const INVOICE_GAPS = `CREATE OR REPLACE VIEW invoice_gaps AS
WITH inv AS (
  SELECT opportunity_ref, count(*) AS invoices, sum(invoiced_amount) AS invoiced
  FROM dojo_shared.invoices GROUP BY opportunity_ref
)
SELECT o.id, o.name, o.amount, coalesce(inv.invoices, 0) AS invoices, inv.invoiced,
       CASE WHEN inv.invoices IS NULL THEN 'no invoice'
            WHEN inv.invoices > 1     THEN 'more than one invoice'
            ELSE 'amount differs by more than 1%' END AS problem
FROM dojo_shared.opportunities o
LEFT JOIN inv ON inv.opportunity_ref = o.id
WHERE o.is_won
  AND (inv.invoices IS NULL OR inv.invoices > 1 OR abs(inv.invoiced - o.amount) > 0.01 * o.amount);
SELECT problem, count(*) AS opportunities FROM invoice_gaps GROUP BY problem ORDER BY 2 DESC;`;

const PG_TEXT = `**What it returns.** For the last 12 months, each account's **won amount per month**, how that changed from the account's previous month with wins (*change*), and where the account ranks among all accounts that month (*rank_in_month*).

**How it works**
- **WITH monthly AS (…)** builds a temporary list first: won opportunities, totalled per account per month.
- **lag(won) OVER (PARTITION BY name ORDER BY month)** looks back to the same account's previous row.
- **rank() OVER (PARTITION BY month ORDER BY won DESC)** numbers accounts within each month, biggest first.

**One risk.** *lag* takes the previous **row**, not the previous **month**: if an account had no wins in March, April is compared with February. Also, two different accounts with the same name are merged.

**Safer rewrite**
\`\`\`sql
WITH months AS (
  SELECT generate_series(date_trunc('month', now()) - interval '11 months', date_trunc('month', now()), interval '1 month') AS month
), monthly AS (
  SELECT a.id, a.name, m.month, coalesce(sum(o.amount), 0) AS won
  FROM dojo_shared.accounts a CROSS JOIN months m
  LEFT JOIN dojo_shared.opportunities o
    ON o.account_id = a.id AND o.is_won AND date_trunc('month', o.close_date) = m.month
  GROUP BY a.id, a.name, m.month
)
SELECT name, month, won,
       won - lag(won) OVER (PARTITION BY id ORDER BY month) AS change,
       rank() OVER (PARTITION BY month ORDER BY won DESC)   AS rank_in_month
FROM monthly
ORDER BY month DESC, rank_in_month;
\`\`\`
*(Demo answer.)*`;

function pgAgentScript(): Array<{ say?: string; tool: string; args: any }> {
  return [
    { say: '(Demo agent — scripted steps, real SQL and files.) First, how many won opportunities and invoices are there?', tool: 'run_sql', args: { sql: 'SELECT (SELECT count(*) FROM dojo_shared.opportunities WHERE is_won) AS won_opportunities, (SELECT count(*) FROM dojo_shared.invoices) AS invoices;' } },
    { say: 'Now the three rules as one view.', tool: 'run_sql', args: { sql: INVOICE_GAPS } },
    { tool: 'run_sql', args: { sql: "SELECT problem, name, amount, invoiced FROM invoice_gaps ORDER BY problem, amount DESC LIMIT 20;" } },
    {
      tool: 'write_file',
      args: {
        path: 'findings.md',
        content: `# Invoices vs won opportunities\n\n_Demo agent: scripted. With the real model this file holds the actual numbers from the queries._\n\n## What I checked\n1. Won opportunities with **no invoice**\n2. Won opportunities with **more than one invoice**\n3. Invoiced total differs from the amount by **more than 1%**\n\nThe view \`invoice_gaps\` in your schema lists every case; the summary query is:\n\n\`\`\`sql\nSELECT problem, count(*) FROM invoice_gaps GROUP BY problem;\n\`\`\`\n\n## Recommended actions\n1. Ask finance to invoice the won deals without an invoice.\n2. Credit the duplicate invoices.\n3. Review the amount differences with the account owners.\n`,
      },
    },
    { say: 'Done.', tool: 'finish', args: { summary: 'Created the view invoice_gaps (no invoice / more than one / amount differs by more than 1%) and wrote findings.md. Demo mode: scripted run.' } },
  ];
}

const fence = (lang: string, code: string): string => '```' + lang + '\n' + code + '\n```';

export function answer(ex: Exercise, _prompt: string): string {
  if (ex.kind === 'text' && ex.id === '2-13') return PG_TEXT;
  if (ex.kind === 'sql') return `${fence('sql', SQL[ex.id] ?? '-- Demo mode: no scripted SQL for this exercise.\nSELECT current_user AS you, current_schema() AS your_schema, now() AS server_time;')}\n\nDemo mode: a scripted sample script. It really runs in your schema.`;
  if (ex.kind === 'text') return TEXT[ex.id] ?? `*(Demo mode: the scripted model has no sample answer for this exercise.)* (demo: generic answer)\n\nWith the real model connected, your prompt would be answered here. The coach and the judge work on your prompt either way, so you can practise the loop.`;
  if (ex.kind === 'page') return `${fence('html', ex.id === '3-04' || ex.id === '3-10' || ex.id === '3-08' ? GAME : PAGE)}\n\nDemo mode: a scripted sample page. Click around to see how results appear.`;
  if (ex.kind === 'crm' && ex.track === 'postgres') return `${fence('html', DB_PAGE)}\n\nDemo mode: a scripted sample that reads the training database, exports and e-mails.`;
  if (ex.kind === 'crm') return `${fence('html', CRM)}\n\nDemo mode: a scripted sample that reads the practice org, exports and e-mails.`;
  if (ex.kind === 'python') return `${fence('python', ex.id === '4-08' ? PY_COMPARE : PY_GENERIC)}\n\nDemo mode: a scripted sample script.`;
  return '';
}

export function extract(ex: Exercise, text: string): string | undefined {
  return extractBlock(text, ex.kind === 'python' ? 'python' : ex.kind === 'sql' ? 'sql' : 'html');
}

/** Files the exercise checks for, from patterns like ^plan\.md$. */
function requiredFiles(ex: Exercise): string[] {
  return (ex.checks ?? [])
    .filter((c) => c.on === 'files' && c.re && /^\^[\w.\\-]+\$$/.test(c.re))
    .map((c) => c.re!.slice(1, -1).replace(/\\\./g, '.').toUpperCase().replace(/\.(MD|HTML)$/, (m) => (m === '.HTML' ? '.html' : '.md')))
    .map((n) => (n === 'INDEX.html' ? 'index.html' : n));
}

export function agentScript(ex: Exercise, _prompt: string): Array<{ say?: string; tool: string; args: any }> {
  if (ex.track === 'postgres') return pgAgentScript();
  const files = requiredFiles(ex).filter((f) => f !== 'index.html');
  const steps: Array<{ say?: string; tool: string; args: any }> = [
    { say: '(Demo agent — scripted steps, real files.) First I will look at the workspace and write a plan.', tool: 'list_files', args: {} },
    { tool: 'write_file', args: { path: 'PLAN.md', content: `# Plan\n\n- [x] Look at the workspace\n- [x] Query the org for open opportunities by stage\n- [x] Build index.html with KPIs, a chart and export / e-mail\n- [x] Write a README\n\n_Demo mode: scripted._\n` } },
    { say: 'Checking the data before building.', tool: 'query_org', args: { soql: 'SELECT StageName, COUNT(Id) n, SUM(Amount) total FROM Opportunity WHERE IsClosed = false GROUP BY StageName' } },
    { tool: 'write_file', args: { path: 'index.html', content: CRM } },
  ];
  for (const f of files.filter((f) => f !== 'PLAN.md')) steps.push({ tool: 'write_file', args: { path: f, content: `# ${f.replace(/\.md$/i, '')}\n\nWritten by the demo agent. With the real model this file holds the actual ${f.replace(/\.md$/i, '').toLowerCase()}.\n` } });
  if (ex.checks?.some((c) => c.on === 'files' && c.re === '\\.py$')) steps.push({ tool: 'write_file', args: { path: 'report.py', content: PY_GENERIC } }, { say: 'Running the script to check it works.', tool: 'run_python', args: { path: 'report.py' } });
  steps.push({ say: 'Everything is in place.', tool: 'finish', args: { summary: `Built index.html (pipeline by stage with export and e-mail)${files.length ? ` and wrote ${files.join(', ')}` : ''}. Demo mode: scripted run.` } });
  return steps;
}
