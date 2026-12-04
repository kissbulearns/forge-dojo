export type Kind = 'text' | 'page' | 'crm' | 'python' | 'agent' | 'sql';

/**
 * A track is a topic a learner can choose. "core" exercises are for everyone; the course administrator
 * makes each other track mandatory, optional or off.
 */
export type TrackId = 'core' | 'salesforce' | 'excel' | 'postgres';
export type ChoosableTrack = Exclude<TrackId, 'core'>;

export const TRACKS: Record<ChoosableTrack, { title: string; icon: string; blurb: string; learn: string[] }> = {
  salesforce: {
    title: 'Salesforce Sales Cloud',
    icon: '☁️',
    blurb: 'SOQL, formulas, validation rules, and pages that read the org, export and e-mail data.',
    learn: ['SOQL from plain English, and explaining queries', 'Formula fields and validation rules', 'Data pages and dashboards on org data', 'Agents that investigate the org'],
  },
  excel: {
    title: 'Excel and Python',
    icon: '📊',
    blurb: 'Formulas, then Python scripts that compare, de-duplicate, summarise and reconcile workbooks.',
    learn: ['Excel formulas explained', 'Comparing two workbooks', 'Finding duplicates', 'Monthly reports and reconciliations', 'An agent that writes, runs and checks a script'],
  },
  postgres: {
    title: 'PostgreSQL',
    icon: '🐘',
    blurb: 'Your own schema on the training database: design tables, query shared data, find bad rows, write functions.',
    learn: ['Designing and creating tables', 'Joins and aggregates on shared practice data', 'Data quality checks and views', 'Indexes and query plans', 'Functions in PL/pgSQL', 'A page and an agent on the database'],
  },
};

/**
 * A deterministic check. `re` is a case-insensitive regular expression tested against `on`:
 *  - answer: the model's reply (text exercises)
 *  - prompt: the learner's own prompt
 *  - code:   the generated HTML or Python
 *  - files:  names of the files produced (one per line)
 *  - bridge: the page's real calls to the bridge since the last run (query, export, email)
 *  - output: what the Python script printed, or the SQL results
 *  - db:     the learner's schema after the run, one object per line:
 *            "table customer (id integer, name text, ...) 5 rows" / "view contact_issues (...)" / "function business_days"
 * `json: true` instead requires a parseable JSON value in the answer.
 */
export interface Check {
  label: string;
  on: 'answer' | 'prompt' | 'code' | 'files' | 'bridge' | 'output' | 'db';
  re?: string;
  json?: boolean;
  /** Passes when the pattern is absent. */
  not?: boolean;
}

export interface Exercise {
  id: string;
  level: 1 | 2 | 3 | 4 | 5;
  title: string;
  kind: Kind;
  /** The technique this exercise trains, in a few words. */
  skill: string;
  minutes: number;
  /** What to produce, in Markdown. */
  mission: string;
  /** One or two sentences on why this matters at work. */
  why: string;
  /** What a good result looks like; given to the coach and the judge. */
  criteria: string[];
  /** Things the learner checks by hand before submitting (page, crm, python and agent exercises). */
  checklist?: string[];
  hints: string[];
  /** Material shown on the page and given to the model as context the learner has open. */
  material?: string;
  /** Sample workbooks offered to the Python step (and agent workspace). */
  files?: string[];
  /** The learner may upload their own files. */
  uploads?: boolean;
  /** Files placed in the agent workspace before the first run. */
  seed?: Record<string, string>;
  checks?: Check[];
  /** Agent exercises: the learner may write standing rules separately from the task. */
  rules?: boolean;
  /** Which track the exercise belongs to; "core" when absent. */
  track?: TrackId;
}

export const trackOf = (e: Exercise): TrackId => e.track ?? 'core';

export const LEVELS: Record<number, { title: string; blurb: string }> = {
  1: { title: 'Ask well', blurb: 'Goal, audience, context, format, examples, constraints — and iterating instead of restarting.' },
  2: { title: 'Work output', blurb: 'Get things you can use straight away: queries, formulas, rules, structured data, stories.' },
  3: { title: 'Build small things', blurb: 'Describe a tool or a game, get a working page, test it, improve it with your next prompt.' },
  4: { title: 'Your data', blurb: 'Pages that read the org or the database, export and e-mail data; SQL and Python on real tables and workbooks.' },
  5: { title: 'Agentic', blurb: 'Give an agent a goal, rules and tools. Plan, delegate, verify — one prompt, a working result.' },
};
