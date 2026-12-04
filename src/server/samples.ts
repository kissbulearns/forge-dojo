import * as fs from 'node:fs';
import * as path from 'node:path';
import type { PracticeData } from './practice';
import { Cell, writeXlsx } from './xlsx';

/** Sample workbooks for the Excel exercises, made from the practice org with deliberate differences. */
export const SAMPLE_FILES = ['accounts_crm.xlsx', 'accounts_finance.xlsx', 'contacts_export.xlsx', 'cases_last_12_months.xlsx', 'opportunities_won.xlsx', 'invoices.xlsx'] as const;

export function writeSamples(dir: string, data: PracticeData): void {
  fs.mkdirSync(dir, { recursive: true });
  const marker = path.join(dir, '.version');
  if (fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') === '2') return;
  const s = sampleSheets(data);
  const files: Record<string, Array<{ name: string; rows: Cell[][] }>> = {
    'accounts_crm.xlsx': [{ name: 'Accounts', rows: s.crm }],
    'accounts_finance.xlsx': [{ name: 'Customers', rows: s.fin }],
    'contacts_export.xlsx': [{ name: 'Contacts', rows: s.contacts }],
    'cases_last_12_months.xlsx': [{ name: 'Cases', rows: s.cases }],
    'opportunities_won.xlsx': [{ name: 'Won', rows: s.opps }],
    'invoices.xlsx': [{ name: 'Invoices', rows: s.inv }],
  };
  for (const [file, sheets] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), writeXlsx(sheets));
  fs.writeFileSync(marker, '2');
}

/** The sample sheets as rows (first row = header). Also loaded into the shared PostgreSQL schema. */
export function sampleSheets(data: PracticeData): Record<'crm' | 'fin' | 'contacts' | 'cases' | 'opps' | 'inv', Cell[][]> {
  const t = data.tables;
  const byId = new Map<string, Record<string, unknown>>();
  for (const rows of Object.values(t)) for (const r of rows) byId.set(String(r.Id), r);
  const name = (id: unknown): string => String(byId.get(String(id))?.Name ?? '');
  const day = (v: unknown): string => (v ? String(v).slice(0, 10) : '');

  const accounts = t.Account;
  const crm: Cell[][] = [['Account Number', 'Account Name', 'City', 'Country', 'Industry', 'Annual Revenue', 'Owner']];
  for (const a of accounts) crm.push([a.AccountNumber as string, a.Name as string, a.BillingCity as string, a.BillingCountry as string, a.Industry as string, a.AnnualRevenue as number, name(a.OwnerId)]);

  const fin: Cell[][] = [['Customer No', 'Customer Name', 'City', 'Annual Revenue (USD)', 'Credit Limit', 'Status']];
  accounts.forEach((a, i) => {
    if (i === 5 || i === 17 || i === 29) return; // missing in finance
    let n = String(a.Name);
    if (i === 3) n = n.toUpperCase();
    if (i === 11) n = `${n} Ltd`;
    if (i === 22) n = n.replace(' ', '  ');
    let rev = Number(a.AnnualRevenue);
    if (i === 2 || i === 14 || i === 26 || i === 33) rev = Math.round(rev * (i % 2 ? 1.12 : 0.9));
    const city = i === 8 ? 'Unknown' : i === 19 ? String(a.BillingCity).toLowerCase() : (a.BillingCity as string);
    fin.push([a.AccountNumber as string, n, city, rev, Math.round(rev / 40 / 1000) * 1000, i % 13 === 0 ? 'On hold' : 'Active']);
  });
  fin.push(['ACC-2001', 'Quayside Freight', 'Rotterdam', 41_000_000, 1_000_000, 'Active']);
  fin.push(['ACC-2002', 'Larkspur Hotels', 'Lisbon', 18_500_000, 450_000, 'Active']);

  const contacts: Cell[][] = [['First Name', 'Last Name', 'Email', 'Phone', 'Account Name', 'Title', 'Created Date']];
  for (const c of t.Contact) contacts.push([c.FirstName as string, c.LastName as string, (c.Email as string) ?? '', (c.Phone as string) ?? '', name(c.AccountId), c.Title as string, day(c.CreatedDate)]);

  const cases: Cell[][] = [['Case Number', 'Subject', 'Account', 'Priority', 'Status', 'Origin', 'Type', 'Created', 'Closed']];
  for (const c of t.Case) cases.push([c.CaseNumber as string, c.Subject as string, name(c.AccountId), c.Priority as string, c.Status as string, c.Origin as string, c.Type as string, day(c.CreatedDate), day(c.ClosedDate)]);

  const won = t.Opportunity.filter((o) => o.IsWon);
  const opps: Cell[][] = [['Opportunity Id', 'Opportunity Name', 'Account', 'Close Date', 'Amount', 'Owner']];
  for (const o of won) opps.push([o.Id as string, o.Name as string, name(o.AccountId), o.CloseDate as string, o.Amount as number, name(o.OwnerId)]);

  const inv: Cell[][] = [['Invoice No', 'Opportunity Ref', 'Customer', 'Invoice Date', 'Invoiced Amount']];
  won.forEach((o, i) => {
    if (i % 11 === 4) return; // not invoiced
    let amount = Number(o.Amount);
    if (i % 9 === 2) amount = Math.round(amount * 1.05);
    if (i % 13 === 7) amount = amount - 50; // under 1%: tolerated
    const date = new Date(Date.parse(String(o.CloseDate)) + (5 + (i % 20)) * 86_400_000).toISOString().slice(0, 10);
    inv.push([`INV-${50000 + i}`, o.Id as string, name(o.AccountId), date, amount]);
    if (i === 6) inv.push([`INV-${59000 + i}`, o.Id as string, name(o.AccountId), date, amount]); // duplicate invoice
  });

  return { crm, fin, contacts, cases, opps, inv };
}
