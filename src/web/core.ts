import DOMPurify from 'dompurify';
import { marked } from 'marked';

export interface Flags {
  demo: boolean;
  insecureHttp: boolean;
  needsSetup: boolean;
  authMode: 'windows' | 'local';
  domain?: string;
  paused: boolean;
  announcement: string;
  leaderboard: boolean;
  ai: boolean;
  python: 'server' | 'browser' | 'off';
  /** Track titles, as renamed by the administrator. */
  trackNames?: Record<string, string>;
  budget?: { tokensToday: number; tokenLimit: number };
}

export const S = {
  user: null as null | { id: string; name: string; login: string; email?: string; role: string },
  csrf: '',
  flags: {} as Flags,
};

export const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export const md = (text: string): string => DOMPurify.sanitize(marked.parse(text || '', { gfm: true, async: false }) as string, { FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe'], FORBID_ATTR: ['style'] });
export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document): T => root.querySelector(sel) as T;
export const $$ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document): T[] => [...root.querySelectorAll(sel)] as T[];
export const isAdmin = (): boolean => S.user?.role === 'admin';

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(method !== 'GET' ? { 'X-Dojo-CSRF': S.csrf } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (res.status === 401 && S.user) {
    S.user = null;
    location.hash = '';
    location.reload();
  }
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status}).`);
  return data as T;
}

/** POST that answers with newline-delimited JSON events. */
export async function streamApi(path: string, body: unknown, onEvent: (e: any) => void, signal?: AbortSignal): Promise<void> {
  const res = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Dojo-CSRF': S.csrf }, body: JSON.stringify(body), signal });
  if (!res.ok || !res.body) {
    let msg = `Request failed (${res.status}).`;
    try {
      msg = (await res.json()).error || msg;
    } catch {
      // keep the status message
    }
    throw new Error(msg);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) onEvent(JSON.parse(line));
    }
  }
  if (buf.trim()) onEvent(JSON.parse(buf));
}

export function toast(text: string, bad = false): void {
  let box = $('.toasts');
  if (!box) {
    box = document.createElement('div');
    box.className = 'toasts';
    document.body.append(box);
  }
  const t = document.createElement('div');
  t.className = `toast${bad ? ' bad' : ''}`;
  t.textContent = text;
  box.append(t);
  setTimeout(() => t.remove(), bad ? 7000 : 3500);
}

export async function attempt<T>(fn: () => Promise<T>, okText?: string): Promise<T | undefined> {
  try {
    const out = await fn();
    if (okText) toast(okText);
    return out;
  } catch (e) {
    toast((e as Error).message, true);
    return undefined;
  }
}

export const KIND: Record<string, { label: string; icon: string }> = {
  text: { label: 'Text', icon: '✍️' },
  page: { label: 'Build', icon: '🧩' },
  crm: { label: 'CRM', icon: '☁️' },
  python: { label: 'Excel + Python', icon: '📊' },
  agent: { label: 'Agent', icon: '🤖' },
  sql: { label: 'SQL', icon: '🐘' },
};

/** The kind label, with data pages on the database shown as such. */
export const kindOf = (e: { kind: string; track?: string }): { label: string; icon: string } => (e.kind === 'crm' && e.track === 'postgres' ? { label: 'Data page', icon: '🐘' } : KIND[e.kind]);

export const TRACK_CHIP: Record<string, string> = { salesforce: '☁️ Salesforce', excel: '📊 Excel', postgres: '🐘 PostgreSQL' };
const TRACK_ICON: Record<string, string> = { salesforce: '☁️', excel: '📊', postgres: '🐘' };
const SHORT: Record<string, string> = { 'Salesforce Sales Cloud': 'Salesforce', 'Excel and Python': 'Excel' };
/** Uses the administrator's track names in chips (a renamed track keeps its icon). */
export function applyTrackNames(names: Record<string, string> = {}): void {
  for (const [id, title] of Object.entries(names)) if (TRACK_ICON[id]) TRACK_CHIP[id] = `${TRACK_ICON[id]} ${esc(SHORT[title] ?? title)}`;
}

export const stars = (n: number, of = 3): string => `<span class="stars" aria-label="${n} of ${of} stars">${'★'.repeat(n)}<span class="dim">${'★'.repeat(Math.max(0, of - n))}</span></span>`;

export const fmtNum = (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n)));
export const fmtUsd = (n: number): string => `$${n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString()}`;
export const ago = (iso?: string): string => {
  if (!iso) return '—';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};

export function csv(rows: Array<Record<string, unknown>>): string {
  const cols: string[] = [];
  for (const r of rows) for (const k of Object.keys(r ?? {})) if (!cols.includes(k)) cols.push(k);
  const cell = (v: unknown): string => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [cols.map(cell).join(','), ...rows.map((r) => cols.map((c) => cell(r?.[c])).join(','))].join('\r\n');
}

export function download(name: string, text: string, type = 'text/csv;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob(['﻿' + text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name.replace(/[^A-Za-z0-9._ -]/g, '_') || 'export.csv';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Fuel gauge in the header: today's tokens against the learner's cap. */
export function setFuel(b?: { tokensToday: number; tokenLimit: number }): void {
  const el = $('#fuel');
  if (!el || !b) return;
  const left = Math.max(0, 1 - b.tokensToday / Math.max(1, b.tokenLimit));
  el.innerHTML = `<span class="fuel-bar"><i style="width:${Math.round(left * 100)}%" class="${left < 0.15 ? 'low' : left < 0.4 ? 'mid' : ''}"></i></span><span class="fuel-txt">${Math.round(left * 100)}% fuel</span>`;
  el.title = `Today's AI fuel: ${fmtNum(b.tokensToday)} of ${fmtNum(b.tokenLimit)} tokens used. It refills tomorrow.`;
}
