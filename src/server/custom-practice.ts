/**
 * Your own practice org: the administrator uploads the objects, fields and made-up rows of the team's
 * CRM (a JSON file kept in the data folder, never in the code repository). The built-in SOQL engine
 * then answers queries on those objects instead of the Sales Cloud sample.
 *
 * File format (version 1):
 * {
 *   "version": 1,
 *   "description": "optional, one line shown to the admin",
 *   "objects": {
 *     "Account": {
 *       "fields": [ { "name": "Name", "type": "string" }, { "name": "Status__c", "type": "picklist", "values": ["Active", "Inactive"] } ],
 *       "rows": [ { "Id": "001A", "Name": "Bluepeak Logistics", "Status__c": "Active" } ]
 *     },
 *     "Work_Order__c": {
 *       "fields": [ { "name": "Account__c", "type": "reference", "to": "Account" }, { "name": "Due_Date__c", "type": "date" } ],
 *       "rows": [ { "Account__c": "001A", "Due_Date__c": "@today-3" } ]
 *     }
 *   }
 * }
 * - "Id" is added when missing (fields and rows). Lookups end in Id (AccountId → Account.Name) or
 *   __c (Account__c → Account__r.Name).
 * - Dates may be written relative to the day the server starts: "@today", "@today-30", "@today+7",
 *   so that THIS_MONTH and LAST_N_DAYS queries keep returning rows.
 */
import type { FieldDef, FieldType, PracticeData } from './practice';

export class PracticeFileError extends Error {}

const TYPES: FieldType[] = ['id', 'string', 'email', 'phone', 'picklist', 'currency', 'number', 'percent', 'date', 'datetime', 'boolean', 'reference'];
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,79}$/;
const LIMITS = { objects: 30, fields: 80, rows: 5000, allRows: 50_000 };

const fail = (m: string): never => {
  throw new PracticeFileError(m);
};

const DAY = 86_400_000;
const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const isoDt = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, '.000+0000');

function relative(v: unknown, type: FieldType, today: number): unknown {
  if (typeof v !== 'string') return v;
  const m = /^@today(?:([+-])(\d{1,5}))?$/i.exec(v.trim());
  if (!m) return v;
  const ms = today + (m[1] === '-' ? -1 : 1) * Number(m[2] ?? 0) * DAY;
  return type === 'datetime' ? isoDt(ms) : isoDay(ms);
}

export interface PracticeFileSummary {
  description?: string;
  objects: Array<{ name: string; fields: number; rows: number }>;
}

/** Parses and checks an uploaded practice file. Throws PracticeFileError with a message for the admin. */
export function parsePracticeFile(input: unknown, today = new Date()): { data: PracticeData; summary: PracticeFileSummary } {
  const f = input as any;
  if (!f || typeof f !== 'object' || f.version !== 1 || !f.objects || typeof f.objects !== 'object') fail('Not a practice data file: expected { "version": 1, "objects": { ... } }.');
  const names = Object.keys(f.objects);
  if (!names.length) fail('The file has no objects.');
  if (names.length > LIMITS.objects) fail(`At most ${LIMITS.objects} objects.`);
  const t0 = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), 12);

  const schema: Record<string, FieldDef[]> = {};
  for (const obj of names) {
    if (!NAME.test(obj)) fail(`Object name "${obj}" is not valid (letters, digits, underscore; starts with a letter).`);
    const o = f.objects[obj];
    if (!o || !Array.isArray(o.fields)) fail(`${obj}: "fields" must be a list.`);
    if (o.fields.length > LIMITS.fields) fail(`${obj}: at most ${LIMITS.fields} fields.`);
    const fields: FieldDef[] = [];
    const seen = new Set<string>();
    for (const raw of o.fields) {
      const name = String(raw?.name ?? '');
      if (!NAME.test(name)) fail(`${obj}: field name "${name}" is not valid.`);
      if (seen.has(name.toLowerCase())) fail(`${obj}: field ${name} appears twice.`);
      seen.add(name.toLowerCase());
      const type = (raw.type ?? 'string') as FieldType;
      if (!TYPES.includes(type)) fail(`${obj}.${name}: type must be one of ${TYPES.join(', ')}.`);
      const def: FieldDef = { name, type };
      if (type === 'reference') {
        if (!/(Id|__c)$/.test(name)) fail(`${obj}.${name}: a lookup field name must end in Id or __c.`);
        if (!names.includes(String(raw.to))) fail(`${obj}.${name}: "to" must name another object in the file.`);
        def.to = String(raw.to);
      }
      if (raw.values !== undefined) {
        if (!Array.isArray(raw.values) || raw.values.some((x: unknown) => typeof x !== 'string') || raw.values.length > 100) fail(`${obj}.${name}: "values" must be a list of up to 100 texts.`);
        def.values = raw.values;
      }
      fields.push(def);
    }
    if (!seen.has('id')) fields.unshift({ name: 'Id', type: 'id' });
    schema[obj] = fields;
  }

  const tables: Record<string, Record<string, unknown>[]> = {};
  const ids = new Set<string>();
  let total = 0;
  names.forEach((obj, oi) => {
    const rows = f.objects[obj].rows ?? [];
    if (!Array.isArray(rows)) fail(`${obj}: "rows" must be a list.`);
    if (rows.length > LIMITS.rows) fail(`${obj}: at most ${LIMITS.rows} rows.`);
    total += rows.length;
    if (total > LIMITS.allRows) fail(`At most ${LIMITS.allRows} rows in all.`);
    const fields = schema[obj];
    const byName = new Map(fields.map((d) => [d.name.toLowerCase(), d]));
    tables[obj] = rows.map((raw: any, i: number) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(`${obj}: row ${i + 1} is not an object.`);
      const rec: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(raw)) {
        const d = byName.get(k.toLowerCase());
        if (!d) fail(`${obj}: row ${i + 1} has field ${k}, which is not in "fields".`);
        if (v !== null && typeof v === 'object') fail(`${obj}.${k}: row ${i + 1} must hold a plain value.`);
        rec[d!.name] = relative(v, d!.type, t0);
      }
      for (const d of fields) if (!(d.name in rec)) rec[d.name] = null;
      if (rec.Id === null || rec.Id === undefined || rec.Id === '') rec.Id = `a${String(oi).padStart(2, '0')}${String(i + 1).padStart(12, '0')}AAA`;
      rec.Id = String(rec.Id);
      if (ids.has(rec.Id as string)) fail(`Id ${rec.Id} is used twice.`);
      ids.add(rec.Id as string);
      return rec;
    });
  });
  // Lookups must point at rows that exist.
  for (const obj of names) {
    for (const d of schema[obj].filter((x) => x.type === 'reference')) {
      const targets = new Set(tables[d.to!].map((r) => r.Id));
      const bad = tables[obj].find((r) => r[d.name] !== null && !targets.has(r[d.name]));
      if (bad) fail(`${obj}.${d.name}: value ${String(bad[d.name])} is not the Id of a ${d.to} row.`);
    }
  }
  return {
    data: { baseDate: isoDay(t0), tables, schema },
    summary: { description: typeof f.description === 'string' ? f.description.slice(0, 200) : undefined, objects: names.map((n) => ({ name: n, fields: schema[n].length, rows: tables[n].length })) },
  };
}

/** A small example to start from: invented objects, invented data. */
export const PRACTICE_TEMPLATE = {
  version: 1,
  description: 'Example: replace with your own objects and made-up rows (no real customer data).',
  objects: {
    Account: {
      fields: [
        { name: 'Name', type: 'string' },
        { name: 'Site_Type__c', type: 'picklist', values: ['Office', 'Warehouse', 'Store'] },
        { name: 'City__c', type: 'string' },
        { name: 'Status__c', type: 'picklist', values: ['Active', 'Inactive'] },
      ],
      rows: [
        { Id: 'ACC-001', Name: 'Bluepeak Logistics', Site_Type__c: 'Warehouse', City__c: 'Lyon', Status__c: 'Active' },
        { Id: 'ACC-002', Name: 'Harborline Offices', Site_Type__c: 'Office', City__c: 'Porto', Status__c: 'Active' },
        { Id: 'ACC-003', Name: 'Oakridge Market', Site_Type__c: 'Store', City__c: 'Ghent', Status__c: 'Inactive' },
      ],
    },
    Engineer__c: {
      fields: [
        { name: 'Name', type: 'string' },
        { name: 'Region__c', type: 'string' },
      ],
      rows: [
        { Id: 'USR-001', Name: 'Maya Costa', Region__c: 'South' },
        { Id: 'USR-002', Name: 'Jonas Fischer', Region__c: 'North' },
      ],
    },
    Work_Order__c: {
      fields: [
        { name: 'Account__c', type: 'reference', to: 'Account' },
        { name: 'Owner__c', type: 'reference', to: 'Engineer__c' },
        { name: 'Due_Date__c', type: 'date' },
        { name: 'Status__c', type: 'picklist', values: ['Open', 'Done', 'Cancelled'] },
      ],
      rows: [
        { Account__c: 'ACC-001', Owner__c: 'USR-001', Due_Date__c: '@today-2', Status__c: 'Done' },
        { Account__c: 'ACC-002', Owner__c: 'USR-002', Due_Date__c: '@today+5', Status__c: 'Open' },
        { Account__c: 'ACC-001', Owner__c: 'USR-001', Due_Date__c: '@today-40', Status__c: 'Cancelled' },
      ],
    },
  },
};
