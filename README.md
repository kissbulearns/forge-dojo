# Forge Dojo

**An AI adoption course you do, not read.** Sixty hands-on missions in tracks the learner chooses, that take a CRM support and
delivery team from "I type a question into a chat box" to "an agent hands me a working tool from one
prompt".

Every mission is one page with the same loop:

1. **Mission** — something concrete to produce: an answer, a SOQL query, a page, a game, a script, a small tool.
2. **Prompt** — the learner writes it. Nothing is pre-filled.
3. **Coach** — a cheap model call reviews the *prompt* (not the answer) on the same five parts in every
   exercise — goal, reader and context, output shape, limits and examples, check — 20 points each, plus
   what to try next.
4. **Run** — the prompt is executed for real. Text appears; pages and games run in the page; SQL runs
   in the learner's own database schema; Python runs on the Excel files in the learner's browser; an
   agent works step by step in its own workspace.
5. **Check** — automatic checks plus the learner's own tests. Stars for getting there in few runs.

| Level | Theme | Missions |
|---|---|---|
| 1 | **Ask well** — audience, context, format, examples, constraints, iterating | 10 |
| 2 | **Work output** — SOQL or SQL, formulas, validation rules, JSON extraction, triage, user stories, logs | 13 |
| 3 | **Build small things** — tools and games: calculator, checklist, quiz, arcade game, debugging | 10 |
| 4 | **Your data** — pages that read the org or the database, export and e-mail; SQL views and functions; Python that compares and cleans workbooks | 18 |
| 5 | **Agentic** — plan first, standing rules, investigate with data, write-run-check, capstone | 9 |

### Tracks

| Track | Missions | Default |
|---|---|---|
| Core (prompting, building, agents) | 28 | always |
| ☁️ Salesforce (SOQL, CRM pages, org agents) | 15 | mandatory |
| 📊 Excel and Python | 7 | optional |
| 🐘 PostgreSQL (tables, views, reconciliation, indexes, functions, a database agent) | 10 | optional, needs a training database |

The administrator sets each track to **mandatory**, **optional** or **off**. At first sign-in a learner
picks their optional tracks; they can change them any time under **My tracks** (progress is kept). A
learner sees the core missions, the mandatory tracks and the tracks they chose. A level opens when 70%
of *their* missions in the previous level are passed. See [SPEC.md](SPEC.md) for the full specification.

## Try it (demo mode)

Needs Node.js 20 or later.

```bash
npm ci
npm run build
node dist/dojo.cjs start --demo
```

Open <http://localhost:8790>, paste the setup token printed in the console, and create the
administrator. Demo mode uses a scripted model (no Azure calls, no cost), local accounts, the built-in
practice org, and writes e-mails to an `outbox` folder instead of sending them.

## What is in the box

- **Prompt coach** with one yardstick for every exercise (five parts, 20 points each, shown as bars)
  and three concrete suggestions — it never writes the prompt for you.
- **Course editor** on the Admin page: change any mission, its criteria and hints, add your own
  exercises, describe your own CRM, and upload your own practice data (see "Make it your own").
- **Generated pages run in the page**, isolated: the server sends them with a Content-Security-Policy
  `sandbox` (opaque origin, no network, no storage, no access to the course page or its cookies).
- **CRM bridge** for generated pages: `dojo.query(soql)`, `dojo.exportCsv(name, rows)`,
  `dojo.email(subject, name, rows)`. Calls are real, and the server sees them — that is how
  "the page really queried the org" and "the page sent the e-mail" are verified.
- **Built-in practice org**: realistic Accounts, Contacts, Opportunities, Cases, Leads and Users
  with a SOQL engine (relationships, WHERE, date literals, GROUP BY with COUNT/SUM/AVG/MIN/MAX,
  ORDER BY, LIMIT). Nobody can break it and no setup is needed. A real **training org** can be used
  instead (read-only).
- **A PostgreSQL schema per learner** (see below): the learner's SQL really runs, in their own
  schema, inside limits; a read-only shared schema holds the same practice data plus finance tables.
- **Python in the browser** ([Pyodide](https://pyodide.org), with pandas and openpyxl) — see below.
- **Sample workbooks** with deliberate differences and duplicates for the Excel missions; learners
  can upload their own.
- **Agent** with tools (list/read/write files, query the org or run SQL, run Python, finish), a step cap,
  optional standing **rules** (like Cursor rules), and a live step list.
- **Admin**: spend today and this month against caps, pause AI, per-learner progress and prompts,
  per-learner daily caps, switch exercises off, open all levels, announcement banner, leaderboard on/off.
- **Light theme in blue, dark theme in navy**, following the system setting, with a toggle.

## Cost control

Every model call passes one gate that refuses **before** any token is spent:

| Control | Default |
|---|---|
| Monthly cap (USD), all learners | 150 |
| Daily cap (USD), all learners | 15 |
| Tokens per learner per day (the "fuel" gauge) | 200,000 |
| Coach checks per exercise per day | 10 |
| Runs per exercise per day (agent runs) | 6 (3) |
| Requests per learner per minute; one call at a time per learner | 6 |
| Longest prompt | 4,000 characters |
| Agent turns per run | 8 |
| Pause AI | one click on the Admin page |

All of these can be changed on the Admin page while it runs. Notes:

- **Enter your Azure rates under `pricing`.** Cost is computed from them; at zero the USD caps cannot
  work and only the token caps apply (the server and Admin page warn about this).
- **Set `AZURE_OPENAI_SUBAGENT_DEPLOYMENT_NAME`** to a small, cheap deployment. The coach and the
  judge — most of the calls — use it. Give it its own `lightInputPerMillion` / `lightOutputPerMillion`.
- A cap is checked before each call, so one call can overshoot it by at most one reply.
- Rough sizing: a coach check is about 1–2k tokens, a text run 2–4k, a page run 4–10k, an agent run
  20–60k. Fifty learners doing a few missions a day at the default caps stays inside the daily cap at
  typical small-model prices — but check with your own rates.

## Install on a Windows server

1. Install Node.js 20 or later. Download the release zip and extract it (for example to `D:\ForgeDojo\app`).
   No `npm` is needed with the release zip.
2. Copy `dojo.config.example.json` to `D:\ForgeDojo\dojo.config.json` and edit it (below).
3. Copy `.env.example` to the path in `envFile` (for example `D:\ForgeDojo\secrets\.env`), fill in the
   Azure OpenAI values, and restrict the file to the service account.
4. First run by hand: `node dist\dojo.cjs start --config D:\ForgeDojo\dojo.config.json`
5. Sign in with an account listed in `auth.admins`, open **Admin**, check the AI status and caps.
6. For unattended running, `scripts\install-windows.ps1` registers a startup task under a service
   account. Read it first.
7. Ask for an inbound firewall rule on the port, limited to the office subnet.

### Configuration

| Key | Meaning |
|---|---|
| `dataDir` | All state: users, progress, attempts, usage ledger, workspaces, outbox. Back it up. |
| `host`, `port` | `0.0.0.0` listens on all interfaces; default port 8790. |
| `envFile` | The secrets file (Azure OpenAI, optional training org). |
| `auth.mode` | `windows`: sign in with `DOMAIN\user` and the Windows password, checked against Active Directory. `local`: accounts created in the Admin page. |
| `auth.domain` | The only domain accepted, e.g. `corp.example.com`. |
| `auth.admins` | Accounts that get the admin role, e.g. `CORP\your.name`. |
| `auth.allow` | Optional list of accounts allowed to sign in. Empty = everyone in the domain. |
| `budget` | The caps above. |
| `pricing` | Your per-million-token rates (main and `light`). |
| `model.reasoningEffort` | For reasoning deployments: `low` keeps cost and latency down. |
| `salesforce.source` | `practice` (built in) or `org` (the training org in the secrets file, alias `training`). |
| `smtp` | `host`, `port`, `from`, `allowedDomain`. No credentials: an internal relay. Mail only goes to the signed-in learner's own address in `allowedDomain`. Without `smtp`, mail is written to `dataDir\outbox`. |
| `python.browser` | Run generated scripts in the learner's browser (default `true`). See "Python in the browser". |
| `python.enabled` | Run generated scripts on the server instead (needs Python with `pandas` and `openpyxl`). Off by default; takes precedence over `python.browser`. |
| `postgres.limits` | Defaults for the PostgreSQL track: `maxTables`, `maxColumns` (per table), `maxRows` (per table), `maxMb`, `timeoutSeconds` (per run), `resultRows` (shown). The Admin page can change them while it runs. |
| `tls` | `{ "pfx", "passphraseEnv" }` or `{ "cert", "key" }` to serve HTTPS. |

### Windows sign-in

With `auth.mode: "windows"`, the server checks `DOMAIN\user` and the password with
`System.DirectoryServices.AccountManagement` in a PowerShell child process. The password is passed on
standard input — never on a command line — and is never stored or logged. Display name and e-mail
come from the directory. The server must be domain-joined (or able to reach a domain controller).
Five failed attempts lock the name and the address for a growing interval.

## Python in the browser

Python missions and the agent's `run_python` tool run the script in the learner's own browser, in a
Web Worker with Pyodide (Python compiled to WebAssembly) and pandas, numpy and openpyxl. Nothing runs
on the server, so it is on by default and the missions stay hands-on.

- **Works offline.** The build puts the runtime and the packages (about 23 MB) into `dist/web/pyodide`;
  the course serves them itself. The browser downloads them once and then caches them. The first run
  takes a few seconds longer.
- **No network for the script.** After loading, the worker removes `fetch`, `XMLHttpRequest`,
  `WebSocket` and the like, and the worker runs under a strict Content-Security-Policy. A script cannot
  call the course API or anything else. Input workbooks are handed in; files it writes are handed back.
- **Time limit**: after 60 seconds the page stops the worker (the Stop button does the same).
- **Build note:** `npm run build` downloads the package wheels once (from the Pyodide CDN and PyPI),
  checks each against a pinned SHA-256, and keeps them in `.cache/pyodide`. The release zip already
  contains them.

## PostgreSQL track

The course gives each learner a **login role and a schema of the same name** (for example
`dojo_corp_jdoe`) in one training database, and runs every SQL statement **as that learner**:

- **Isolation.** A learner owns only their schema. Other learners' schemas are not visible. The shared
  schema `dojo_shared` (practice CRM data plus finance customers and invoices) is read-only.
- **Same names, no errors.** If a learner creates `customer` twice, the second one becomes
  `customer_2` (then `_3`…) and the page says so. Or they tick **Replace mine** to drop and re-create.
- **Limits** (Admin page): tables, columns per table, rows per table, total MB, seconds per run, rows
  shown. Each run is one transaction; limits are checked before commit, and a run that breaks one is
  rolled back.
- **Refused statements:** transactions, `SET ROLE`/`SESSION AUTHORIZATION`, `GRANT`/`REVOKE`, `COPY`,
  roles, databases, schemas, extensions and the like. Pages (`dojo.sql`) can only read.
- **Reset** on the exercise page (or by the admin) drops and re-creates the learner's schema.

One-time setup by the database administrator (PostgreSQL 13 or later):

```sql
CREATE ROLE dojo_admin LOGIN CREATEROLE PASSWORD '…';      -- not SUPERUSER
CREATE DATABASE dojo_training OWNER dojo_admin;
\c dojo_training
REVOKE ALL ON DATABASE dojo_training FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;                -- default from PostgreSQL 15
```

Put the connection in the secrets file (`PG_TRAINING_HOST`, `_PORT`, `_DATABASE`, `_USER`,
`_PASSWORD`, `_SSL`, or one `PG_TRAINING_URL`). The course creates the group role `dojo_learners`,
the shared schema and each learner's role on first use. Learner passwords are derived on the server
from a key in `dataDir` and never leave it; learners never see connection details. The course refuses
to take over an existing role that has more rights than a learner role. Use a database that holds
nothing else.

## Make it your own

Everything below is done on **Admin → Course** and stored in the data folder (`course/`), never in the
code, so missions about your own systems stay private.

- **Your team and system.** One paragraph the coach and the model are given instead of "Salesforce
  Sales Cloud", e.g. *"Support for our CRM built on Salesforce. We use custom objects for work orders
  and engineers, not leads or opportunities."* You can also rename the tracks (e.g. "Our CRM").
- **Edit any exercise**: title, mission, why it matters, *what good looks like* (the coach and the
  judge grade against these), hints, checklist, material. Built-in exercises keep their original, so
  **Back to the original** is one click. Advanced: automatic checks (regular expressions), sample
  files, agent workspace files.
- **Add your own exercises**, or **Copy as new** from an existing one; pick the level, track and kind.
- **Hide** any exercise with its checkbox.
- **Export / import** the whole course pack as one JSON file, to move it to another server or keep it
  in a private repository.
- **Your own practice data.** CRM pages, SOQL missions and agents query a built-in practice org with
  Sales Cloud objects. Upload a JSON file with your objects, fields and **made-up** rows and they query
  those instead. Start from **Download example**:

  ```json
  { "version": 1,
    "objects": {
      "Account": { "fields": [{ "name": "Name", "type": "string" }], "rows": [{ "Id": "ACC-1", "Name": "Bluepeak Logistics" }] },
      "Work_Order__c": {
        "fields": [{ "name": "Account__c", "type": "reference", "to": "Account" },
                   { "name": "Due_Date__c", "type": "date" },
                   { "name": "Status__c", "type": "picklist", "values": ["Open", "Done"] }],
        "rows": [{ "Account__c": "ACC-1", "Due_Date__c": "@today-3", "Status__c": "Done" }] } } }
  ```

  Lookups end in `Id` (`AccountId` → `Account.Name`) or `__c` (`Account__c` → `Account__r.Name`).
  Dates like `@today-30` stay relative, so `THIS_MONTH` and `LAST_N_DAYS` keep returning rows. Field
  types: string, email, phone, picklist, number, currency, percent, date, datetime, boolean,
  reference. Limits: 30 objects, 80 fields each, 5,000 rows each. With a real training org
  (`salesforce.source: "org"`) the file is used only to describe your objects to the model.

## Security notes — read before rollout

- **Plain HTTP means Windows passwords cross the network unencrypted.** That was the requested setup,
  and the page says so. Anyone who can capture traffic on that network segment can read them. Setting
  `tls` (an internal certificate is enough) removes this with no other change; do it before wide use.
- Model credentials and training-org credentials stay in the secrets file. They never reach the
  browser, the model, the logs or the usage ledger.
- Generated pages are isolated by the CSP `sandbox` header: opaque origin, `connect-src` none, no
  storage. They reach data only through the bridge, which applies the same SOQL guard, row cap and
  rate limit as everything else.
- Python in the browser runs on the learner's own PC with the learner's own data; it cannot reach the
  network. Turning `python.browser` off makes learners download scripts and run them themselves.
- **`python.enabled` is code execution on the server**, with code a model wrote from a learner's
  prompt. It runs in a fresh temporary folder with a time limit and a minimal environment — that
  limits accidents, not a determined person. Use a dedicated least-privilege service account, or
  leave it off.
- Administrators can read every learner's prompts; the sign-in page tells learners so.
- Course packs and practice data are written by administrators only, checked on upload, and stay
  in the data folder. Use made-up rows in practice data, never real customer records.
- Uploaded workbooks are sent to the model only as file names, column names and three sample rows.
  Ask learners to use anonymised data anyway.

## Status

Version 0.3. Tested on macOS in demo mode (all six exercise kinds, tracks, bridge query/SQL/e-mail,
Python in the browser, agent workspace, admin, both themes), against a local PostgreSQL 14, and by
the unit tests. **Not yet run:** Windows sign-in against a real domain, the install script, a real
Azure OpenAI deployment, a real training org, a managed PostgreSQL server and a real SMTP relay. Treat the first office run as a test.

## Development

```bash
npm run typecheck
npm test
npm run build
```

The PostgreSQL tests run only when `DOJO_TEST_PG` points to a throwaway database whose user has
CREATEROLE (for example `DOJO_TEST_PG=postgres://dojo_admin:…@127.0.0.1:5544/dojo_training npm test`);
they create and drop roles and schemas.

`src/course` holds the 60 built-in exercises and the scoring rubric; `src/server` the server (auth, budget, AI, practice org,
training database, tracks, bridge, mail, Python); `src/web` the UI. The Azure OpenAI client and the read-only Salesforce adapter
come from the Forge projects.

## Licence

Apache-2.0. See [LICENSE](LICENSE).
