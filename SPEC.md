# Forge Dojo — system specification

Version 0.3 · an AI adoption course you do, not read.

## 1. Purpose

People do not become good with AI by studying it. They become good by using it on real work, getting
feedback, and repeating. Forge Dojo is a self-hosted web application that takes a CRM support and
delivery team from "I type a question into a chat box" to "I can get an agent to hand me a working
solution in one or two prompts", through 60 hands-on exercises in tracks the learner chooses.

Every exercise is one page with the same loop:

1. **Mission** — a concrete outcome to produce (an answer, a page, a script, a small tool).
2. **Prompt** — the learner writes the prompt. Nothing is pre-filled.
3. **Coach** — a cheap model call reviews the *prompt* (not the answer) on the same five-part rubric
   in every exercise and says what to try. The learner improves it.
4. **Run** — the prompt is executed by the main model. The result appears on the page: text, a
   rendered page or game, a script and its output, or an agent's step-by-step work.
5. **Verify** — automatic checks plus the learner's own test of the result. Stars are awarded for
   getting there in few runs. Then the next exercise.

### Non-goals

- Teaching machine learning, model internals or AI theory. Level 5 ends with pointers for people who
  want that path.
- Being a general chat assistant. Every model call belongs to an exercise and is budgeted.
- Changing anything in Salesforce. The course only reads.

## 2. Users and roles

| Role | Can do |
|---|---|
| Learner | Do exercises, see own progress, history and budget, appear on the leaderboard. |
| Admin | Everything a learner can, plus: spend dashboard, learner progress and prompts, caps, pause AI, enable/disable exercises, track modes, database limits, reset a learner, manage local accounts. |

Learners are told on the sign-in page that administrators can see their prompts and progress.

## 3. Course design

Five levels, 60 exercises in four tracks. A learner sees the core exercises, the mandatory tracks and
the optional tracks they chose. A level opens when 70% of the learner's visible exercises in the
previous level are passed (an admin can open everything).

| Level | Theme | Count | Result type |
|---|---|---|---|
| 1 | **Ask well** — goal, context, format, role, examples, constraints, iteration | 10 | text |
| 2 | **Work output** — structured output, SOQL or SQL, formulas, validation rules, classification, test data, stories | 13 | text, SQL |
| 3 | **Build small things** — in-page tools and small games: prompt, test, fix, ship | 10 | page |
| 4 | **Your data** — pages that load, filter, chart, export and email org or database data; SQL views, checks, reconciliation, indexes, functions; Python scripts that compare and clean Excel files | 18 | CRM page, SQL, Python |
| 5 | **Agentic** — plan, delegate, give rules, verify; multi-step builds and investigations; a capstone | 9 | agent |

### 3.1 Tracks

| Track | Exercises | Default mode |
|---|---|---|
| core | 28 | always shown |
| salesforce | 15 | mandatory |
| excel (Python) | 7 | optional |
| postgres | 10 | optional; counts as off while no training database is configured |

- T1. The admin sets each track to `mandatory`, `optional` or `off` at run time.
- T2. At first sign-in the learner is asked to choose optional tracks (an empty choice is allowed).
  **My tracks** lets them change the choice at any time; progress on hidden exercises is kept.
- T3. Exercises of tracks the learner cannot see are refused by the server, not only hidden in the UI.
- T4. The administrator can rename a track (title shown everywhere it appears).

### 3.2 Prompt rubric

Every prompt, in every exercise, is scored on the same five parts, 0–20 each in steps of 5; the
score is their sum (80+ = ready). The exercise's mission and criteria only decide what each part
requires there (e.g. a word limit in the mission means "Output shape" needs that limit).

| Part | Asks |
|---|---|
| Goal | The task is clear: what the AI should produce, and why. |
| Reader and context | Who the result is for and what they know, plus the background or material the AI needs. |
| Output shape | Format and length. |
| Limits and examples | Must / must not, scope, tone; an example or analogy where it helps. |
| Check | How the AI should check its work or flag doubts, or when the job is done. |

The page shows the five parts as bars with a short note each. Whether the *result* meets the mission
is judged separately (§5.2, Verify). Demo mode uses keyword rules on the same five parts.

Exercise kinds:

| Kind | What Run does | How it is verified |
|---|---|---|
| `text` | Streams the model's answer. | Rubric judged by the cheap model + deterministic checks. |
| `page` | Model returns one self-contained HTML document; shown in a sandboxed frame with a Code tab. | Structure checks + the learner's test checklist. |
| `crm` | As `page`, plus a bridge: `dojo.query(soql)`, `dojo.exportCsv(name, rows)`, `dojo.email(subject, name, rows)`. | The server sees which bridge calls really happened + checklist. |
| `sql` | Model returns SQL; it runs in the learner's own PostgreSQL schema as one transaction; results, schema and notes are shown. | Checks on the schema objects and results + checklist. |
| `python` | Model returns one script; it runs against the exercise's Excel files in the learner's browser (or on the server, when enabled) and shows output and produced files. | Output/file checks + checklist. |
| `agent` | A tool-calling agent works in the learner's exercise workspace (write/read files, query the org or run SQL, run Python) under a step cap; each step is shown. | Files produced, bridge calls, database objects, checklist. |

Stars: 3 for passing within 2 runs, 2 within 4, otherwise 1. Hints are revealed one at a time.

## 4. Architecture

```
Browser (SPA, vanilla TypeScript)
   │  plain HTTP (optional TLS), session cookie + CSRF header
   ▼
Forge Dojo server — one Node.js process, one bundled file (dist/dojo.cjs)
   ├─ auth        Windows domain sign-in (or local accounts)
   ├─ budget      caps, rate limits, usage ledger            ◄── every model call passes here
   ├─ ai          coach · runner · judge · agent loop
   │     └─ Forge core: Azure OpenAI client (service principal), streaming, retry, tool calling
   ├─ salesforce  built-in practice org  |  real training org (read-only, Forge adapter)
   ├─ postgres    training database: one login role + schema per learner, runs SQL as the learner
   ├─ python      server runner (off by default); normally scripts run in the browser (Pyodide worker)
   ├─ mail        SMTP relay, no credentials, to the learner's own address only
   └─ store       JSON/JSONL files under dataDir
```

- Node.js 20+. Nothing is installed at run time; the release zip needs only `node`.
- State is files: `users.json`, `settings.json`, `progress/<user>.json`, `attempts/<user>/<exercise>.jsonl`,
  `usage.jsonl`, `work/<user>/<exercise>/` (uploads and produced files), `outbox/` (demo-mode mail),
  `pg/names.json` (learner → role/schema name) and `pg-key` (key for learner database passwords),
  `course/pack.json` (the administrator's edits and added exercises, domain text, track names) and
  `course/practice.json` (the administrator's own practice data).
- The browser bundle includes Pyodide with pandas, numpy and openpyxl (`/pyodide/`, about 23 MB), served by the course itself.
- **"Power of Forge"**: the model client, service-principal sign-in, streaming, retry, the tool-calling
  agent loop pattern, the read-only Salesforce adapter with its SOQL guard, and redaction are taken
  from Forge. The course adds the exercises, the coach, budgeting and the UI.

## 5. Functional requirements

### 5.1 Sign-in
- F1. `auth.mode: "windows"`: the learner enters `DOMAIN\username` and password. The server validates
  them against the domain (PowerShell `PrincipalContext.ValidateCredentials`; the password is passed
  on standard input, never on a command line, never stored, never logged) and reads the display name
  and e-mail address from the directory.
- F2. `auth.mode: "local"`: accounts created by an admin, salted scrypt hashes. Used for demos and
  for machines outside the domain.
- F3. Only `auth.domain` is accepted. `auth.admins` lists the admin accounts. Optional `auth.allow`
  restricts sign-in to listed accounts.
- F4. Five failed attempts lock the name and the address for a growing interval.
- F5. Sessions: random 256-bit id in an HttpOnly, SameSite=Strict cookie; CSRF token on every change.

### 5.2 Exercise loop
- F10. Course map with levels, per-exercise state (locked, open, passed, stars) and overall progress.
- F11. Exercise page: mission, why it matters, success criteria, materials, progressive hints, prompt
  editor with character count, coach panel, result panel, verification panel, previous/next.
- F12. Coach returns the five rubric parts (§3.2), their sum, a verdict and at most three suggestions. It never writes the
  full prompt for the learner. Identical prompt → cached result, no second charge.
- F13. Run streams the result. The learner's prompt and the last result are kept so a page reload loses nothing.
- F14. Generated pages are served from `/play/<exercise>` with a Content-Security-Policy `sandbox`
  directive (opaque origin) and `connect-src 'none'`: no access to the course page, its cookies,
  storage or the network. They reach CRM data only through the bridge.
- F15. Attempt history per exercise (prompt, score, outcome).
- F16. Leaderboard by stars (an admin can turn it off).

### 5.3 Salesforce
- F20. Default data source is a **built-in practice org**: realistic Accounts, Contacts,
  Opportunities, Cases, Leads and Users with a small SOQL engine (fields, parent fields, WHERE,
  ORDER BY, LIMIT, COUNT/SUM/AVG/MIN/MAX with GROUP BY). No setup, nobody can break anything.
- F21. Optional **real training org**: credentials in the secrets file (`SF_TRAINING_*`, connected app
  or user name and password). Read-only: one bounded `SELECT` per call, row cap, HTTPS to a
  Salesforce host only. No DML, no deploy, no Apex. Credentials and tokens never reach the model or the browser.
- F22. The object and field list is shown on CRM exercises and given to the model.

### 5.4 Export and e-mail
- F30. `dojo.exportCsv` downloads a CSV in the browser.
- F31. `dojo.email` sends the rows as a CSV attachment through the configured SMTP relay
  (`smtp.host`, `smtp.port`, `smtp.from`; no credentials) **only to the signed-in learner's own
  address**, which must be in `smtp.allowedDomain`. Capped per learner per day. In demo mode the
  message is written to `outbox/` instead.

### 5.5 Excel and Python
- F40. Excel exercises ship sample workbooks; the learner can also upload their own (`.xlsx`, `.csv`,
  5 MB, 4 files per exercise).
- F41. With `python.enabled`, the generated script runs in a fresh temporary folder holding copies of
  the files, with a time limit, an output cap and a minimal environment. New files it writes are offered for download.
- F42. With `python.browser` (default, when `python.enabled` is off) the script runs in the learner's browser in a
  Web Worker with Pyodide. The worker removes its network functions after loading and runs under a CSP
  that allows only same-origin loading; input files are passed in and files written are passed back
  and stored in the workspace. The page stops the worker after 60 seconds or on Stop.
- F43. With both off, the script and files are downloadable and the learner confirms the run on their own machine.

### 5.5a PostgreSQL
- F45. The server connects with an admin account that has CREATEROLE (not superuser) and owns the
  training database. It creates the group `dojo_learners`, the read-only shared schema `dojo_shared`
  (practice data and finance tables, re-seeded when its version changes), and per learner a LOGIN
  role and a schema with the same name derived from the user name. Learner passwords are an HMAC of
  the role name with a server key; they never leave the server. An existing role with more rights is refused.
- F46. Every run connects as the learner with `search_path` set to their schema and a statement timeout;
  a timer also cancels the query from the admin connection. The script is split into statements and
  checked: transaction control, role/session changes, GRANT/REVOKE, COPY, LOAD, and
  CREATE/ALTER/DROP of roles, databases, schemas, extensions and similar are refused; at most 60 statements.
- F47. Name collisions: `CREATE TABLE customer` when `customer` exists becomes `customer_2` (then
  `_3`…), and later statements in the same script follow the rename; or the learner chooses to replace.
- F48. Limits (admin-editable): tables, columns per table, rows per table, total MB, seconds per run,
  rows shown. Checked inside the transaction before COMMIT; a breach rolls the whole run back.
- F49. Pages use `dojo.sql(query)` through the bridge: read-only transaction, row cap. The learner can
  reset their schema; an admin reset of a learner also resets it.

### 5.6 Agent exercises
- F50. Tools: `write_file`, `read_file`, `list_files`, `query_org` (or `run_sql` on PostgreSQL exercises), `run_python` (when Python runs in the browser, the server waits for the learner's page to run it), `finish`.
  All file access is confined to the exercise workspace. Step cap and token cap per run.
- F51. The learner can supply *rules* (standing instructions) separately from the task, to see how rules change behaviour.
- F52. If the workspace holds `index.html` after the run, it is previewed like a page exercise.

### 5.7 Admin
- F60. Overview: spend today and this month against caps, calls, active learners, passes per level, most expensive learners and exercises.
- F61. Learners: progress, stars, tokens, last seen; open one to read their attempts; disable; reset; personal daily cap.
- F62. Settings changed at run time: pause AI, caps, open all levels, leaderboard on/off, announcement banner, track modes, database limits.
- F63. Enable or disable single exercises.
- F64. **Course editor.** Edit any built-in exercise (only the changed fields are stored; "back to the
  original" removes them), add exercises, copy one as new, delete added ones. Every save is validated:
  id, level 1–5, kind, track (SQL only on the postgres track), lengths, list sizes, check patterns
  must be valid regular expressions. A stored edit that no longer validates falls back to the
  built-in version instead of breaking the course.
- F65. **Domain description** (up to 2,000 characters) replaces the built-in "Salesforce Sales Cloud"
  wording for the coach, the runner, CRM pages and agents, and is added as team context on the Excel
  and PostgreSQL tracks.
- F66. **Own practice data.** The administrator uploads a JSON file of objects, fields and made-up rows
  (§README "Make it your own"); the built-in SOQL engine then serves those objects, including custom
  `__c` fields and `__r` relationships and dates relative to today. Checked on upload (names, types,
  lookups point to existing rows, limits). With a real training org it only describes the objects.
- F67. **Export / import** the whole course pack as JSON (import validates every exercise and replaces the pack).

## 6. Cost control

Every model call goes through one gate that refuses before any token is spent:

| Control | Default |
|---|---|
| Global monthly cap (USD) | 150 |
| Global daily cap (USD) | 15 |
| Per-learner daily tokens | 200,000 |
| Coach checks per exercise per day | 10 |
| Runs per exercise per day | 6 (agent: 3) |
| Requests per learner per minute | 6, and one call in flight per learner |
| Prompt length | 4,000 characters |
| Output tokens per call | coach 1,200 · judge 1,000 · run 6,000 · agent step 6,000 (reasoning deployments count reasoning tokens here) |
| Agent steps per run | 8 |
| Kill switch | "Pause AI" in the admin page |

- Coach and judge use the cheaper deployment (`AZURE_OPENAI_SUBAGENT_DEPLOYMENT_NAME`) when one is set.
- Usage is recorded per call (learner, exercise, purpose, tokens, cost from `pricing`) in an
  append-only ledger and shown to the learner as a daily "fuel" gauge.
- Cost is computed from the rates you enter in `pricing`; with rates at zero the USD caps cannot
  work, so the server warns at start and only the token caps apply.
- Material and system prompts are short and stable so Azure prompt caching applies.

## 7. Security

- S1. The site is plain HTTP by default, as requested. **Consequence:** domain passwords and session
  cookies cross the network unencrypted between the laptop and the server. `tls` (a `.pfx`, or
  certificate and key) can be set in the config with no other change, and should be before wide use.
- S2. Model credentials, Salesforce credentials and tokens stay in the server's secrets file. They
  are never sent to the browser, the model, a log or the usage ledger.
- S3. Model output is untrusted: pages run in a sandboxed frame with no network; Markdown is sanitised.
- S3a. Browser Python runs on the learner's own machine with no network access from the script.
- S3b. SQL runs with the learner's own database role, which owns only its schema and can read only the
  shared schema; the course's admin account is never used to run learner SQL.
- S4. Running generated Python on the server is real code execution there. It is off by default; when on,
  run the service under a dedicated least-privilege account. The time limit and temporary folder
  limit accidents, not a determined attacker.
- S5. Learner text is passed to the model as the user message; the exercise's system prompt keeps the
  model on the exercise and refuses unrelated work, which also protects the budget.
- S6. Uploads: extension and size checked, stored under the learner's workspace with a sanitised name.
- S7. Mail goes only to the learner's own address in the allowed domain.

## 8. User interface

- Modern single-page app; light theme in blue, dark theme in navy; follows the system setting, with a toggle.
- Works at laptop and tablet widths. Keyboard: Ctrl+Enter runs, Ctrl+Shift+Enter asks the coach.
- Screens: sign-in · course map · exercise · leaderboard · admin (overview, learners, exercises, settings).
- A banner states demo mode, paused AI or an exhausted budget wherever that affects the learner.

## 9. Configuration

`dojo.config.json` (non-secret) and a secrets file (`envFile`) holding the Azure OpenAI connection and,
optionally, `SF_TRAINING_*` and `PG_TRAINING_*`. See `dojo.config.example.json` and `.env.example`.

## 10. Hosting on Windows Server

1. Install Node.js 20+. Extract the release zip (for example `D:\ForgeDojo\app`).
2. Create `dojo.config.json` and the secrets file.
3. `node dist\dojo.cjs start --config D:\ForgeDojo\dojo.config.json`
4. `scripts\install-windows.ps1` registers it as a startup task under a service account.
5. Open the port to the office subnet only.

`--demo` runs everything with a scripted model, local accounts and the practice org, for a first look.

## 11. Acceptance

- A learner can sign in, complete an exercise of each kind and see progress and stars.
- With a cap reached, the next model call is refused with a clear message and no call is made.
- A generated page cannot read the course page or call the network.
- A CRM exercise can load, export and e-mail practice-org data to the learner's own address.
- An admin can see spend, pause AI and read a learner's attempts.
- A learner chooses tracks at first sign-in and sees only those exercises plus the mandatory ones.
- Two learners can each create a table `customer` without error, cannot see each other's, and a
  second `customer` from the same learner becomes `customer_2`. A run over a limit is rolled back.
- A browser Python script cannot reach the network.
- Every coach result has the same five parts; the score is their sum.
- An administrator can change a mission's text and criteria, add an exercise, and point CRM missions
  at their own objects, without changing code; learners see the change immediately.

## 12. Not in version 0.3

Single sign-on (Kerberos/NTLM without typing a password), certificates of completion, team
competitions, server-side voice.
