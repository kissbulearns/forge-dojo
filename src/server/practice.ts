/**
 * The built-in practice org: a deterministic Sales Cloud data set and a small SOQL engine.
 * Results have the same shape as the Salesforce REST API (parent fields nested, aggregate
 * results as expr0/alias), so a page written against it also works against a real org.
 */

export type FieldType = 'id' | 'string' | 'email' | 'phone' | 'picklist' | 'currency' | 'number' | 'percent' | 'date' | 'datetime' | 'boolean' | 'reference';
export interface FieldDef {
  name: string;
  type: FieldType;
  to?: string;
  values?: string[];
}
type Rec = Record<string, unknown>;

/** Relationship name of a lookup field: AccountId → Account, Site__c → Site__r. */
export const relOf = (field: string): string => (/__c$/i.test(field) ? field.replace(/__c$/i, '__r') : field.replace(/Id$/, ''));
/** The lookup field behind a relationship name: Account → AccountId, Site__r → Site__c. */
const fieldOfRel = (rel: string): string => (/__r$/i.test(rel) ? rel.replace(/__r$/i, '__c') : `${rel}Id`);

const STAGES: Array<[string, number]> = [
  ['Prospecting', 10],
  ['Qualification', 20],
  ['Needs Analysis', 30],
  ['Proposal/Price Quote', 60],
  ['Negotiation/Review', 80],
  ['Closed Won', 100],
  ['Closed Lost', 0],
];
const INDUSTRIES = ['Banking', 'Insurance', 'Manufacturing', 'Retail', 'Energy', 'Technology', 'Transportation', 'Telecommunications', 'Education', 'Hospitality'];
const CASE_STATUS = ['New', 'Working', 'Escalated', 'Closed'];
const PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];
const ORIGINS = ['Email', 'Phone', 'Web'];
const CASE_TYPES = ['Question', 'Problem', 'Feature Request'];
const LEAD_STATUS = ['Open - Not Contacted', 'Working - Contacted', 'Closed - Converted', 'Closed - Not Converted'];
const SOURCES = ['Web', 'Phone Inquiry', 'Partner Referral', 'Trade Show', 'Employee Referral', 'Advertisement'];
const LOSS = ['Price', 'Competitor', 'No Budget', 'Timing', 'No Decision'];

export const SCHEMA: Record<string, FieldDef[]> = {
  User: [
    { name: 'Id', type: 'id' },
    { name: 'Name', type: 'string' },
    { name: 'Title', type: 'string' },
    { name: 'Email', type: 'email' },
    { name: 'Region__c', type: 'picklist', values: ['North', 'South', 'East', 'West'] },
    { name: 'IsActive', type: 'boolean' },
  ],
  Account: [
    { name: 'Id', type: 'id' },
    { name: 'Name', type: 'string' },
    { name: 'AccountNumber', type: 'string' },
    { name: 'Industry', type: 'picklist', values: INDUSTRIES },
    { name: 'Type', type: 'picklist', values: ['Customer', 'Prospect', 'Partner'] },
    { name: 'Rating', type: 'picklist', values: ['Hot', 'Warm', 'Cold'] },
    { name: 'BillingCity', type: 'string' },
    { name: 'BillingCountry', type: 'string' },
    { name: 'AnnualRevenue', type: 'currency' },
    { name: 'NumberOfEmployees', type: 'number' },
    { name: 'OwnerId', type: 'reference', to: 'User' },
    { name: 'CreatedDate', type: 'datetime' },
    { name: 'LastActivityDate', type: 'date' },
  ],
  Contact: [
    { name: 'Id', type: 'id' },
    { name: 'FirstName', type: 'string' },
    { name: 'LastName', type: 'string' },
    { name: 'Name', type: 'string' },
    { name: 'Title', type: 'string' },
    { name: 'Email', type: 'email' },
    { name: 'Phone', type: 'phone' },
    { name: 'LeadSource', type: 'picklist', values: SOURCES },
    { name: 'AccountId', type: 'reference', to: 'Account' },
    { name: 'OwnerId', type: 'reference', to: 'User' },
    { name: 'CreatedDate', type: 'datetime' },
  ],
  Opportunity: [
    { name: 'Id', type: 'id' },
    { name: 'Name', type: 'string' },
    { name: 'StageName', type: 'picklist', values: STAGES.map((s) => s[0]) },
    { name: 'Amount', type: 'currency' },
    { name: 'Probability', type: 'percent' },
    { name: 'CloseDate', type: 'date' },
    { name: 'Type', type: 'picklist', values: ['New Business', 'Renewal', 'Upsell'] },
    { name: 'LeadSource', type: 'picklist', values: SOURCES },
    { name: 'NextStep', type: 'string' },
    { name: 'Loss_Reason__c', type: 'picklist', values: LOSS },
    { name: 'IsClosed', type: 'boolean' },
    { name: 'IsWon', type: 'boolean' },
    { name: 'AccountId', type: 'reference', to: 'Account' },
    { name: 'OwnerId', type: 'reference', to: 'User' },
    { name: 'CreatedDate', type: 'datetime' },
  ],
  Case: [
    { name: 'Id', type: 'id' },
    { name: 'CaseNumber', type: 'string' },
    { name: 'Subject', type: 'string' },
    { name: 'Status', type: 'picklist', values: CASE_STATUS },
    { name: 'Priority', type: 'picklist', values: PRIORITIES },
    { name: 'Origin', type: 'picklist', values: ORIGINS },
    { name: 'Type', type: 'picklist', values: CASE_TYPES },
    { name: 'IsClosed', type: 'boolean' },
    { name: 'IsEscalated', type: 'boolean' },
    { name: 'AccountId', type: 'reference', to: 'Account' },
    { name: 'ContactId', type: 'reference', to: 'Contact' },
    { name: 'OwnerId', type: 'reference', to: 'User' },
    { name: 'CreatedDate', type: 'datetime' },
    { name: 'ClosedDate', type: 'datetime' },
  ],
  Lead: [
    { name: 'Id', type: 'id' },
    { name: 'FirstName', type: 'string' },
    { name: 'LastName', type: 'string' },
    { name: 'Name', type: 'string' },
    { name: 'Company', type: 'string' },
    { name: 'Title', type: 'string' },
    { name: 'Email', type: 'email' },
    { name: 'Phone', type: 'phone' },
    { name: 'Status', type: 'picklist', values: LEAD_STATUS },
    { name: 'LeadSource', type: 'picklist', values: SOURCES },
    { name: 'Industry', type: 'picklist', values: INDUSTRIES },
    { name: 'Rating', type: 'picklist', values: ['Hot', 'Warm', 'Cold'] },
    { name: 'AnnualRevenue', type: 'currency' },
    { name: 'NumberOfEmployees', type: 'number' },
    { name: 'IsConverted', type: 'boolean' },
    { name: 'OwnerId', type: 'reference', to: 'User' },
    { name: 'CreatedDate', type: 'datetime' },
  ],
};

// ---------------- data ----------------

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAY = 86_400_000;
const FIRST = ['Aisha', 'Ben', 'Carla', 'Dev', 'Elena', 'Farid', 'Grace', 'Hiro', 'Ines', 'Jonas', 'Kavya', 'Liam', 'Maya', 'Noah', 'Olu', 'Priya', 'Quinn', 'Rosa', 'Sam', 'Tara', 'Umar', 'Vera', 'Wei', 'Ximena', 'Yusuf', 'Zoe', 'Arjun', 'Bea', 'Chen', 'Dana'];
const LAST = ['Okafor', 'Novak', 'Rossi', 'Patel', 'Kowalski', 'Haddad', 'Lindqvist', 'Tanaka', 'Moreau', 'Schmidt', 'Iyer', 'Murphy', 'Costa', 'Nguyen', 'Adeyemi', 'Sharma', 'Byrne', 'Alvarez', 'Fischer', 'Mensah', 'Khan', 'Petrov', 'Li', 'Garcia', 'Demir', 'Walsh', 'Reddy', 'Silva', 'Wong', 'Brennan'];
const PREFIX = ['Bluepeak', 'Crestline', 'Harborline', 'Summitview', 'Ironwood', 'Silverbrook', 'Redwood', 'Brightwater', 'Oakridge', 'Stonebridge', 'Clearview', 'Evergreen', 'Lakeside', 'Pinecrest', 'Riverbend', 'Skyline', 'Granite', 'Maplewood', 'Westfield', 'Northgate'];
const SUFFIX: Record<string, string[]> = {
  Banking: ['Bank', 'Capital'],
  Insurance: ['Insurance', 'Assurance'],
  Manufacturing: ['Industries', 'Components'],
  Retail: ['Stores', 'Retail Group'],
  Energy: ['Energy', 'Power'],
  Technology: ['Systems', 'Software'],
  Transportation: ['Logistics', 'Freight'],
  Telecommunications: ['Telecom', 'Networks'],
  Education: ['Learning', 'Academy'],
  Hospitality: ['Hotels', 'Resorts'],
};
const CITIES: Array<[string, string]> = [
  ['London', 'United Kingdom'], ['Manchester', 'United Kingdom'], ['Dublin', 'Ireland'], ['Paris', 'France'], ['Berlin', 'Germany'],
  ['Madrid', 'Spain'], ['Barcelona', 'Spain'], ['Amsterdam', 'Netherlands'], ['New York', 'United States'], ['Chicago', 'United States'],
  ['Toronto', 'Canada'], ['Sydney', 'Australia'], ['Singapore', 'Singapore'], ['Mumbai', 'India'], ['Bengaluru', 'India'],
];
const TITLES = ['Head of Operations', 'IT Manager', 'Finance Director', 'Procurement Lead', 'CRM Administrator', 'Sales Director', 'Analyst', 'CIO', 'Project Manager', 'Customer Service Lead'];
const SUBJECTS = [
  'Cannot log in after password reset', 'Invoice amount does not match quote', 'Report export times out', 'Nightly data sync from ERP failed',
  'Need access to the Opportunity dashboard', 'Duplicate accounts created by integration', 'Email-to-case not creating cases', 'Page loads slowly in the afternoon',
  'Validation error when closing an opportunity', 'Request: add a field to the Case layout', 'Mobile app shows old data', 'Lead assignment sent leads to inactive user',
  'Quote PDF has the wrong logo', 'Price book missing new products', 'Users locked out after SSO change', 'Dashboard numbers differ from Excel export',
  'Contact cannot receive survey emails', 'Mass update changed the wrong records', 'API limit reached at month end', 'Request: new report for regional managers',
  'Approval stuck on a manager who left', 'Attachment upload fails over 10 MB', 'Territory change not reflected on accounts', 'Case auto-close rule closed open cases',
];
const NEXT_STEPS = ['Send revised proposal', 'Book demo with IT', 'Waiting on procurement', 'Legal review of terms', 'Follow up after budget meeting', 'Schedule executive call', ''];

export interface PracticeData {
  baseDate: string;
  tables: Record<string, Rec[]>;
  /** Objects and fields; the built-in Sales Cloud schema when absent. */
  schema?: Record<string, FieldDef[]>;
}

const pad = (n: number, w: number): string => String(n).padStart(w, '0');
const sfId = (prefix: string, n: number): string => `${prefix}${pad(n, 12)}AAA`;
const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const isoDt = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, '.000+0000');

/** Builds the data set. Dates are relative to `today`, so "this month" always has rows. */
export function buildPracticeData(today = new Date()): PracticeData {
  const r = rng(20251204);
  const pick = <T>(a: T[]): T => a[Math.floor(r() * a.length)];
  const between = (lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
  const t0 = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), 9, 0, 0);
  const daysAgo = (d: number, hour = between(8, 18)): number => t0 - d * DAY + (hour - 9) * 3_600_000 + between(0, 59) * 60_000;

  const users: Rec[] = [];
  const regions = ['North', 'South', 'East', 'West'];
  for (let i = 0; i < 10; i++) {
    const name = `${FIRST[(i * 7) % FIRST.length]} ${LAST[(i * 11) % LAST.length]}`;
    users.push({
      Id: sfId('005', i + 1),
      Name: name,
      Title: i === 0 ? 'Sales Director' : i < 3 ? 'Regional Sales Manager' : 'Account Executive',
      Email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`,
      Region__c: regions[i % 4],
      IsActive: i !== 8,
    });
  }
  const reps = users.slice(1);

  const accounts: Rec[] = [];
  const used = new Set<string>();
  for (let i = 0; i < 40; i++) {
    const industry = INDUSTRIES[i % INDUSTRIES.length];
    let name = '';
    do name = `${pick(PREFIX)} ${pick(SUFFIX[industry])}`;
    while (used.has(name));
    used.add(name);
    const [city, country] = pick(CITIES);
    const employees = pick([40, 120, 350, 800, 1500, 4200, 12000]) + between(0, 30);
    accounts.push({
      Id: sfId('001', i + 1),
      Name: name,
      AccountNumber: `ACC-${1001 + i}`,
      Industry: industry,
      Type: i % 5 === 4 ? 'Partner' : i % 3 === 2 ? 'Prospect' : 'Customer',
      Rating: pick(['Hot', 'Warm', 'Warm', 'Cold']),
      BillingCity: city,
      BillingCountry: country,
      AnnualRevenue: Math.round((employees * between(60, 260)) / 1000) * 1000 * 1000,
      NumberOfEmployees: employees,
      OwnerId: pick(reps).Id,
      CreatedDate: isoDt(daysAgo(between(200, 1400))),
      LastActivityDate: r() < 0.15 ? null : isoDay(daysAgo(between(0, 120))),
    });
  }

  const contacts: Rec[] = [];
  let cn = 0;
  for (const a of accounts) {
    const n = between(2, 5);
    for (let k = 0; k < n; k++) {
      const first = pick(FIRST);
      const last = pick(LAST);
      const domain = String(a.Name).toLowerCase().replace(/[^a-z]+/g, '') + '.example';
      const noEmail = r() < 0.1;
      const noPhone = r() < 0.18;
      contacts.push({
        Id: sfId('003', ++cn),
        FirstName: first,
        LastName: last,
        Name: `${first} ${last}`,
        Title: pick(TITLES),
        Email: noEmail ? null : `${first}.${last}@${domain}`.toLowerCase(),
        Phone: noPhone ? null : `+44 20 ${between(1000, 9999)} ${between(1000, 9999)}`,
        LeadSource: pick(SOURCES),
        AccountId: a.Id,
        OwnerId: a.OwnerId,
        CreatedDate: isoDt(daysAgo(between(10, 900))),
      });
    }
  }
  // A few deliberate duplicates for data-quality exercises.
  for (let k = 0; k < 6; k++) {
    const c = contacts[k * 9 + 3];
    contacts.push({ ...c, Id: sfId('003', ++cn), Email: k % 2 ? String(c.Email ?? '').toUpperCase() || null : c.Email, Phone: null, CreatedDate: isoDt(daysAgo(between(1, 60))) });
  }

  const opps: Rec[] = [];
  for (let i = 0; i < 160; i++) {
    const a = pick(accounts);
    const created = between(5, 540);
    // Fewer new opportunities in the current quarter than the last one, for the investigation exercise.
    const closed = r() < 0.45;
    const won = closed && r() < 0.55;
    const stage = closed ? (won ? STAGES[5] : STAGES[6]) : STAGES[between(0, 4)];
    const close = closed ? between(-360, -1) : between(-25, 180);
    const type = pick(['New Business', 'New Business', 'Renewal', 'Upsell']);
    opps.push({
      Id: sfId('006', i + 1),
      Name: `${a.Name} - ${type === 'Renewal' ? 'Renewal' : pick(['Platform', 'Service Desk', 'Analytics', 'Field Sales', 'Onboarding', 'Support Plus'])} ${2024 + (i % 3)}`,
      StageName: stage[0],
      Amount: pick([8, 12, 15, 24, 30, 45, 60, 75, 90, 120, 180, 250]) * 1000 + between(0, 9) * 500,
      Probability: stage[1],
      CloseDate: isoDay(t0 + close * DAY),
      Type: type,
      LeadSource: pick(SOURCES),
      NextStep: closed ? '' : pick(NEXT_STEPS),
      Loss_Reason__c: closed && !won ? (r() < 0.85 ? pick(LOSS) : null) : null,
      IsClosed: closed,
      IsWon: won,
      AccountId: a.Id,
      OwnerId: i % 17 === 0 ? users[8].Id : a.OwnerId,
      CreatedDate: isoDt(daysAgo(Math.max(created, closed ? -close + 5 : 0))),
    });
  }

  const cases: Rec[] = [];
  for (let i = 0; i < 220; i++) {
    const a = pick(accounts);
    const people = contacts.filter((c) => c.AccountId === a.Id);
    const age = Math.floor(r() ** 1.6 * 365);
    let status = pick(CASE_STATUS);
    if (age > 60 && r() < 0.8) status = 'Closed';
    const isClosed = status === 'Closed';
    const createdMs = daysAgo(age);
    cases.push({
      Id: sfId('500', i + 1),
      CaseNumber: pad(10000 + i + 1, 8),
      Subject: pick(SUBJECTS),
      Status: status,
      Priority: pick(['Low', 'Medium', 'Medium', 'High', 'High', 'Critical']),
      Origin: pick(ORIGINS),
      Type: pick(CASE_TYPES),
      IsClosed: isClosed,
      IsEscalated: status === 'Escalated',
      AccountId: a.Id,
      ContactId: people.length ? pick(people).Id : null,
      OwnerId: pick(reps).Id,
      CreatedDate: isoDt(createdMs),
      ClosedDate: isClosed ? isoDt(createdMs + between(1, Math.max(1, Math.min(age, 20))) * DAY - 3 * 3_600_000) : null,
    });
  }

  const leads: Rec[] = [];
  for (let i = 0; i < 80; i++) {
    const first = pick(FIRST);
    const last = pick(LAST);
    const industry = pick(INDUSTRIES);
    const status = pick(LEAD_STATUS);
    const employees = pick([15, 60, 200, 700, 2500, 9000]);
    leads.push({
      Id: sfId('00Q', i + 1),
      FirstName: first,
      LastName: last,
      Name: `${first} ${last}`,
      Company: `${pick(PREFIX)} ${pick(SUFFIX[industry])}`,
      Title: pick(TITLES),
      Email: r() < 0.12 ? null : `${first}.${last}@lead${i}.example`.toLowerCase(),
      Phone: r() < 0.25 ? null : `+44 161 ${between(100, 999)} ${between(1000, 9999)}`,
      Status: status,
      LeadSource: pick(SOURCES),
      Industry: industry,
      Rating: pick(['Hot', 'Warm', 'Cold', 'Cold']),
      AnnualRevenue: employees * between(50, 220) * 1000,
      NumberOfEmployees: employees,
      IsConverted: status === 'Closed - Converted',
      OwnerId: pick(reps).Id,
      CreatedDate: isoDt(daysAgo(between(0, 240))),
    });
  }

  return { baseDate: isoDay(t0), tables: { User: users, Account: accounts, Contact: contacts, Opportunity: opps, Case: cases, Lead: leads } };
}

/** A compact description of the objects, for prompts and the page. */
export function schemaText(schema: Record<string, FieldDef[]> = SCHEMA): string {
  const lines: string[] = [];
  for (const [obj, fields] of Object.entries(schema)) {
    const parts = fields.map((f) => {
      if (f.type === 'reference') return `${f.name} (→ ${f.to}; use ${relOf(f.name)}.Name)`;
      if (f.values) return `${f.name} (${f.values.join(' | ')})`;
      return `${f.name} (${f.type})`;
    });
    lines.push(`${obj}: ${parts.join(', ')}`);
  }
  return lines.join('\n');
}

// ---------------- SOQL ----------------

export class SoqlError extends Error {}

type Tok = { t: 'id' | 'num' | 'str' | 'op' | 'date' | 'punct'; v: string };

function tokenize(q: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < q.length) {
    const c = q[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === "'") {
      let s = '';
      i++;
      while (i < q.length && q[i] !== "'") {
        if (q[i] === '\\' && i + 1 < q.length) {
          s += q[i + 1];
          i += 2;
        } else s += q[i++];
      }
      if (q[i] !== "'") throw new SoqlError('A text value is missing its closing quote.');
      i++;
      out.push({ t: 'str', v: s });
      continue;
    }
    const date = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?/.exec(q.slice(i));
    if (date) {
      out.push({ t: 'date', v: date[0] });
      i += date[0].length;
      continue;
    }
    const num = /^-?\d+(\.\d+)?/.exec(q.slice(i));
    if (num && (c !== '-' || !out.length || out[out.length - 1].t === 'op' || out[out.length - 1].v === '(' || out[out.length - 1].v === ',')) {
      out.push({ t: 'num', v: num[0] });
      i += num[0].length;
      continue;
    }
    const id = /^[A-Za-z_][A-Za-z0-9_.]*(:\d+)?/.exec(q.slice(i));
    if (id) {
      out.push({ t: 'id', v: id[0] });
      i += id[0].length;
      continue;
    }
    const op = /^(<=|>=|!=|<>|=|<|>)/.exec(q.slice(i));
    if (op) {
      out.push({ t: 'op', v: op[0] === '<>' ? '!=' : op[0] });
      i += op[0].length;
      continue;
    }
    if ('(),'.includes(c)) {
      out.push({ t: 'punct', v: c });
      i++;
      continue;
    }
    throw new SoqlError(`Unexpected character "${c}" in the query.`);
  }
  return out;
}

type Value = string | number | boolean | null | { range: [number, number] } | Value[];
type Cond = { k: 'and'; a: Cond; b: Cond } | { k: 'or'; a: Cond; b: Cond } | { k: 'not'; a: Cond } | { k: 'cmp'; field: string; op: string; value: Value };
interface SelectItem {
  field?: string;
  agg?: string;
  alias?: string;
}
interface Query {
  items: SelectItem[];
  from: string;
  where?: Cond;
  groupBy: string[];
  orderBy: { field: string; desc: boolean; nullsLast: boolean }[];
  limit?: number;
  offset?: number;
}

const AGGS = ['COUNT', 'COUNT_DISTINCT', 'SUM', 'AVG', 'MIN', 'MAX'];
const KEYWORDS = new Set(['SELECT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'LIKE', 'GROUP', 'BY', 'ORDER', 'ASC', 'DESC', 'NULLS', 'FIRST', 'LAST', 'LIMIT', 'OFFSET', 'NULL', 'TRUE', 'FALSE', 'HAVING']);

function parse(q: string, today: number): Query {
  const toks = tokenize(q);
  let p = 0;
  const peek = (): Tok | undefined => toks[p];
  const isKw = (w: string): boolean => peek()?.t === 'id' && peek()!.v.toUpperCase() === w;
  const kw = (w: string): void => {
    if (!isKw(w)) throw new SoqlError(`Expected ${w}${peek() ? ` near "${peek()!.v}"` : ' at the end of the query'}.`);
    p++;
  };
  const punct = (c: string): void => {
    if (peek()?.v !== c) throw new SoqlError(`Expected "${c}"${peek() ? ` near "${peek()!.v}"` : ''}.`);
    p++;
  };
  const ident = (): string => {
    const t = peek();
    if (t?.t !== 'id') throw new SoqlError(`Expected a field name${t ? ` near "${t.v}"` : ''}.`);
    p++;
    return t.v;
  };

  kw('SELECT');
  const items: SelectItem[] = [];
  for (;;) {
    if (peek()?.v === '(') throw new SoqlError('Child-relationship subqueries are not supported in the practice org. Query the child object on its own instead.');
    const name = ident();
    if (peek()?.v === '(') {
      const agg = name.toUpperCase();
      if (!AGGS.includes(agg)) throw new SoqlError(`${name}() is not supported in the practice org. Supported: ${AGGS.join(', ')}.`);
      p++;
      let field: string | undefined;
      if (peek()?.v !== ')') field = ident();
      punct(')');
      let alias: string | undefined;
      if (peek()?.t === 'id' && !KEYWORDS.has(peek()!.v.toUpperCase())) alias = ident();
      items.push({ agg, field, alias });
    } else {
      if (name.toUpperCase() === 'FIELDS') throw new SoqlError('FIELDS() is not supported; name the fields you need.');
      items.push({ field: name });
    }
    if (peek()?.v === ',') {
      p++;
      continue;
    }
    break;
  }
  kw('FROM');
  const from = ident();

  const value = (): Value => {
    const t = peek();
    if (!t) throw new SoqlError('A value is missing at the end of the query.');
    p++;
    if (t.t === 'str') return t.v;
    if (t.t === 'num') return Number(t.v);
    if (t.t === 'date') return t.v.length === 10 ? { range: [Date.parse(t.v + 'T00:00:00Z'), Date.parse(t.v + 'T00:00:00Z') + DAY] } : Date.parse(t.v.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
    if (t.t === 'id') {
      const u = t.v.toUpperCase();
      if (u === 'NULL') return null;
      if (u === 'TRUE') return true;
      if (u === 'FALSE') return false;
      const range = dateLiteral(u, today);
      if (range) return { range };
    }
    throw new SoqlError(`"${t.v}" is not a value SOQL understands here.`);
  };

  const comparison = (): Cond => {
    const field = ident();
    let not = false;
    if (isKw('NOT')) {
      p++;
      not = true;
    }
    if (isKw('IN')) {
      p++;
      punct('(');
      if (isKw('SELECT')) throw new SoqlError('Semi-join subqueries (IN (SELECT ...)) are not supported in the practice org.');
      const list: Value[] = [];
      for (;;) {
        list.push(value());
        if (peek()?.v === ',') {
          p++;
          continue;
        }
        break;
      }
      punct(')');
      return { k: 'cmp', field, op: not ? 'notin' : 'in', value: list };
    }
    if (isKw('LIKE')) {
      p++;
      const c: Cond = { k: 'cmp', field, op: 'like', value: value() };
      return not ? { k: 'not', a: c } : c;
    }
    if (not) throw new SoqlError('Use NOT IN, or NOT before a condition: NOT (Field = value).');
    const op = peek();
    if (op?.t !== 'op') throw new SoqlError(`Expected an operator after ${field}.`);
    p++;
    return { k: 'cmp', field, op: op.v, value: value() };
  };
  const unary = (): Cond => {
    if (isKw('NOT')) {
      p++;
      return { k: 'not', a: unary() };
    }
    if (peek()?.v === '(') {
      p++;
      const c = or();
      punct(')');
      return c;
    }
    return comparison();
  };
  const and = (): Cond => {
    let c = unary();
    while (isKw('AND')) {
      p++;
      c = { k: 'and', a: c, b: unary() };
    }
    return c;
  };
  const or = (): Cond => {
    let c = and();
    while (isKw('OR')) {
      p++;
      c = { k: 'or', a: c, b: and() };
    }
    return c;
  };

  const query: Query = { items, from, groupBy: [], orderBy: [] };
  if (isKw('WHERE')) {
    p++;
    query.where = or();
  }
  if (isKw('GROUP')) {
    p++;
    kw('BY');
    for (;;) {
      query.groupBy.push(ident());
      if (peek()?.v === ',') {
        p++;
        continue;
      }
      break;
    }
  }
  if (isKw('HAVING')) throw new SoqlError('HAVING is not supported in the practice org; filter the grouped rows in your page instead.');
  if (isKw('ORDER')) {
    p++;
    kw('BY');
    for (;;) {
      let field = ident();
      if (peek()?.v === '(') {
        // ORDER BY an aggregate, e.g. ORDER BY SUM(Amount) DESC
        p++;
        const inner = peek()?.v !== ')' ? ident() : '';
        punct(')');
        field = `${field.toUpperCase()}(${inner})`;
      }
      let desc = false;
      if (isKw('ASC')) p++;
      else if (isKw('DESC')) {
        p++;
        desc = true;
      }
      let nullsLast = desc;
      if (isKw('NULLS')) {
        p++;
        if (isKw('FIRST')) nullsLast = false;
        else if (isKw('LAST')) nullsLast = true;
        else throw new SoqlError('Expected NULLS FIRST or NULLS LAST.');
        p++;
      }
      query.orderBy.push({ field, desc, nullsLast });
      if (peek()?.v === ',') {
        p++;
        continue;
      }
      break;
    }
  }
  if (isKw('LIMIT')) {
    p++;
    const t = peek();
    if (t?.t !== 'num') throw new SoqlError('LIMIT needs a number.');
    p++;
    query.limit = Number(t.v);
  }
  if (isKw('OFFSET')) {
    p++;
    const t = peek();
    if (t?.t !== 'num') throw new SoqlError('OFFSET needs a number.');
    p++;
    query.offset = Number(t.v);
  }
  if (p < toks.length) throw new SoqlError(`Unexpected "${toks[p].v}" in the query.`);
  return query;
}

function dateLiteral(u: string, today: number): [number, number] | undefined {
  const d = new Date(today);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const day0 = Date.UTC(y, m, d.getUTCDate());
  const month = (k: number): [number, number] => [Date.UTC(y, m + k, 1), Date.UTC(y, m + k + 1, 1)];
  const q0 = Math.floor(m / 3) * 3;
  const quarter = (k: number): [number, number] => [Date.UTC(y, q0 + 3 * k, 1), Date.UTC(y, q0 + 3 * k + 3, 1)];
  const dow = (d.getUTCDay() + 7) % 7; // Sunday-start weeks, as Salesforce's default locale.
  const week = (k: number): [number, number] => [day0 - dow * DAY + 7 * k * DAY, day0 - dow * DAY + 7 * (k + 1) * DAY];
  const n = Number(u.split(':')[1]);
  switch (u.split(':')[0]) {
    case 'TODAY':
      return [day0, day0 + DAY];
    case 'YESTERDAY':
      return [day0 - DAY, day0];
    case 'TOMORROW':
      return [day0 + DAY, day0 + 2 * DAY];
    case 'THIS_WEEK':
      return week(0);
    case 'LAST_WEEK':
      return week(-1);
    case 'NEXT_WEEK':
      return week(1);
    case 'THIS_MONTH':
      return month(0);
    case 'LAST_MONTH':
      return month(-1);
    case 'NEXT_MONTH':
      return month(1);
    case 'THIS_QUARTER':
      return quarter(0);
    case 'LAST_QUARTER':
      return quarter(-1);
    case 'NEXT_QUARTER':
      return quarter(1);
    case 'THIS_YEAR':
      return [Date.UTC(y, 0, 1), Date.UTC(y + 1, 0, 1)];
    case 'LAST_YEAR':
      return [Date.UTC(y - 1, 0, 1), Date.UTC(y, 0, 1)];
    case 'NEXT_YEAR':
      return [Date.UTC(y + 1, 0, 1), Date.UTC(y + 2, 0, 1)];
    case 'LAST_90_DAYS':
      return [day0 - 90 * DAY, day0 + DAY];
    case 'NEXT_90_DAYS':
      return [day0, day0 + 91 * DAY];
    case 'LAST_N_DAYS':
      return Number.isFinite(n) ? [day0 - n * DAY, day0 + DAY] : undefined;
    case 'NEXT_N_DAYS':
      return Number.isFinite(n) ? [day0, day0 + (n + 1) * DAY] : undefined;
    case 'LAST_N_MONTHS':
      return Number.isFinite(n) ? [Date.UTC(y, m - n, 1), Date.UTC(y, m, 1)] : undefined;
    case 'NEXT_N_MONTHS':
      return Number.isFinite(n) ? [Date.UTC(y, m + 1, 1), Date.UTC(y, m + 1 + n, 1)] : undefined;
    default:
      return undefined;
  }
}

export class PracticeOrg {
  private readonly today: number;
  private readonly byId = new Map<string, { obj: string; rec: Rec }>();
  readonly schema: Record<string, FieldDef[]>;

  constructor(readonly data: PracticeData = buildPracticeData()) {
    this.schema = data.schema ?? SCHEMA;
    this.today = Date.parse(data.baseDate + 'T12:00:00Z');
    for (const [obj, rows] of Object.entries(data.tables)) for (const rec of rows) this.byId.set(String(rec.Id), { obj, rec });
  }

  private object(name: string): string {
    const obj = Object.keys(this.schema).find((o) => o.toLowerCase() === name.toLowerCase());
    if (!obj) throw new SoqlError(`sObject type '${name}' is not supported. The practice org has: ${Object.keys(this.schema).join(', ')}.`);
    return obj;
  }

  /** Resolves "Name", "Account.Name" or "Owner.Name" to [canonical path, field definition]. */
  private resolve(obj: string, path: string): { path: string[]; def: FieldDef } {
    const parts = path.split('.');
    const out: string[] = [];
    let current = obj;
    for (let i = 0; i < parts.length; i++) {
      const fields = this.schema[current];
      if (i < parts.length - 1) {
        const ref = fields.find((f) => f.type === 'reference' && relOf(f.name).toLowerCase() === parts[i].toLowerCase());
        if (!ref) throw new SoqlError(`Didn't understand relationship '${parts[i]}' on ${current}. Relationships: ${fields.filter((f) => f.type === 'reference').map((f) => relOf(f.name)).join(', ') || 'none'}.`);
        out.push(relOf(ref.name));
        current = ref.to!;
      } else {
        const def = fields.find((f) => f.name.toLowerCase() === parts[i].toLowerCase());
        if (!def) throw new SoqlError(`No such column '${parts[i]}' on entity '${current}'. Fields: ${fields.map((f) => f.name).join(', ')}.`);
        out.push(def.name);
        return { path: out, def };
      }
    }
    throw new SoqlError(`Could not read field ${path}.`);
  }

  private get(rec: Rec, path: string[]): unknown {
    let cur: Rec | undefined = rec;
    for (let i = 0; i < path.length - 1; i++) {
      const id: unknown = cur?.[fieldOfRel(path[i])];
      cur = id ? (this.byId.get(String(id))?.rec as Rec) : undefined;
      if (!cur) return null;
    }
    return cur?.[path[path.length - 1]] ?? null;
  }

  private test(obj: string, rec: Rec, c: Cond): boolean {
    if (c.k === 'and' || c.k === 'or') return c.k === 'and' ? this.test(obj, rec, c.a) && this.test(obj, rec, c.b) : this.test(obj, rec, c.a) || this.test(obj, rec, c.b);
    if (c.k === 'not') return !this.test(obj, rec, c.a);
    const { path, def } = this.resolve(obj, c.field);
    const v = this.get(rec, path);
    const isDate = def.type === 'date' || def.type === 'datetime';
    const asMs = (x: unknown): number => Date.parse(def.type === 'date' ? `${x}T00:00:00Z` : String(x).replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
    const eq = (val: Value): boolean => {
      if (val === null) return v === null;
      if (v === null) return false;
      if (typeof val === 'object' && !Array.isArray(val) && 'range' in val) {
        const ms = asMs(v);
        return ms >= val.range[0] && ms < val.range[1];
      }
      if (isDate && typeof val === 'number') return asMs(v) === val;
      if (typeof val === 'string' && typeof v === 'string') return v.toLowerCase() === val.toLowerCase();
      return v === val;
    };
    switch (c.op) {
      case '=':
        return eq(c.value);
      case '!=':
        return !eq(c.value);
      case 'in':
        return (c.value as Value[]).some(eq);
      case 'notin':
        return !(c.value as Value[]).some(eq);
      case 'like': {
        if (typeof c.value !== 'string') throw new SoqlError('LIKE needs a text value.');
        if (v === null) return false;
        const re = new RegExp('^' + c.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$', 'is');
        return re.test(String(v));
      }
      default: {
        if (v === null || c.value === null) return false;
        let a: any;
        let lo: any;
        let hi: any;
        const val = c.value;
        if (isDate) {
          a = asMs(v);
          if (typeof val === 'object' && !Array.isArray(val) && 'range' in val) [lo, hi] = val.range;
          else if (typeof val === 'number') lo = hi = val;
          else throw new SoqlError(`${c.field} is a date: compare it with a date such as 2025-01-31 or TODAY.`);
          if (lo !== hi) {
            if (c.op === '<') return a < lo;
            if (c.op === '<=') return a < hi;
            if (c.op === '>') return a >= hi;
            return a >= lo;
          }
        } else {
          a = typeof v === 'string' ? v.toLowerCase() : (v as number);
          lo = hi = typeof val === 'string' ? val.toLowerCase() : (val as number);
        }
        if (c.op === '<') return a < lo;
        if (c.op === '<=') return a <= lo;
        if (c.op === '>') return a > lo;
        return a >= lo;
      }
    }
  }

  query(soql: string, maxRows = 2000): { totalSize: number; done: true; records: Rec[] } {
    const q = parse(soql, this.today);
    const obj = this.object(q.from);
    let rows = this.data.tables[obj].filter((r) => !q.where || this.test(obj, r, q.where));
    const hasAgg = q.items.some((i) => i.agg);

    if (hasAgg || q.groupBy.length) {
      if (q.items.length === 1 && q.items[0].agg === 'COUNT' && !q.items[0].field && !q.groupBy.length) {
        return { totalSize: rows.length, done: true, records: [] };
      }
      const groupPaths = q.groupBy.map((g) => this.resolve(obj, g));
      for (const i of q.items) {
        if (!i.agg && !groupPaths.some((g) => g.path.join('.').toLowerCase() === this.resolve(obj, i.field!).path.join('.').toLowerCase())) {
          throw new SoqlError(`Field ${i.field} must be grouped or aggregated.`);
        }
      }
      const groups = new Map<string, Rec[]>();
      for (const r of rows) {
        const key = JSON.stringify(groupPaths.map((g) => this.get(r, g.path)));
        groups.set(key, [...(groups.get(key) ?? []), r]);
      }
      if (!groupPaths.length && !groups.size) groups.set('[]', []);
      let n = 0;
      const aliasOf = new Map<SelectItem, string>();
      for (const i of q.items) if (i.agg) aliasOf.set(i, i.alias ?? `expr${n++}`);
      let out: Rec[] = [...groups.values()].map((members) => {
        const o: Rec = { attributes: { type: 'AggregateResult' } };
        for (const i of q.items) {
          if (!i.agg) {
            const { path } = this.resolve(obj, i.field!);
            o[path[path.length - 1]] = this.get(members[0], path);
            continue;
          }
          const vals = i.field ? members.map((m) => this.get(m, this.resolve(obj, i.field!).path)).filter((x) => x !== null) : members;
          let v: unknown;
          if (i.agg === 'COUNT') v = vals.length;
          else if (i.agg === 'COUNT_DISTINCT') v = new Set(vals.map((x) => String(x).toLowerCase())).size;
          else if (i.agg === 'SUM') v = vals.reduce((s: number, x) => s + Number(x), 0);
          else if (i.agg === 'AVG') v = vals.length ? vals.reduce((s: number, x) => s + Number(x), 0) / vals.length : null;
          else if (i.agg === 'MIN') v = vals.length ? vals.reduce((a, b) => ((b as never) < (a as never) ? b : a)) : null;
          else v = vals.length ? vals.reduce((a, b) => ((b as never) > (a as never) ? b : a)) : null;
          o[aliasOf.get(i)!] = v;
        }
        return o;
      });
      if (q.orderBy.length) {
        const keyOf = (f: string): string => {
          const m = /^(\w+)\((.*)\)$/.exec(f);
          if (m) {
            const item = q.items.find((i) => i.agg === m[1].toUpperCase() && (i.field ?? '').toLowerCase() === m[2].toLowerCase());
            if (!item) throw new SoqlError(`ORDER BY ${f} must also be in the SELECT list.`);
            return aliasOf.get(item)!;
          }
          const item = q.items.find((i) => i.alias?.toLowerCase() === f.toLowerCase());
          if (item) return aliasOf.get(item)!;
          const { path } = this.resolve(obj, f);
          return path[path.length - 1];
        };
        const keys = q.orderBy.map((o) => ({ ...o, key: keyOf(o.field) }));
        out = out.sort((a, b) => {
          for (const k of keys) {
            const r = compare(a[k.key], b[k.key], k.desc, k.nullsLast);
            if (r) return r;
          }
          return 0;
        });
      }
      out = out.slice(q.offset ?? 0, (q.offset ?? 0) + Math.min(q.limit ?? maxRows, maxRows));
      return { totalSize: out.length, done: true, records: out };
    }

    const order = q.orderBy.map((o) => ({ ...o, path: this.resolve(obj, o.field).path }));
    if (order.length) {
      rows = [...rows].sort((a, b) => {
        for (const o of order) {
          const r = compare(this.get(a, o.path), this.get(b, o.path), o.desc, o.nullsLast);
          if (r) return r;
        }
        return 0;
      });
    }
    const total = rows.length;
    rows = rows.slice(q.offset ?? 0, (q.offset ?? 0) + Math.min(q.limit ?? maxRows, maxRows));
    const fields = q.items.map((i) => this.resolve(obj, i.field!).path);
    const records = rows.map((r) => {
      const o: Rec = { attributes: { type: obj } };
      for (const path of fields) {
        let target = o;
        let src: Rec | undefined = r;
        let srcObj = obj;
        for (let i = 0; i < path.length - 1; i++) {
          const id: unknown = src?.[fieldOfRel(path[i])];
          const parent = id ? this.byId.get(String(id)) : undefined;
          if (!parent) {
            target[path[i]] = null;
            target = {};
            src = undefined;
            break;
          }
          if (!target[path[i]]) target[path[i]] = { attributes: { type: parent.obj } };
          target = target[path[i]] as Rec;
          src = parent.rec;
          srcObj = parent.obj;
        }
        if (src) target[path[path.length - 1]] = src[path[path.length - 1]] ?? null;
        void srcObj;
      }
      return o;
    });
    return { totalSize: total, done: true, records };
  }
}

function compare(a: unknown, b: unknown, desc: boolean, nullsLast: boolean): number {
  if (a === null || a === undefined) return b === null || b === undefined ? 0 : nullsLast ? 1 : -1;
  if (b === null || b === undefined) return nullsLast ? -1 : 1;
  const x = typeof a === 'string' ? a.toLowerCase() : (a as number);
  const y = typeof b === 'string' ? b.toLowerCase() : (b as number);
  const r = x < y ? -1 : x > y ? 1 : 0;
  return desc ? -r : r;
}

/** Removes the "attributes" keys, as a page usually wants plain rows. */
export function stripAttributes(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stripAttributes);
  if (v && typeof v === 'object') {
    const o: Rec = {};
    for (const [k, x] of Object.entries(v)) if (k !== 'attributes') o[k] = stripAttributes(x);
    return o;
  }
  return v;
}
