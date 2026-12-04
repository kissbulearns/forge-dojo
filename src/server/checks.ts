import type { Exercise } from '../course/types';
import type { CheckResult } from './progress';

export interface Sources {
  db?: string;
  answer?: string;
  prompt?: string;
  code?: string;
  files?: string[];
  bridge?: string[];
  output?: string;
}

export function hasJson(text: string): boolean {
  const candidates = [text.trim(), ...[...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1].trim())];
  const brace = text.indexOf('{');
  if (brace >= 0) candidates.push(text.slice(brace, text.lastIndexOf('}') + 1));
  return candidates.some((c) => {
    try {
      JSON.parse(c);
      return c.length > 1;
    } catch {
      return false;
    }
  });
}

export function evaluate(ex: Exercise, s: Sources): CheckResult[] {
  return (ex.checks ?? []).map((c) => {
    const text = c.on === 'files' ? (s.files ?? []).join('\n') : c.on === 'bridge' ? (s.bridge ?? []).join('\n') : String(s[c.on] ?? '');
    let ok: boolean;
    if (c.json) ok = hasJson(text);
    else {
      let re: RegExp;
      try {
        re = new RegExp(c.re ?? '', c.on === 'files' || c.on === 'db' ? 'im' : 'i');
      } catch {
        re = /$^/;
      }
      ok = re.test(text);
    }
    return { label: c.label, ok: c.not ? !ok : ok };
  });
}

/** The largest fenced block in a language, or a bare HTML document. */
export function extractBlock(text: string, lang: 'html' | 'python' | 'sql'): string | undefined {
  if (lang === 'sql') {
    // SQL answers often come as several blocks (create, insert, select): run them all, in order.
    const blocks = [...text.matchAll(/```(?:sql|postgresql|postgres|pgsql|plpgsql)?[ \t]*\r?\n([\s\S]*?)```/gi)].map((m) => m[1].trim()).filter((b) => /\b(select|create|insert|update|delete|with|explain|drop|alter|values)\b/i.test(b));
    if (blocks.length) return blocks.map((b) => (/;\s*$/.test(b) ? b : `${b};`)).join('\n\n');
    const open = /```(?:sql|postgresql|pgsql)[ \t]*\r?\n([\s\S]*)$/i.exec(text);
    return open ? open[1].trim() : undefined;
  }
  const re = lang === 'html' ? /```(?:html|htm)?[ \t]*\r?\n([\s\S]*?)```/gi : /```(?:python|py)?[ \t]*\r?\n([\s\S]*?)```/gi;
  const blocks = [...text.matchAll(re)].map((m) => m[1]).filter((b) => (lang === 'html' ? /<\w/.test(b) : b.trim().length > 0));
  if (blocks.length) return blocks.sort((a, b) => b.length - a.length)[0].trim();
  if (lang === 'html') {
    const start = text.search(/<!doctype html|<html/i);
    if (start >= 0) {
      const end = text.toLowerCase().lastIndexOf('</html>');
      return text.slice(start, end > start ? end + 7 : undefined).trim();
    }
    // An unterminated block (the reply was cut off): take what is there.
    const open = /```(?:html|htm)[ \t]*\r?\n([\s\S]*)$/i.exec(text);
    if (open) return open[1].trim();
  } else {
    const open = /```(?:python|py)[ \t]*\r?\n([\s\S]*)$/i.exec(text);
    if (open) return open[1].trim();
  }
  return undefined;
}
