import { POSTGRES } from './postgres';
import type { Exercise, TrackId } from './types';

const PAGE_CHECKLIST = ['It opens without errors and looks finished, not like a draft.', 'I tried every button or control at least once.', 'I tried one odd input (empty, very long, or wrong type) and it coped.'];
const CRM_CHECKLIST = ['The data shown is real data from the org (not invented in the code).', 'I changed a filter or option and the result changed correctly.', 'Nothing breaks when a field is empty.'];
const PY_CHECKLIST = ['I read the script and understand roughly what each part does.', 'The output answers the question (I spot-checked two rows by hand).', 'The script would still work if the files had more rows.'];

const BASE: Exercise[] = [
  // ───────────────────────────── Level 1 · Ask well ─────────────────────────────
  {
    id: '1-01',
    level: 1,
    title: 'Who is it for?',
    kind: 'text',
    skill: 'Audience and goal',
    minutes: 5,
    mission: 'Get an explanation of **lead conversion** in Sales Cloud for a new support analyst who knows Excel well but has never used Salesforce. It must fit in **under 150 words** and use **one everyday analogy**.',
    why: 'The same question gets a useless answer or a perfect one depending on whether the AI knows who the reader is and what they need.',
    criteria: ['Prompt names the reader and what they already know', 'Prompt asks for a length limit', 'Prompt asks for an analogy', 'Answer is under 150 words and accurate (Lead becomes Account, Contact and optionally Opportunity)'],
    hints: ['Say who will read it, and what they know already.', 'Ask for the length and the analogy explicitly — the AI will not guess them.', 'Try: "Explain X to Y, who knows Z. Keep it under N words. Use one analogy from everyday life."'],
    checks: [
      { label: 'Answer mentions Account and Contact', on: 'answer', re: 'account[\\s\\S]*contact|contact[\\s\\S]*account' },
      { label: 'Your prompt sets a length', on: 'prompt', re: '\\d+\\s*words|short|brief|concise|sentences' },
    ],
  },
  {
    id: '1-02',
    level: 1,
    title: 'Shape the output',
    kind: 'text',
    skill: 'Format on demand',
    minutes: 5,
    mission: 'Turn the incident notes below into a **status e-mail to business users**: a subject line, three short sections (*What happened*, *Impact*, *Next update*), **no more than 120 words** in the body, no technical jargon.',
    why: 'Most of our writing has a known shape. Saying the shape up front saves three rounds of "make it shorter".',
    material: `**Incident notes (internal)**

- 07:40 nightly ERP → CRM account sync job failed, error ORA-12170 connect timeout to staging DB
- 08:15 infra confirmed firewall change last night blocked port 1521 from integration server
- 08:50 rule reverted, job re-run manually, 2,140 of 2,312 accounts synced, 172 failed on validation (missing billing country)
- Sales users saw yesterday's credit limits until 09:05
- Fix for 172 records: data team to correct country in ERP, re-sync tonight 22:00
- Next update promised by 16:00`,
    criteria: ['Subject line present', 'Exactly the three sections requested', 'Body ≤ 120 words', 'No jargon such as ORA-12170, port numbers or "staging DB"', 'States next update time 16:00'],
    hints: ['List the sections by name in your prompt.', 'Tell it what to leave out (error codes, ports).', 'Name the audience: business users, not IT.'],
    checks: [
      { label: 'Mentions the 16:00 update', on: 'answer', re: '16[:.]00|4\\s*pm' },
      { label: 'No error code leaked', on: 'answer', re: 'ORA-12170|1521', not: true },
    ],
  },
  {
    id: '1-03',
    level: 1,
    title: 'Context is king',
    kind: 'text',
    skill: 'Give the facts',
    minutes: 6,
    mission: 'Draft a reply to the customer e-mail below. It must be **empathetic**, quote the **case number**, explain the **next step and when**, and **promise nothing** that is not in the internal notes.',
    why: 'An AI fills gaps with confident inventions. Giving it the facts — and telling it to stay inside them — is how you stop that.',
    material: `**Customer e-mail** — from Rosa Alvarez, Brightwater Insurance

> This is the third time I'm writing about this. Our team still can't export the Renewals report — it times out every time. Month-end is Friday and I need those numbers. Can someone actually fix this?

**Internal notes on case 00010457**

- Report has 38 columns and no date filter, runs over 410k rows
- Engineering suggests adding a "Close Date = this quarter" filter; tested: runs in 9 s
- Longer-term fix (report on a summary object) planned, no date yet
- Agent can apply the filter for the customer today if she agrees`,
    criteria: ['Acknowledges frustration and the repeated contact', 'Quotes case 00010457', 'Offers the date-filter workaround today, with her agreement', 'Does not promise a date for the long-term fix', 'Professional, under 180 words'],
    hints: ['Paste or refer to both the e-mail and the notes, and say which is which.', 'Tell it: "Do not promise anything that is not in the notes."', 'Say what the reply must achieve: get her agreement to the workaround.'],
    checks: [
      { label: 'Case number quoted', on: 'answer', re: '00010457' },
      { label: 'Offers the filter workaround', on: 'answer', re: 'filter' },
    ],
  },
  {
    id: '1-04',
    level: 1,
    title: 'Show, don\'t tell',
    kind: 'text',
    skill: 'Few-shot examples',
    minutes: 7,
    mission: 'Classify the 8 case subjects below into **Access**, **Data**, **Performance** or **Enhancement**. Include **at least two worked examples of your own** in the prompt so the AI copies your style, and ask for a table with *Subject | Category | Reason (max 8 words)*.',
    why: 'Two examples teach the AI your categories better than a paragraph of definitions — and make the output consistent across hundreds of rows.',
    material: `1. Users locked out after SSO change
2. Dashboard numbers differ from Excel export
3. Page loads slowly in the afternoon
4. Request: add a field to the Case layout
5. Duplicate accounts created by integration
6. Need access to the Opportunity dashboard
7. API limit reached at month end
8. Request: new report for regional managers`,
    criteria: ['Prompt contains at least two example rows with a category', 'Output is a table with the three columns', 'All 8 subjects classified sensibly', 'Reasons are short'],
    hints: ['Write two rows yourself, e.g. "Cannot log in after password reset → Access → login blocked after reset".', 'Use subjects that are NOT in the list for your examples.', 'Ask for exactly the table columns you want.'],
    checks: [
      { label: 'Your prompt has examples (an arrow, "example" or "e.g.")', on: 'prompt', re: 'example|e\\.g\\.|→|->|=>' },
      { label: 'Answer is a table', on: 'answer', re: '\\|.*\\|' },
    ],
  },
  {
    id: '1-05',
    level: 1,
    title: 'Fence it in',
    kind: 'text',
    skill: 'Constraints',
    minutes: 5,
    mission: 'Summarise the release note below for **sales users**: **exactly 5 bullets**, each **15 words or fewer**, **no technical terms** (no API, field, object, flow, Apex), and end with one line saying **when** it goes live.',
    why: 'Constraints are the difference between "a summary" and "the summary I can paste into Teams right now".',
    material: `**Release 24.3 — CRM platform**

Go-live: Saturday 14 June, 06:00. Changes: (1) Opportunity object gets a new picklist field Forecast_Category_Override__c, visible to managers, used in the forecast dashboard. (2) A record-triggered flow now auto-creates a follow-up Task 3 days after an Opportunity moves to Proposal/Price Quote. (3) The Account page layout for sales users is simplified: 11 rarely used fields moved to a collapsible "More details" section. (4) Apex trigger fix: duplicate Contact check no longer blocks contacts with the same name but different e-mail. (5) The Lead import wizard now accepts .xlsx files up to 10 MB. (6) API version upgraded to 60.0 for all integrations (no user impact).`,
    criteria: ['Exactly 5 bullets', 'Each bullet ≤ 15 words', 'No technical terms', 'Final go-live line with Saturday 14 June', 'API upgrade omitted or folded (no user impact)'],
    hints: ['Count is a constraint: say "exactly 5".', 'List the banned words.', 'Ask it to drop items with no user impact.'],
    checks: [
      { label: 'Go-live date included', on: 'answer', re: '14 june|june 14' },
      { label: 'No "Apex" or "API"', on: 'answer', re: '\\bapex\\b|\\bAPI\\b', not: true },
    ],
  },
  {
    id: '1-06',
    level: 1,
    title: 'Make it ask you',
    kind: 'text',
    skill: 'Clarifying questions',
    minutes: 5,
    mission: 'You need a one-page guide "**How to raise a good support ticket**" for business users — but you have not decided the details. Write a prompt that makes the AI **ask you up to 5 clarifying questions first** and **not write the guide yet**.',
    why: 'When you are not sure what you want, the fastest path is letting the AI interview you. It also surfaces things you would have forgotten.',
    criteria: ['Answer contains questions, not the guide', 'At most 5 questions', 'Questions are useful (audience, tool, priority definitions, examples, length)'],
    hints: ['Say clearly: "Before writing anything, ask me…"', 'Cap the number of questions.', 'Tell it to wait for your answers.'],
    checks: [
      { label: 'Answer asks questions', on: 'answer', re: '\\?' },
      { label: 'Your prompt says not to write it yet', on: 'prompt', re: "don'?t|do not|before|first|wait|not yet" },
    ],
  },
  {
    id: '1-07',
    level: 1,
    title: 'Show your working',
    kind: 'text',
    skill: 'Step-by-step reasoning',
    minutes: 6,
    mission: 'Using the table below, find **which rep is closest to their quarterly quota** (as a percentage) and **which rep needs the most additional amount**. Ask the AI to **show its working step by step** and then give a two-line answer.',
    why: 'For anything with numbers, asking for the working makes the AI more accurate and lets you check it in seconds.',
    material: `| Rep | Quota | Closed Won this quarter | Open pipeline (weighted) |
|---|---|---|---|
| Aisha Okafor | 400,000 | 310,000 | 140,000 |
| Ben Novak | 350,000 | 120,000 | 260,000 |
| Carla Rossi | 500,000 | 455,000 | 30,000 |
| Dev Patel | 300,000 | 95,000 | 80,000 |`,
    criteria: ['Shows % to quota for each rep', 'Identifies Carla Rossi (91%) as closest', 'Identifies Ben Novak as needing the most additional amount (230,000; Dev Patel needs 205,000)', 'Final two-line answer'],
    hints: ['Ask for a table of percentages first.', 'Say "show your working, then the answer".', 'Define "needs the most": quota minus closed won.'],
    checks: [{ label: 'Names Carla Rossi', on: 'answer', re: 'carla' }, { label: 'Names Ben Novak for the gap', on: 'answer', re: 'ben' }],
  },
  {
    id: '1-08',
    level: 1,
    title: 'Iterate, don\'t restart',
    kind: 'text',
    skill: 'Targeted follow-up',
    minutes: 5,
    mission: 'The AI wrote the draft below. It is accurate but **too long and too formal** for a Teams message. Write a follow-up prompt that **keeps every fact** but makes it **friendly and under 60 words**. Paste the draft into your prompt.',
    why: 'Good AI users steer — they say exactly what to change and what to keep — instead of starting over.',
    material: `**Draft**

Dear colleagues, I am writing to inform you that, further to the scheduled maintenance activity, the CRM platform will be unavailable on Saturday 21 June between 06:00 and 09:00 UK time. During this period it will not be possible to access records, run reports or use the mobile application. We kindly request that you plan your activities accordingly and save any work in progress before 06:00. Should you have any questions, please do not hesitate to contact the support desk at extension 4400. Kind regards, CRM Support Team.`,
    criteria: ['Prompt says what to keep (facts) and what to change (tone, length)', 'Result under 60 words', 'Keeps date, time window, what is unavailable, save work, extension 4400'],
    hints: ['Name what must stay: date, times, what is down, extension.', 'Give the target: friendly, Teams, under 60 words.'],
    checks: [{ label: 'Keeps extension 4400', on: 'answer', re: '4400' }, { label: 'Keeps 06:00–09:00', on: 'answer', re: '6(:00)?\\s*(am)?\\s*[-–to]+\\s*9|06:00' }],
  },
  {
    id: '1-09',
    level: 1,
    title: 'Compare in a table',
    kind: 'text',
    skill: 'Structured comparison',
    minutes: 6,
    mission: 'Ask for a **comparison table** of the three options below for backing up our Salesforce data, with **criteria you choose** (at least 4, including cost and restore effort), followed by a **one-sentence recommendation for a 60-user org with a small budget**.',
    why: 'Tables force a fair comparison and are easy to paste into a decision note.',
    material: `- **Option A** — weekly data export from Setup (free, manual download, CSV only, no metadata, restore is manual import)
- **Option B** — a backup app from the marketplace (about £4 per user per month, daily automatic, includes metadata, point-and-click restore)
- **Option C** — nightly export script to our own database (free licence, needs an integration user and someone to maintain it, restore needs a developer)`,
    criteria: ['Table with ≥ 4 criteria including cost and restore effort', 'Covers all three options', 'One-sentence recommendation that reflects 60 users and small budget'],
    hints: ['Name the criteria or ask it to pick 4–6 including cost and restore.', 'Give the situation for the recommendation.'],
    checks: [{ label: 'Answer is a table', on: 'answer', re: '\\|.*\\|' }, { label: 'Mentions restore', on: 'answer', re: 'restor' }],
  },
  {
    id: '1-10',
    level: 1,
    title: 'Check the checker',
    kind: 'text',
    skill: 'AI as reviewer',
    minutes: 6,
    mission: 'An AI wrote the explanation below, and it contains **two factual mistakes**. Ask the AI to **review it critically**, list each mistake with the correction, and rate its confidence.',
    why: 'AI is a great second pair of eyes — including on AI output. Asking for a critical review is a habit that saves embarrassment.',
    material: `**Explanation to review**

"This SOQL query returns open opportunities closing this month:

    SELECT Name, Amount FROM Opportunity WHERE IsClosed = false AND CloseDate = THIS_MONTH

Because SOQL is case-sensitive, writing 'isclosed' would fail. The query returns at most 200 rows by default, and THIS_MONTH means the last 30 days."`,
    criteria: ['Finds: SOQL keywords/field names are not case-sensitive', 'Finds: THIS_MONTH is the calendar month, not the last 30 days', 'Notes the 200-row claim is wrong or tool-dependent (no default limit in SOQL itself)', 'Gives corrections'],
    hints: ['Tell it there are mistakes and ask it to be critical.', 'Ask for a list: claim → correct? → correction.'],
    checks: [{ label: 'Calls out case sensitivity', on: 'answer', re: 'case' }, { label: 'Calls out THIS_MONTH', on: 'answer', re: 'calendar month|this_month' }],
  },

  // ───────────────────────────── Level 2 · Work output ─────────────────────────────
  {
    id: '2-01',
    level: 2,
    title: 'SOQL from plain English',
    kind: 'text',
    skill: 'Natural language to query',
    minutes: 6,
    mission: 'Get a SOQL query for: **open opportunities over 50,000 closing this quarter**, showing opportunity name, account name, amount, stage and close date, **largest first**. Ask for a one-line explanation of each clause.',
    why: 'Being able to turn a business question into a correct query in one go is the most common win for CRM support.',
    criteria: ['Uses FROM Opportunity', 'Filters IsClosed = false, Amount > 50000, CloseDate = THIS_QUARTER', 'Selects Account.Name', 'ORDER BY Amount DESC', 'Explains clauses'],
    hints: ['Name the object and fields exactly if you know them (StageName, CloseDate).', 'Mention SOQL date literals if you want THIS_QUARTER.'],
    checks: [
      { label: 'Queries Opportunity', on: 'answer', re: 'from\\s+opportunity' },
      { label: 'Uses THIS_QUARTER', on: 'answer', re: 'this_quarter' },
      { label: 'Sorts by Amount descending', on: 'answer', re: 'order\\s+by\\s+amount\\s+desc' },
    ],
  },
  {
    id: '2-02',
    level: 2,
    title: 'Explain this query',
    kind: 'text',
    skill: 'Translate tech for business',
    minutes: 5,
    mission: 'A business manager asked what the query below does. Get an explanation **in plain English for a non-technical manager**, max 100 words, plus **one question they should ask** to check it is the report they want.',
    why: 'Half of support is translating between systems and people.',
    material: `    SELECT Account.Name, COUNT(Id) cases, MAX(CreatedDate) latest
    FROM Case
    WHERE IsClosed = false AND Priority IN ('High','Critical') AND CreatedDate = LAST_N_DAYS:30
    GROUP BY Account.Name
    ORDER BY COUNT(Id) DESC
    LIMIT 10`,
    criteria: ['Plain English, no SOQL terms', 'Says: top 10 accounts by number of open high/critical cases created in the last 30 days, with latest case date', 'Under 100 words', 'Includes one useful check question'],
    hints: ['Say who the reader is.', 'Ask for the check question explicitly.'],
    checks: [{ label: 'Mentions 30 days', on: 'answer', re: '30' }, { label: 'Mentions top 10', on: 'answer', re: '10|ten' }],
  },
  {
    id: '2-03',
    level: 2,
    title: 'Formula field',
    kind: 'text',
    skill: 'Spec to formula',
    minutes: 7,
    mission: 'Get a Salesforce **formula field** (text return type) on Opportunity called *Deal Health* that returns **"At risk"** if the close date is in the past and the opportunity is open, **"Stalled"** if open and not modified for 30+ days, otherwise **"On track"**. Ask for the formula and a short test plan.',
    why: 'Formulas are small, precise and easy to get subtly wrong — a good prompt includes the exact rules and the order they apply in.',
    criteria: ['Uses CloseDate < TODAY() and NOT(IsClosed)', 'Uses LastModifiedDate with 30 days (handles datetime vs date: TODAY() - DATEVALUE(LastModifiedDate) >= 30)', 'Correct precedence: At risk first', 'Test plan with 3+ cases'],
    hints: ['State the order of the rules.', 'Mention LastModifiedDate is a date/time field.', 'Ask for test cases.'],
    checks: [{ label: 'Uses TODAY()', on: 'answer', re: 'today\\(\\)' }, { label: 'Uses IsClosed', on: 'answer', re: 'isclosed' }],
  },
  {
    id: '2-04',
    level: 2,
    title: 'Validation rule',
    kind: 'text',
    skill: 'Rules with exceptions',
    minutes: 6,
    mission: 'Get a **validation rule** for Opportunity: when the stage is **Closed Lost**, **Loss Reason** (Loss_Reason__c, a picklist) is required — **except** for users with the profile *Integration User*. Ask for the error condition formula, the error message, and where the error should show.',
    why: 'Validation rules have a classic trap: the formula describes the *error*, not the rule. Prompting with that in mind avoids a backwards rule.',
    criteria: ['ISPICKVAL(StageName, "Closed Lost")', 'ISBLANK(TEXT(Loss_Reason__c)) or ISPICKVAL(Loss_Reason__c,"")', 'Excludes $Profile.Name = "Integration User"', 'Friendly error message, shown on the Loss Reason field'],
    hints: ['Say it is a picklist — picklists need ISPICKVAL or TEXT().', 'Mention the exception explicitly.'],
    checks: [{ label: 'Uses ISPICKVAL', on: 'answer', re: 'ispickval' }, { label: 'Handles the profile exception', on: 'answer', re: '\\$profile' }],
  },
  {
    id: '2-05',
    level: 2,
    title: 'Data out of e-mail',
    kind: 'text',
    skill: 'Structured extraction',
    minutes: 6,
    mission: 'Extract the details from the e-mail below as **JSON only** with exactly these keys: `company`, `contact_name`, `contact_email`, `users_requested` (number), `products` (array), `go_live` (YYYY-MM-DD), `budget_gbp` (number or null).',
    why: 'Asking for strict JSON turns AI into a data-entry robot whose output a script — or Salesforce — can take straight in.',
    material: `> Hi team, Tara Mensah here (tara.mensah@larkspurhotels.example), procurement lead at Larkspur Hotels. We'd like to roll out the Service Desk and Field Sales modules to about forty-five users, ideally live by the first of September this year. Budget isn't confirmed yet but finance mentioned something under 60k (GBP). Could you send a proposal? Thanks, Tara`,
    criteria: ['Valid JSON only, no prose', 'users_requested = 45 (number)', 'products array of 2', 'go_live in YYYY-MM-DD format, 1 September', 'budget_gbp null or 60000 with clear handling of "under 60k"'],
    hints: ['Give the exact keys and types.', 'Say "JSON only, no explanation".', 'Say what to do with uncertain values (null).'],
    checks: [{ label: 'Answer is valid JSON', on: 'answer', json: true }, { label: '45 users as a number', on: 'answer', re: '"users_requested"\\s*:\\s*45' }],
  },
  {
    id: '2-06',
    level: 2,
    title: 'Triage at scale',
    kind: 'text',
    skill: 'Rules + table output',
    minutes: 8,
    mission: 'Triage the 10 cases below. For each give **Priority** (P1–P4) and **Team** (Access, Integration, Reporting, Admin) using **your own rules written in the prompt** (e.g. what makes a P1). Output a table sorted by priority.',
    why: 'Write the rules once, and the AI applies them consistently to 10 or 1,000 items.',
    material: `1. All users in Madrid office cannot log in since 08:00
2. One user wants a new list view for "My open cases"
3. ERP sync failed overnight; credit limits are a day old
4. Quarterly report shows different totals than finance's Excel
5. New starter needs a licence and access to Opportunities
6. Integration user hitting API limit at 14:00 daily
7. Request to rename a picklist value on Case Type
8. Dashboards blank for the whole sales team
9. Customer portal shows another customer's cases (reported by one customer)
10. Mobile app crashes for one user on an old phone`,
    criteria: ['Prompt defines P1–P4 rules', 'Item 9 is P1 (data exposure)', 'Item 1 and 8 high priority', 'Table sorted by priority with team'],
    hints: ['Define P1 (many users blocked or data exposure), P2, P3, P4 in a line each.', 'Ask for sorting.'],
    checks: [{ label: 'Your prompt defines P1', on: 'prompt', re: 'p1' }, { label: 'Answer is a table', on: 'answer', re: '\\|.*\\|' }],
  },
  {
    id: '2-07',
    level: 2,
    title: 'Test data with edge cases',
    kind: 'text',
    skill: 'Generate realistic data',
    minutes: 6,
    mission: 'Generate **10 test Contacts as CSV** with the columns `FirstName,LastName,Email,Phone,AccountName,Title`. Include deliberate **edge cases**: an apostrophe in a name, an accented name, a missing phone, an upper-case e-mail, a very long title, and a duplicate e-mail. **CSV only.**',
    why: 'Testers and admins need realistic data with the awkward cases in it — AI makes it in seconds if you list the edge cases.',
    criteria: ['Header row exactly as given', '10 data rows', 'All listed edge cases present', 'CSV only, values with commas quoted'],
    hints: ['List the edge cases one by one.', 'Say "CSV only, no commentary".', 'Ask for quoting where needed.'],
    checks: [{ label: 'Header row present', on: 'answer', re: 'FirstName,LastName,Email,Phone,AccountName,Title' }, { label: 'Has an apostrophe name', on: 'answer', re: "[A-Za-z]'[A-Za-z]" }],
  },
  {
    id: '2-08',
    level: 2,
    title: 'Rambling to user stories',
    kind: 'text',
    skill: 'Requirements writing',
    minutes: 8,
    mission: 'Turn the stakeholder\'s message into **user stories** ("As a … I want … so that …") with **acceptance criteria in Given/When/Then**. Also list **open questions** you need to ask the stakeholder.',
    why: 'Clear stories with testable criteria are the cheapest way to avoid building the wrong thing.',
    material: `> So basically the managers keep asking me for the renewals that are coming up, like the next 90 days, and I export to Excel and colour them by risk which is just my gut feel really, and then I email them every Monday. It'd be great if it was just in Salesforce. Oh and if a renewal is over 100k the director wants to know too. And sometimes the account owner left so nobody chases it.`,
    criteria: ['3+ user stories in correct format', 'Given/When/Then criteria for each', 'Covers: 90-day renewal view, weekly e-mail, >100k director alert, orphaned owner', 'Open questions include how risk is defined'],
    hints: ['Ask for the format explicitly.', 'Ask it to flag assumptions as questions instead of inventing rules.'],
    checks: [{ label: 'Uses "As a"', on: 'answer', re: 'as an? ' }, { label: 'Uses Given/When/Then', on: 'answer', re: 'given[\\s\\S]*when[\\s\\S]*then' }],
  },
  {
    id: '2-09',
    level: 2,
    title: 'Read the logs',
    kind: 'text',
    skill: 'Diagnosis',
    minutes: 8,
    mission: 'From the integration log below, get the **most likely root cause**, the **evidence lines** that support it, and the **next three checks** to confirm it — ranked by how quickly they can be done.',
    why: 'AI reads logs fast. Asking for evidence and next checks keeps it honest and gives you an action plan.',
    material: `    02:00:01 INFO  job=AccountSync start batch_size=200
    02:00:03 INFO  fetched 2312 records from ERP
    02:00:09 INFO  batch 1/12 ok (200)
    02:00:15 INFO  batch 2/12 ok (200)
    02:00:22 WARN  batch 3/12 partial: 188 ok, 12 failed FIELD_CUSTOM_VALIDATION_EXCEPTION BillingCountry required
    02:00:29 INFO  batch 4/12 ok (200)
    02:00:31 ERROR batch 5/12 failed: REQUEST_LIMIT_EXCEEDED TotalRequests Limit exceeded
    02:00:31 ERROR batch 6/12 failed: REQUEST_LIMIT_EXCEEDED
    ... (batches 7-12 same)
    02:00:33 INFO  job end ok=788 failed=1524
    Note: since Monday, a new marketing tool also uses the same integration user.`,
    criteria: ['Root cause: API request limit exhausted, likely by the new marketing tool sharing the integration user', 'Separate minor issue: validation BillingCountry', 'Evidence lines quoted', '3 ranked next checks (e.g. API usage report, limits, separate users)'],
    hints: ['Ask it to separate the main cause from secondary issues.', 'Ask for evidence lines quoted from the log.'],
    checks: [{ label: 'Identifies the request limit', on: 'answer', re: 'limit' }, { label: 'Mentions the marketing tool', on: 'answer', re: 'marketing' }],
  },
  {
    id: '2-10',
    level: 2,
    title: 'Excel formula',
    kind: 'text',
    skill: 'Spreadsheet help',
    minutes: 6,
    mission: 'Sheet *Cases* has columns A *Case Number*, B *Account*, C *Priority*, D *Status*, E *Created* (date). Sheet *Summary* lists account names in column A. Get the formulas for Summary column B: **count of open High or Critical cases** for the account, and column C: **date of the newest case** for the account. Ask for an explanation of each part.',
    why: 'Everyone has a spreadsheet. Getting the right formula first time — with an explanation — is an instant productivity win.',
    criteria: ['COUNTIFS with two priority criteria (sum of two COUNTIFS or array)', 'Excludes Closed status', 'MAXIFS for newest date', 'Explains parts'],
    hints: ['Give the exact sheet and column layout.', 'Say what "open" means (Status is not "Closed").'],
    checks: [{ label: 'Uses COUNTIFS', on: 'answer', re: 'countifs' }, { label: 'Uses MAXIFS (or equivalent)', on: 'answer', re: 'maxifs|max\\(' }],
  },

  // ───────────────────────────── Level 3 · Build small things ─────────────────────────────
  {
    id: '3-01',
    level: 3,
    title: 'Your first page',
    kind: 'page',
    skill: 'Describe, build, look',
    minutes: 6,
    mission: 'Build a **welcome card** page for a new team member: their name, role and three "first week" tasks as a checklist they can tick, a **progress bar** that fills as they tick, and a button that switches **light/dark**.',
    why: 'The first time you get a working page from one prompt is the moment AI stops being a chat toy.',
    criteria: ['Shows name, role, 3 tasks', 'Ticking updates the progress bar', 'Theme toggle works', 'Looks tidy'],
    checklist: PAGE_CHECKLIST,
    hints: ['List every element you want on the page.', 'Say how it should look: colours, rounded cards, centred.', 'Mention it must be a single HTML file with inline CSS and JS.'],
    checks: [{ label: 'Has checkboxes', on: 'code', re: 'type=["\']?checkbox' }, { label: 'Has a progress element or bar', on: 'code', re: 'progress' }],
  },
  {
    id: '3-02',
    level: 3,
    title: 'SLA calculator',
    kind: 'page',
    skill: 'Business rules in a tool',
    minutes: 8,
    mission: 'Build an **SLA due-date calculator**: pick the case priority and the created date/time; it shows the **due date/time**. Rules: Critical 4 business hours, High 1 business day, Medium 3 business days, Low 5 business days. Business hours are **Mon–Fri 09:00–17:30**.',
    why: 'Small calculators that encode team rules remove a whole class of mistakes and questions.',
    criteria: ['Inputs for priority and created date/time', 'Skips weekends and out-of-hours time', 'Correct for Critical crossing 17:30', 'Shows the result clearly'],
    checklist: [...PAGE_CHECKLIST, 'I checked a Critical case created Friday 16:00 lands on Monday morning.'],
    hints: ['Give the rules as a list.', 'Give a test case and its expected answer in the prompt.', 'Ask for the calculation to be explained under the result.'],
    checks: [{ label: 'Has a date/time input', on: 'code', re: 'datetime-local|type=["\']?date' }, { label: 'Has a priority selector', on: 'code', re: '<select' }],
  },
  {
    id: '3-03',
    level: 3,
    title: 'Release checklist',
    kind: 'page',
    skill: 'Interactive list',
    minutes: 8,
    mission: 'Build a **release-day checklist** tool: add items, tick them, delete them, group by *Before / During / After*, show **"x of y done"**, and a button that **copies a plain-text summary** to the clipboard. (Storage is blocked in the sandbox — keep data in memory.)',
    why: 'Most team tools are lists with a twist. Being able to make your own in five minutes is a superpower.',
    criteria: ['Add, tick and delete items', 'Three groups', 'x of y counter', 'Copy summary button'],
    checklist: PAGE_CHECKLIST,
    hints: ['Describe each action as a user story.', 'Mention the clipboard (navigator.clipboard) and a fallback if it is blocked.'],
    checks: [{ label: 'Has a copy action', on: 'code', re: 'clipboard|copy' }],
  },
  {
    id: '3-04',
    level: 3,
    title: 'Game: Bug Squash',
    kind: 'page',
    skill: 'Build a game',
    minutes: 10,
    mission: 'Build a **30-second click game**: bugs appear at random spots, click to squash them (+1), some are **"features"** you must not click (−2), a **timer**, a **score**, increasing speed, and a **Play again** button.',
    why: 'Games are the fastest way to learn to describe behaviour precisely: timing, rules, scoring, win and lose.',
    criteria: ['Timer counts down from 30', 'Bugs and features behave differently', 'Speed increases', 'Play again resets everything'],
    checklist: [...PAGE_CHECKLIST, 'I played two full rounds and the score and timer reset correctly.'],
    hints: ['Write the rules like a board-game rulebook.', 'Use emoji for bugs (🐞) and features (✨) — no image files needed.', 'Say what happens at 0 seconds.'],
    checks: [{ label: 'Has a timer', on: 'code', re: 'setInterval|setTimeout|requestAnimationFrame' }, { label: 'Has a score', on: 'code', re: 'score' }],
  },
  {
    id: '3-05',
    level: 3,
    title: 'Game: CRM quiz',
    kind: 'page',
    skill: 'Content + logic',
    minutes: 8,
    mission: 'Build a **5-question multiple-choice quiz** on Sales Cloud basics (leads, opportunities, stages, accounts). One question at a time, **instant feedback** with a one-line explanation, a **score**, and a **results screen** with a message by score band.',
    why: 'Quizzes are a quick way to train a team — and a good test of prompting for both content and behaviour in one go.',
    criteria: ['5 questions, 4 options each', 'Feedback with explanation', 'Score and results screen', 'Correct facts'],
    checklist: [...PAGE_CHECKLIST, 'The answers marked correct are actually correct.'],
    hints: ['Ask it to write the questions too, or give your own.', 'Describe each screen: question, feedback, results.'],
    checks: [{ label: 'Has answer buttons', on: 'code', re: '<button|button' }],
  },
  {
    id: '3-06',
    level: 3,
    title: 'Paste-and-explore table',
    kind: 'page',
    skill: 'Data tool',
    minutes: 10,
    mission: 'Build a page where you **paste CSV** into a box and get a **sortable table** (click a header to sort), a **search box** that filters rows, and a **row count**. It must handle quoted values with commas.',
    why: 'A tiny data viewer is handy every day — and a good lesson in telling the AI about messy real data.',
    criteria: ['Parses CSV with quoted commas', 'Click to sort, toggle direction', 'Search filters rows', 'Row count updates'],
    checklist: [...PAGE_CHECKLIST, 'I pasted a row with "Smith, John" in quotes and it stayed in one column.'],
    hints: ['Mention quoted values explicitly.', 'Ask for a sample CSV pre-filled so it works on first open.'],
    checks: [{ label: 'Has a textarea', on: 'code', re: '<textarea' }, { label: 'Has a table', on: 'code', re: '<table|createElement\\(["\']table' }],
  },
  {
    id: '3-07',
    level: 3,
    title: 'Chart without libraries',
    kind: 'page',
    skill: 'Visualise',
    minutes: 8,
    mission: 'Build a **bar chart** of the pipeline by stage below, drawn with **SVG or canvas — no libraries**. Bars labelled with stage and amount, sorted by funnel order, with a **toggle** between *Amount* and *Count*.',
    why: 'You will often want a quick chart for a meeting. Knowing you can get one with no tools installed is freeing.',
    material: `Stage, Count, Amount
Prospecting, 18, 640000
Qualification, 14, 515000
Needs Analysis, 11, 470000
Proposal/Price Quote, 9, 610000
Negotiation/Review, 6, 380000`,
    criteria: ['SVG or canvas, no external libs', 'Bars labelled', 'Toggle works', 'Funnel order kept'],
    checklist: PAGE_CHECKLIST,
    hints: ['Paste the data into your prompt.', 'Say "no external libraries".'],
    checks: [{ label: 'Uses SVG or canvas', on: 'code', re: '<svg|<canvas|createElementNS' }, { label: 'No external script', on: 'code', re: '<script[^>]+src=', not: true }],
  },
  {
    id: '3-08',
    level: 3,
    title: 'Game: memory pairs',
    kind: 'page',
    skill: 'State and rules',
    minutes: 10,
    mission: 'Build a **memory card game** with 8 pairs: each pair is a Salesforce **object name** and its **key prefix** (Account ↔ 001, Contact ↔ 003, Opportunity ↔ 006, Lead ↔ 00Q, Case ↔ 500, User ↔ 005, Task ↔ 00T, Campaign ↔ 701). Flip two cards; matching pairs stay; count moves; show a win message.',
    why: 'Turn-based games teach you to describe state precisely: what is flipped, matched, locked.',
    criteria: ['16 cards shuffled', 'Two-card flip logic with lock while checking', 'Move counter', 'Win message'],
    checklist: [...PAGE_CHECKLIST, 'Clicking fast on a third card does not break the game.'],
    hints: ['Describe what happens when two cards do not match (flip back after a delay).', 'Ask it to prevent clicking during the delay.'],
    checks: [{ label: 'Shuffles cards', on: 'code', re: 'random' }],
  },
  {
    id: '3-09',
    level: 3,
    title: 'Fix the broken page',
    kind: 'page',
    skill: 'Debug with AI',
    minutes: 8,
    mission: 'The **discount calculator** below has bugs: the total is wrong, the discount over 20% is not blocked, and the reset button does nothing. Paste the code into your prompt with **the symptoms**, and get a fixed page.',
    why: 'Describing symptoms precisely — what you did, what you expected, what happened — is the key to AI debugging.',
    material: `    <!doctype html><html><body>
    <h2>Discount calculator</h2>
    <label>Price <input id="price" value="1000"></label>
    <label>Quantity <input id="qty" value="3"></label>
    <label>Discount % <input id="disc" value="10"></label>
    <button onclick="calc()">Calculate</button> <button onclick="reset">Reset</button>
    <p id="out"></p>
    <script>
    function calc(){
      var p = document.getElementById('price').value;
      var q = document.getElementById('qty').value;
      var d = document.getElementById('disc').value;
      var total = p + q * (1 - d/100);
      document.getElementById('out').textContent = 'Total: ' + total;
    }
    function reset(){ document.querySelectorAll('input').forEach(i => i.value = '') }
    </script></body></html>`,
    criteria: ['Total = price × qty × (1 − d/100) with numbers', 'Discount > 20 blocked with message', 'Reset works', 'Formatted currency'],
    checklist: [...PAGE_CHECKLIST, '1000 × 3 with 10% gives 2,700.'],
    hints: ['List each symptom with the expected result.', 'Ask it to explain each bug in one line after the code.'],
    checks: [{ label: 'Converts to numbers', on: 'code', re: 'Number\\(|parseFloat|parseInt|\\+\\s*document|valueAsNumber' }],
  },
  {
    id: '3-10',
    level: 3,
    title: 'Game: catch the leads',
    kind: 'page',
    skill: 'Real-time game',
    minutes: 12,
    mission: 'Build an arcade game on a **canvas**: move a basket with the **arrow keys** (and buttons for touch), catch falling **leads** (+10), avoid **spam** (−1 life), **3 lives**, speed increases every 10 seconds, a **pause** key, and a high score for the session.',
    why: 'A real-time game makes you specify controls, physics and difficulty — the same skills as specifying any interactive tool.',
    criteria: ['Canvas game loop', 'Arrow keys and on-screen buttons', 'Lives, score, speed-up', 'Pause and restart'],
    checklist: [...PAGE_CHECKLIST, 'I lost all three lives and could restart.'],
    hints: ['Write a short "rules of the game" list.', 'Mention requestAnimationFrame for smooth movement.', 'Remind it the frame needs focus for keys — ask for a "click to start" screen.'],
    checks: [{ label: 'Uses canvas', on: 'code', re: '<canvas' }, { label: 'Handles keys', on: 'code', re: 'keydown' }],
  },

  // ───────────────────────────── Level 4 · CRM and Excel ─────────────────────────────
  {
    id: '4-01',
    level: 4,
    title: 'First data page',
    kind: 'crm',
    skill: 'Read CRM data',
    minutes: 8,
    mission: 'Build a page that loads the **top 10 accounts by annual revenue** from the training org and shows them in a table: name, industry, city, revenue (formatted), owner name. Add a **Refresh** button and a **loading** state.',
    why: 'This is the building block for every data tool: query, show, handle loading and errors.',
    criteria: ['Uses dojo.query with ORDER BY AnnualRevenue DESC LIMIT 10', 'Owner.Name via relationship', 'Formatted revenue', 'Loading and error states'],
    checklist: CRM_CHECKLIST,
    hints: ['Tell the AI about dojo.query and the fields (see the object list).', 'Ask for an error message if the query fails.'],
    checks: [{ label: 'Calls dojo.query', on: 'code', re: 'dojo\\.query' }, { label: 'The page really queried the org', on: 'bridge', re: 'query' }],
  },
  {
    id: '4-02',
    level: 4,
    title: 'Pipeline dashboard',
    kind: 'crm',
    skill: 'Aggregate and chart',
    minutes: 10,
    mission: 'Build a **pipeline dashboard**: open opportunities grouped by **stage** with count and total amount, a **bar chart** (SVG, no libraries), and **KPI tiles** for total pipeline, weighted pipeline (amount × probability) and number of deals closing this month.',
    why: 'Managers ask for "a quick dashboard" weekly. You can now make one in a prompt.',
    criteria: ['Aggregate by StageName (GROUP BY or in JS)', 'Weighted pipeline correct', 'Closing-this-month count uses THIS_MONTH', 'Chart without libraries'],
    checklist: CRM_CHECKLIST,
    hints: ['Ask for GROUP BY StageName with SUM(Amount) — or compute in JavaScript.', 'Define weighted pipeline in the prompt.'],
    checks: [{ label: 'The page really queried the org', on: 'bridge', re: 'query' }, { label: 'Draws SVG or canvas', on: 'code', re: '<svg|<canvas|createElementNS' }],
  },
  {
    id: '4-03',
    level: 4,
    title: 'Case console',
    kind: 'crm',
    skill: 'Filters',
    minutes: 10,
    mission: 'Build a **case console**: open cases with filters for **priority** and **origin**, a **search** on subject, counts per priority as coloured chips, and a column showing **age in days**. Oldest first.',
    why: 'Filtering and ageing are what support leads look at every morning.',
    criteria: ['Filters work (in SOQL or JS)', 'Age in days computed from CreatedDate', 'Priority chips with counts', 'Sorted oldest first'],
    checklist: CRM_CHECKLIST,
    hints: ['Decide: filter in the query, or load once and filter in JS (faster to use).', 'Ask for colour by priority.'],
    checks: [{ label: 'The page really queried the org', on: 'bridge', re: 'query' }],
  },
  {
    id: '4-04',
    level: 4,
    title: 'Export contacts',
    kind: 'crm',
    skill: 'Export',
    minutes: 8,
    mission: 'Build a page with an **account picker** (loaded from the org). Choosing an account shows its **contacts**, and an **Export CSV** button downloads them with sensible column names.',
    why: 'Export is the most common request in CRM support. Doing it with a two-step UI is a real-world pattern.',
    criteria: ['Account list loaded from org', 'Contacts query uses AccountId', 'dojo.exportCsv with flat rows and friendly column names'],
    checklist: [...CRM_CHECKLIST, 'I opened the exported file and the columns are right.'],
    hints: ['Explain dojo.exportCsv needs flat rows (no nested objects).', 'Ask for the file name to include the account name.'],
    checks: [{ label: 'The page queried the org', on: 'bridge', re: 'query' }, { label: 'The page exported a file', on: 'bridge', re: 'export' }],
  },
  {
    id: '4-05',
    level: 4,
    title: 'E-mail me the overdue deals',
    kind: 'crm',
    skill: 'Export + e-mail',
    minutes: 10,
    mission: 'Build a page that finds **overdue opportunities** (open, close date before today), shows them with owner and days overdue, and has a button to **e-mail the list to yourself** as a CSV (dojo.email). Show a confirmation with the address it went to.',
    why: 'Automating "send me the list" is the first step to automating a weekly chore.',
    criteria: ['Correct filter: IsClosed = false AND CloseDate < TODAY', 'Days overdue computed', 'dojo.email called with subject, file name and flat rows', 'Confirmation shown'],
    checklist: [...CRM_CHECKLIST, 'I received (or saw the demo outbox for) the e-mail with the CSV.'],
    hints: ['Give the exact definition of overdue.', 'Tell it the e-mail always goes to the signed-in user.'],
    checks: [{ label: 'The page queried the org', on: 'bridge', re: 'query' }, { label: 'The page sent the e-mail', on: 'bridge', re: 'email' }],
  },
  {
    id: '4-06',
    level: 4,
    title: 'Lead scoring',
    kind: 'crm',
    skill: 'Rules on data',
    minutes: 12,
    mission: 'Build a **lead scoring** page: load open leads, score each with **your rules** (e.g. rating, company size, source, has e-mail and phone), show the **top 15** with the score broken down, and let the user **adjust the weights** with sliders and see the ranking change live. Export the top 15.',
    why: 'Turning a fuzzy "which leads first?" into transparent rules is real analysis work — and AI makes the tool for it.',
    criteria: ['Rules stated in the prompt and visible on the page', 'Sliders re-rank live', 'Score breakdown shown', 'Export works'],
    checklist: CRM_CHECKLIST,
    hints: ['Write the scoring rules as a table in your prompt.', 'Ask to exclude converted leads.'],
    checks: [{ label: 'Has sliders', on: 'code', re: 'type=["\']?range' }, { label: 'The page queried the org', on: 'bridge', re: 'query' }],
  },
  {
    id: '4-07',
    level: 4,
    title: 'Data quality report',
    kind: 'crm',
    skill: 'Find problems in data',
    minutes: 12,
    mission: 'Build a **contact data-quality** page: the % of contacts **missing e-mail**, **missing phone**, and **possible duplicates** (same e-mail ignoring case, or same name on the same account). Show results per account, worst first, and **e-mail yourself** the problem list.',
    why: 'Data quality is a constant support theme. A tool that finds issues — and sends them to you — pays for itself in a week.',
    criteria: ['Missing e-mail/phone counts', 'Duplicate logic case-insensitive', 'Per-account table sorted worst first', 'E-mail of problem rows'],
    checklist: CRM_CHECKLIST,
    hints: ['Define "duplicate" precisely.', 'Load all contacts (LIMIT 200) with Account.Name, then compute in JS.'],
    checks: [{ label: 'The page queried the org', on: 'bridge', re: 'query' }, { label: 'The page sent the e-mail', on: 'bridge', re: 'email' }],
  },
  {
    id: '4-08',
    level: 4,
    title: 'Compare two workbooks',
    kind: 'python',
    skill: 'Excel comparison',
    minutes: 10,
    files: ['accounts_crm.xlsx', 'accounts_finance.xlsx'],
    mission: 'CRM and Finance each keep a list of accounts. Get a Python script that compares **accounts_crm.xlsx** and **accounts_finance.xlsx** by account number and writes **comparison.xlsx** with sheets: *Only in CRM*, *Only in Finance*, *Different* (name, city or revenue differ — say which field). Ignore case and extra spaces in names.',
    why: 'Reconciling two lists is one of the most common, most tedious jobs in any team. Now it is a prompt.',
    criteria: ['Joins on account number (Account Number vs Customer No)', 'Three sheets', 'Normalises names', 'Reports which field differs'],
    checklist: PY_CHECKLIST,
    hints: ['Tell it the column names in both files (see the file preview).', 'Say what counts as "different".', 'Ask for a printed summary of counts.'],
    checks: [{ label: 'Writes comparison.xlsx', on: 'files', re: 'comparison\\.xlsx' }],
  },
  {
    id: '4-09',
    level: 4,
    title: 'Find duplicates',
    kind: 'python',
    skill: 'Fuzzy matching',
    minutes: 10,
    files: ['contacts_export.xlsx'],
    mission: 'Get a script that finds **likely duplicate contacts** in **contacts_export.xlsx**: same e-mail (ignoring case), or same first + last name on the same account. Write **duplicates.xlsx** listing each group with a group id and a suggested "keep" row (the one with most fields filled, newest if tied).',
    why: 'Deduplication rules are where business knowledge meets data. You describe the rules; AI writes the code.',
    criteria: ['Two matching rules', 'Groups with ids', 'Keep-row logic as described', 'Output file written'],
    checklist: PY_CHECKLIST,
    hints: ['Spell out the keep rule.', 'Ask it to print how many groups it found.'],
    checks: [{ label: 'Writes duplicates.xlsx', on: 'files', re: 'duplicates\\.xlsx' }],
  },
  {
    id: '4-10',
    level: 4,
    title: 'Monthly case report',
    kind: 'python',
    skill: 'Pivot and summarise',
    minutes: 10,
    files: ['cases_last_12_months.xlsx'],
    mission: 'Get a script that turns **cases_last_12_months.xlsx** into **case_report.xlsx** with: a pivot of **cases per month by priority**, **average days to close** per priority (closed cases only), and the **top 5 accounts** by open cases.',
    why: 'Monthly reporting from an export is a weekly chore for many people. Script it once, rerun forever.',
    criteria: ['Month pivot by priority', 'Average days to close correct (closed only)', 'Top 5 open by account', 'Three sheets'],
    checklist: PY_CHECKLIST,
    hints: ['Mention the date columns are text YYYY-MM-DD.', 'Ask for each table on its own sheet.'],
    checks: [{ label: 'Writes case_report.xlsx', on: 'files', re: 'case_report\\.xlsx' }],
  },
  {
    id: '4-11',
    level: 4,
    title: 'Reconcile deals and invoices',
    kind: 'python',
    skill: 'Tolerance rules',
    minutes: 12,
    files: ['opportunities_won.xlsx', 'invoices.xlsx'],
    mission: 'Match **opportunities_won.xlsx** to **invoices.xlsx** (Opportunity Id ↔ Opportunity Ref). Flag: **not invoiced**, **duplicate invoices**, and **amount differences over 1%** (differences up to 1% are fine). Write **reconciliation.xlsx** and print a summary with totals.',
    why: 'Tolerances and duplicates are where manual reconciliation goes wrong. Precise rules in, reliable report out.',
    criteria: ['Correct join keys', 'Duplicate invoices detected', '1% tolerance applied', 'Summary with totals'],
    checklist: PY_CHECKLIST,
    hints: ['State the tolerance as a formula: abs(invoiced − amount) / amount > 0.01.', 'Say what to do if one opportunity has two invoices.'],
    checks: [{ label: 'Writes reconciliation.xlsx', on: 'files', re: 'reconciliation\\.xlsx' }],
  },
  {
    id: '4-12',
    level: 4,
    title: 'Your own spreadsheet',
    kind: 'python',
    skill: 'Bring your own task',
    minutes: 15,
    files: ['cases_last_12_months.xlsx'],
    uploads: true,
    mission: 'Upload **one or two of your own workbooks** (no customer personal data, please — use an anonymised copy) or use the sample, and get a script that answers **a question you actually have at work**. Write the question at the top of your prompt.',
    why: 'This is where the course meets your real job. One prompt, one solved chore.',
    criteria: ['The question is stated clearly', 'The script uses the right columns', 'Output answers the question'],
    checklist: [...PY_CHECKLIST, 'I used no customer personal data.'],
    hints: ['Start with: "Question: …". Then describe the files and the output you want.', 'If the file is big, ask for a summary, not a full listing.'],
    checks: [{ label: 'The script ran and printed something', on: 'output', re: '\\S' }],
  },

  // ───────────────────────────── Level 5 · Agentic ─────────────────────────────
  {
    id: '5-01',
    level: 5,
    title: 'Plan, then build',
    kind: 'agent',
    skill: 'Make the agent plan',
    minutes: 12,
    mission: 'Give the agent one prompt to build a **case ageing report page** (index.html) that reads the org: open cases in age buckets (0–7, 8–30, 31–90, 90+ days) by priority. Require it to **write PLAN.md first**, then build, then **tick off the plan**.',
    why: 'Agents do better work when they plan before they act — and the plan shows you what they will do before they do it.',
    criteria: ['PLAN.md written first', 'index.html reads the org via dojo.query', 'Buckets correct', 'Plan updated at the end'],
    checklist: ['PLAN.md makes sense and was followed.', ...CRM_CHECKLIST],
    hints: ['Say the order: plan → build → review.', 'Name the files you expect.'],
    checks: [{ label: 'PLAN.md exists', on: 'files', re: '^plan\\.md$' }, { label: 'index.html exists', on: 'files', re: '^index\\.html$' }],
  },
  {
    id: '5-02',
    level: 5,
    title: 'Rules change behaviour',
    kind: 'agent',
    skill: 'Standing rules',
    minutes: 12,
    rules: true,
    mission: 'Use the **Rules** box to give the agent standing rules (like Cursor rules): e.g. *always write a README.md*, *use our blue #1d4ed8*, *no external libraries*, *every page shows "last refreshed" time*. Then ask it to build a **"my open opportunities by owner"** page. Check it followed every rule.',
    why: 'Rules let you set your standards once instead of repeating them in every prompt. This is how teams get consistent AI output.',
    criteria: ['Rules written in the rules box', 'README.md produced', 'Page follows each rule', 'Page reads the org'],
    checklist: ['Every rule I wrote is visibly followed.', ...CRM_CHECKLIST],
    hints: ['Keep rules short, one per line, testable.', 'Put the task in the prompt, the standards in the rules.'],
    checks: [{ label: 'README.md exists', on: 'files', re: '^readme\\.md$' }, { label: 'index.html exists', on: 'files', re: '^index\\.html$' }],
  },
  {
    id: '5-03',
    level: 5,
    title: 'Investigate with data',
    kind: 'agent',
    skill: 'Agent as analyst',
    minutes: 15,
    mission: 'A manager says: **"Pipeline is down this quarter — why?"** Let the agent investigate the org with queries and write **findings.md**: what changed vs last quarter (new opportunities created, by type, by owner, inactive owners), with **the queries it used** and **numbers**, and three recommended actions.',
    why: 'Agents that can query and reason turn vague questions into evidence-based answers — you stay the judge.',
    criteria: ['Several queries run', 'Comparisons this vs last quarter', 'Mentions inactive owner or creation drop if found', 'Queries listed in findings.md', 'Actions recommended'],
    checklist: ['The numbers in findings.md match what the queries returned.', 'The recommendations follow from the evidence.'],
    hints: ['Tell it to form hypotheses, then test each with a query.', 'Ask it to separate facts from interpretation.'],
    checks: [{ label: 'findings.md exists', on: 'files', re: '^findings\\.md$' }, { label: 'The agent queried the org', on: 'bridge', re: 'query' }],
  },
  {
    id: '5-04',
    level: 5,
    title: 'Data pipeline agent',
    kind: 'agent',
    skill: 'Write, run, check',
    minutes: 15,
    files: ['cases_last_12_months.xlsx'],
    mission: 'Ask the agent to **write a Python script**, **run it** on cases_last_12_months.xlsx, **check the output**, fix anything wrong, and finish with **summary.md** describing the result: top 3 case subjects by volume, and which priority has the slowest close time.',
    why: 'The agentic loop — act, observe, correct — is what turns "a script" into "a result".',
    criteria: ['Script written', 'Run at least once (if Python is enabled)', 'summary.md with the two answers', 'Any errors fixed'],
    checklist: ['summary.md answers both questions.', 'If the script failed, the agent fixed it rather than giving up.'],
    hints: ['Tell it to run the script and read the output before finishing.', 'Tell it which libraries it may use.'],
    checks: [{ label: 'A .py script exists', on: 'files', re: '\\.py$' }, { label: 'summary.md exists', on: 'files', re: '^summary\\.md$' }],
  },
  {
    id: '5-05',
    level: 5,
    title: 'Build and self-test',
    kind: 'agent',
    skill: 'Agent writes tests',
    minutes: 15,
    mission: 'Ask the agent to build a **game of your choice** (index.html) and a **TESTS.md** listing test cases with expected results, then **review its own code** against TESTS.md and fix what fails before finishing.',
    why: 'Asking an agent to define "done" and check itself is the single biggest quality lever.',
    criteria: ['index.html game works', 'TESTS.md with concrete cases', 'Evidence of self-review (changes after reading)'],
    checklist: ['I ran three of the tests in TESTS.md myself and they pass.', ...PAGE_CHECKLIST],
    hints: ['Describe the game and the definition of done.', 'Require: write tests → read code → fix → finish.'],
    checks: [{ label: 'TESTS.md exists', on: 'files', re: '^tests\\.md$' }, { label: 'index.html exists', on: 'files', re: '^index\\.html$' }],
  },
  {
    id: '5-06',
    level: 5,
    title: 'Bug hunt',
    kind: 'agent',
    skill: 'Agent debugging',
    minutes: 15,
    mission: 'The workspace holds a small **opportunity tracker** (index.html) and **BUGS.md** with three user-reported bugs. Ask the agent to **reproduce by reading the code**, fix all three, and write **CHANGELOG.md** explaining each fix in one line.',
    why: 'Most support work is fixing what exists, not building new things. Agents are great at it if you give them the reports and ask for an explanation.',
    seed: {
      'BUGS.md': `# Reported bugs

1. "The total at the bottom shows 0 even though there are deals." (reported by sales ops)
2. "When I add a deal with amount 1,500 it shows NaN." (reported by an account executive)
3. "Deleting a deal deletes the wrong row — always the first one." (reported twice)
`,
      'index.html': `<!doctype html>
<html><head><meta charset="utf-8"><title>Opportunity tracker</title>
<style>body{font-family:system-ui;margin:2rem;color:#0f172a}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #e2e8f0;padding:.4rem;text-align:left}button{cursor:pointer}</style></head>
<body>
<h1>Opportunity tracker</h1>
<form id="f"><input id="name" placeholder="Deal name" required> <input id="amount" placeholder="Amount"> <button>Add</button></form>
<table><thead><tr><th>Deal</th><th>Amount</th><th></th></tr></thead><tbody id="rows"></tbody></table>
<p id="total"></p>
<script>
var deals = [{ name: 'Bluepeak Bank - Platform', amount: 45000 }, { name: 'Granite Power - Renewal', amount: 12000 }];
function render() {
  var rows = document.getElementById('rows');
  rows.innerHTML = '';
  deals.forEach(function (d, i) {
    var tr = document.createElement('tr');
    tr.innerHTML = '<td>' + d.name + '</td><td>' + d.amount.toLocaleString() + '</td><td><button>Delete</button></td>';
    tr.querySelector('button').onclick = function () { deals.splice(0, 1); render(); };
    rows.appendChild(tr);
  });
  var total = 0;
  deals.forEach(function (d) { total + d.amount; });
  document.getElementById('total').textContent = 'Total: ' + total.toLocaleString();
}
document.getElementById('f').onsubmit = function (e) {
  e.preventDefault();
  deals.push({ name: document.getElementById('name').value, amount: Number(document.getElementById('amount').value) });
  render();
};
render();
</script></body></html>
`,
    },
    criteria: ['Total fixed (+=)', 'Amount parsing handles commas', 'Delete uses the row index', 'CHANGELOG.md with three lines'],
    checklist: ['All three bugs are fixed when I test the page.', 'CHANGELOG.md explains each fix.'],
    hints: ['Point it at BUGS.md and say "fix all three and explain".', 'Ask it not to rewrite the whole app — minimal changes.'],
    checks: [{ label: 'CHANGELOG.md exists', on: 'files', re: '^changelog\\.md$' }],
  },
  {
    id: '5-07',
    level: 5,
    title: 'One prompt, one tool',
    kind: 'agent',
    skill: 'Spec-quality prompt',
    minutes: 15,
    mission: 'Write **one prompt** good enough that the agent builds, in a single run, an **"account health" page**: pick an account, see its open opportunities, open cases, last activity and a health score from rules you define, with **export** and **e-mail me** buttons. Aim to pass on the **first run**.',
    why: 'This is the target skill of the course: a prompt that reads like a small spec gets a working tool first time.',
    criteria: ['Prompt reads like a spec: goal, users, data, rules, UI, done-definition', 'Page works with real org data', 'Export and e-mail work', 'Health rules visible'],
    checklist: ['It worked on the first or second run.', ...CRM_CHECKLIST],
    hints: ['Structure your prompt: Goal / Users / Data / Rules / Screens / Done when.', 'List the fields and objects to use.'],
    checks: [{ label: 'index.html exists', on: 'files', re: '^index\\.html$' }, { label: 'Your prompt has structure (several headings or lists)', on: 'prompt', re: '(\\n\\s*[-*\\d#].*){4,}' }],
  },
  {
    id: '5-08',
    level: 5,
    title: 'Capstone: your real chore',
    kind: 'agent',
    skill: 'Apply it to your job',
    minutes: 20,
    rules: true,
    uploads: true,
    mission: 'Pick a **real chore from your job** (no confidential data). Use rules + one prompt to have the agent build a tool that removes it — a page, a script or both — plus **README.md** explaining how to use it and **REFLECTION.md** where the agent lists what in your prompt helped most and what was missing.',
    why: 'Adoption means using it on your work. This is your proof — and something to show your team.',
    criteria: ['Real, specific chore described', 'Working output', 'README.md', 'REFLECTION.md with honest feedback on the prompt'],
    checklist: ['The tool actually helps with my chore.', 'I would share this with a colleague.'],
    hints: ['Describe the chore as: today I do X, it takes Y, I want Z.', 'Use the rules box for your standards.'],
    checks: [{ label: 'README.md exists', on: 'files', re: '^readme\\.md$' }, { label: 'REFLECTION.md exists', on: 'files', re: '^reflection\\.md$' }],
  },
];

/** Which track each exercise belongs to; everything not listed is core. */
const TRACK: Record<string, TrackId> = {
  '2-01': 'salesforce', '2-02': 'salesforce', '2-03': 'salesforce', '2-04': 'salesforce',
  '4-01': 'salesforce', '4-02': 'salesforce', '4-03': 'salesforce', '4-04': 'salesforce', '4-05': 'salesforce', '4-06': 'salesforce', '4-07': 'salesforce',
  '5-01': 'salesforce', '5-02': 'salesforce', '5-03': 'salesforce', '5-07': 'salesforce',
  '2-10': 'excel', '4-08': 'excel', '4-09': 'excel', '4-10': 'excel', '4-11': 'excel', '4-12': 'excel', '5-04': 'excel',
};

export const EXERCISES: Exercise[] = [...BASE.map((e) => (TRACK[e.id] ? { ...e, track: TRACK[e.id] } : e)), ...POSTGRES].sort((a, b) => a.level - b.level || a.id.localeCompare(b.id));

export const byId = new Map(EXERCISES.map((e) => [e.id, e]));
