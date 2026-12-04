import type { Exercise } from './types';

const SQL_CHECKLIST = ['I read the SQL and understand roughly what each statement does.', 'I spot-checked two rows of the result by hand.'];
const DATA_PAGE_CHECKLIST = ['The data shown comes from the database (not invented in the code).', 'I changed a filter or option and the result changed correctly.', 'Nothing breaks when a value is empty (NULL).'];

/**
 * The PostgreSQL track. Learners work in their own schema on the training database; the shared
 * practice tables (dojo_shared.accounts, contacts, opportunities, cases, leads, users, finance_customers,
 * invoices) are readable by everyone.
 */
export const POSTGRES: Exercise[] = [
  {
    id: '2-11',
    level: 2,
    track: 'postgres',
    title: 'Your first table',
    kind: 'sql',
    skill: 'Describe it, get a table',
    minutes: 8,
    mission:
      'Your team wants to track **customer feedback** from support calls. Get the SQL that **creates a table** for it in your schema — what was said, by which customer, how it felt (positive / neutral / negative), when, and who logged it — with sensible **types**, a **primary key**, **NOT NULL** where it matters and a **CHECK** on the sentiment. Then **insert 6 realistic rows** and **select them** newest first.',
    why: 'Most data work starts with "can we keep a list of…". A clear description gets you a well-designed table, not a spreadsheet in disguise.',
    criteria: ['CREATE TABLE with a primary key', 'Appropriate types (text, timestamp, etc.)', 'NOT NULL and a CHECK constraint for sentiment', '6 rows inserted', 'SELECT ordered newest first'],
    checklist: SQL_CHECKLIST,
    hints: ['List the columns you want in plain words and let the AI pick the types.', 'Say "PostgreSQL" and "one script I can run as is".'],
    checks: [
      { label: 'Creates a table', on: 'code', re: 'create\\s+table' },
      { label: 'Has a primary key', on: 'code', re: 'primary\\s+key' },
      { label: 'Has a CHECK constraint', on: 'code', re: '\\bcheck\\s*\\(' },
      { label: 'A table in your schema has at least 6 rows', on: 'db', re: '^table .* ([6-9]|\\d{2,}) rows$' },
    ],
  },
  {
    id: '2-12',
    level: 2,
    track: 'postgres',
    title: 'Ask the shared data',
    kind: 'sql',
    skill: 'Questions to joins',
    minutes: 8,
    mission:
      'Using the shared practice tables, answer: **which 10 accounts have the most open opportunity value?** Show account name, industry, owner name, number of open opportunities and their total amount, largest first.',
    why: 'Turning a business question into a correct join and aggregate is the everyday SQL skill — and the AI is quick at it when you name the tables.',
    criteria: ['Joins accounts, opportunities and users', 'Open = not closed (is_closed = false)', 'GROUP BY account with COUNT and SUM', 'ORDER BY total DESC LIMIT 10'],
    checklist: SQL_CHECKLIST,
    hints: ['Paste the table list from "Tables you can use" or name the columns you need.', 'Say what "open" means in this data.'],
    checks: [
      { label: 'Joins tables', on: 'code', re: '\\bjoin\\b' },
      { label: 'Groups the rows', on: 'code', re: 'group\\s+by' },
      { label: 'Returns rows', on: 'output', re: '→ ([1-9]|10) rows?' },
    ],
  },
  {
    id: '2-13',
    level: 2,
    track: 'postgres',
    title: 'Explain this SQL',
    kind: 'text',
    skill: 'Read SQL you did not write',
    minutes: 6,
    mission: 'A colleague left the query below in a report. Get an explanation **for a business analyst**: what it returns, how each part works (in plain words), **one risk or bug** in it, and a **safer rewrite**.',
    material: `WITH monthly AS (
  SELECT a.name, date_trunc('month', o.close_date) AS month, sum(o.amount) AS won
  FROM dojo_shared.opportunities o
  JOIN dojo_shared.accounts a ON a.id = o.account_id
  WHERE o.is_won
  GROUP BY 1, 2
)
SELECT name, month, won,
       won - lag(won) OVER (PARTITION BY name ORDER BY month) AS change,
       rank() OVER (PARTITION BY month ORDER BY won DESC) AS rank_in_month
FROM monthly
WHERE month >= now() - interval '12 months'
ORDER BY month DESC, rank_in_month;`,
    why: 'In support you inherit SQL constantly. Getting a clear explanation — and the catch — saves an afternoon.',
    criteria: ['Explains the CTE, the window functions LAG and RANK', 'Audience-appropriate (no jargon without explanation)', 'Names a real risk (e.g. LAG skips months with no wins, so "change" compares non-adjacent months)', 'Gives a rewritten query'],
    hints: ['Say who the reader is and how long the answer should be.', 'Ask explicitly for "one risk" — otherwise it may not look for one.'],
    checks: [{ label: 'Mentions the window functions', on: 'answer', re: 'lag|window' }, { label: 'Includes a rewritten query', on: 'answer', re: 'select[\\s\\S]+from' }],
  },
  {
    id: '4-13',
    level: 4,
    track: 'postgres',
    title: 'Pipeline by quarter',
    kind: 'sql',
    skill: 'Aggregate and pivot',
    minutes: 10,
    mission:
      'Create a **view** in your schema called **pipeline_by_quarter**: one row per opportunity **stage**, with columns for the **total amount closing in each of the next four quarters** (use FILTER or CASE), plus a total. Then select from it.',
    why: 'A view is a saved question: build it once, and every report and page can use it.',
    criteria: ['CREATE VIEW pipeline_by_quarter', 'One row per stage', 'Four quarter columns from close_date', 'Totals correct', 'Select from the view'],
    checklist: SQL_CHECKLIST,
    hints: ['Name the view and the columns you want exactly.', 'date_trunc(\'quarter\', …) is useful; say "next four quarters starting with the current one".'],
    checks: [
      { label: 'Creates the view', on: 'code', re: 'create\\s+(or\\s+replace\\s+)?view\\s+("?)pipeline_by_quarter' },
      { label: 'The view is in your schema', on: 'db', re: '^view pipeline_by_quarter(_\\d+)? ' },
      { label: 'Returns rows', on: 'output', re: '→ [1-9]\\d* rows?' },
    ],
  },
  {
    id: '4-14',
    level: 4,
    track: 'postgres',
    title: 'Find the bad rows',
    kind: 'sql',
    skill: 'Data quality in SQL',
    minutes: 12,
    mission:
      'The shared **contacts** table has problems. Create a view **contact_issues** that lists every contact with a problem and **which** problem: **duplicate e-mail**, **missing e-mail**, **missing phone**, or **same name on the same account twice**. One row per contact and issue. Then show a **count per issue**.',
    why: 'Data quality is half of CRM support. A view that names each problem is something you can hand to the data owners.',
    criteria: ['Detects all four issue types', 'Uses window functions or GROUP BY/HAVING for duplicates', 'One row per contact and issue (UNION ALL)', 'Summary count per issue'],
    checklist: ['The counts look plausible for 150 contacts.', ...SQL_CHECKLIST],
    hints: ['Describe each issue precisely — e.g. "duplicate e-mail, ignoring case".', 'Ask for a UNION ALL of one SELECT per issue.'],
    checks: [
      { label: 'The view contact_issues exists', on: 'db', re: '^view contact_issues(_\\d+)? ' },
      { label: 'Finds duplicates', on: 'code', re: 'count\\(|over\\s*\\(' },
      { label: 'Shows a count per issue', on: 'output', re: '→ [1-9]\\d* rows?' },
    ],
  },
  {
    id: '4-15',
    level: 4,
    track: 'postgres',
    title: 'Reconcile CRM and finance',
    kind: 'sql',
    skill: 'Compare two sources',
    minutes: 12,
    mission:
      'Finance keeps its own customer list (**finance_customers**). Compare it with **accounts** on account number and create a table **recon_result** in your schema with one row per difference: **only in CRM**, **only in finance**, **name differs** (ignore case and extra spaces) and **revenue differs by more than 5%**. Then show a summary count per type.',
    why: 'Reconciling two systems is a classic support ticket. In SQL it is one FULL OUTER JOIN — if you describe the rules well.',
    criteria: ['FULL OUTER JOIN (or equivalent) on account_number = customer_no', 'Four difference types', 'Name comparison ignores case and extra spaces', '5% revenue tolerance', 'recon_result table created and summarised'],
    checklist: ['I checked one "name differs" row by hand.', ...SQL_CHECKLIST],
    hints: ['Spell out each rule, including the 5% and how to compare names.', 'Name the output table and its columns.'],
    checks: [
      { label: 'Uses an outer join', on: 'code', re: 'full\\s+(outer\\s+)?join|left\\s+(outer\\s+)?join[\\s\\S]*union|not\\s+exists' },
      { label: 'recon_result has rows', on: 'db', re: '^table recon_result(_\\d+)? .* [1-9]\\d* rows$' },
    ],
  },
  {
    id: '4-16',
    level: 4,
    track: 'postgres',
    title: 'Database dashboard',
    kind: 'crm',
    skill: 'A page on the database',
    minutes: 12,
    mission:
      'Build a **support dashboard page** on the training database: cases by **priority** and **status** as a table and an SVG bar chart, a **filter** by account industry, a list of the **10 oldest open cases**, an **Export CSV** button and an **E-mail me** button.',
    why: 'This is the same "tool from a prompt" you built on CRM data — now on any database your team can reach.',
    criteria: ['Uses dojo.sql with joins', 'Filter changes the query', 'Chart without libraries', 'Export and e-mail work'],
    checklist: DATA_PAGE_CHECKLIST,
    hints: ['Tell the AI about dojo.sql and the tables (see the list).', 'Say what each button must do.'],
    checks: [{ label: 'Calls dojo.sql', on: 'code', re: 'dojo\\.sql' }, { label: 'The page really queried the database', on: 'bridge', re: 'sql' }, { label: 'The page sent the e-mail', on: 'bridge', re: 'email' }],
  },
  {
    id: '4-17',
    level: 4,
    track: 'postgres',
    title: 'Make it fast',
    kind: 'sql',
    skill: 'Indexes and plans',
    minutes: 10,
    mission:
      'Copy **cases** into your own table **my_cases**, then get the AI to show the **query plan** (EXPLAIN) for "open High and Critical cases of one account, newest first", **add the right index**, and show the plan again. Ask for a **two-line explanation** of what changed.',
    why: 'When a report is slow, the plan tells you why. Knowing how to ask for it — and read it — is a superpower in support.',
    criteria: ['Creates my_cases from the shared cases', 'EXPLAIN before and after', 'A composite index that fits the filter and sort', 'Explanation of the change'],
    checklist: ['I can point to the line in the plan that changed.', ...SQL_CHECKLIST],
    hints: ['Ask for EXPLAIN (not EXPLAIN ANALYZE) if you only want the plan.', 'With few rows the planner may still scan — ask the AI to explain why, and how to check the index is usable (e.g. SET enable_seqscan = off).'],
    checks: [
      { label: 'Shows a query plan', on: 'code', re: '\\bexplain\\b' },
      { label: 'Creates an index', on: 'code', re: 'create\\s+(unique\\s+)?index' },
      { label: 'my_cases is in your schema', on: 'db', re: '^table my_cases(_\\d+)? ' },
    ],
  },
  {
    id: '4-18',
    level: 4,
    track: 'postgres',
    title: 'A function with tests',
    kind: 'sql',
    skill: 'PL/pgSQL from a spec',
    minutes: 12,
    mission:
      'Get a function **business_days(start_date date, end_date date) returns integer** that counts weekdays between two dates (inclusive), ignoring weekends, returning **0** when end is before start. Then run **five test SELECTs** with expected results shown next to the actual ones (e.g. as columns *expected* and *actual*).',
    why: 'SLA rules always need "business days". Asking for tests with the code is how you know the AI got the edge cases right.',
    criteria: ['CREATE FUNCTION business_days with the given signature', 'Weekends excluded; inclusive range', 'Edge cases: same day, weekend-only range, end before start', 'Five tests with expected vs actual'],
    checklist: ['All five tests show expected = actual.', ...SQL_CHECKLIST],
    hints: ['Give the signature exactly and list the edge cases.', 'Ask for the tests as one SELECT with expected and actual columns.'],
    checks: [
      { label: 'Creates the function', on: 'code', re: 'create\\s+(or\\s+replace\\s+)?function\\s+("?)business_days' },
      { label: 'The function is in your schema', on: 'db', re: '^function business_days$' },
      { label: 'Shows test results', on: 'output', re: 'expected' },
    ],
  },
  {
    id: '5-09',
    level: 5,
    track: 'postgres',
    title: 'Database detective',
    kind: 'agent',
    skill: 'Agent with a database',
    minutes: 15,
    mission:
      'Finance says **invoiced amounts do not match won opportunities**. Let the agent investigate with SQL: which won opportunities have **no invoice**, **more than one invoice**, or an amount that differs by **more than 1%**. It must create a view **invoice_gaps** in your schema and write **findings.md** with the numbers, the queries it used, and three recommended actions.',
    why: 'An agent that can query, build a view and write up findings turns a vague complaint into a ticket someone can act on.',
    criteria: ['Several queries run', 'View invoice_gaps created', 'All three problem types found', 'findings.md with numbers, queries and actions'],
    checklist: ['The numbers in findings.md match the view.', 'The recommendations follow from the evidence.'],
    hints: ['Give the three rules precisely, including the 1% tolerance.', 'Name the files and objects you expect at the end.'],
    checks: [{ label: 'findings.md exists', on: 'files', re: '^findings\\.md$' }, { label: 'The agent ran SQL', on: 'bridge', re: 'sql' }, { label: 'The view invoice_gaps exists', on: 'db', re: '^view invoice_gaps(_\\d+)? ' }],
  },
];
