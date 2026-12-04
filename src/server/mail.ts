import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';

export interface MailMessage {
  from: string;
  to: string;
  subject: string;
  text: string;
  attachment?: { name: string; content: string };
}

const encodeHeader = (s: string): string => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);
const b64lines = (s: string): string => Buffer.from(s, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
const clean = (s: string): string => s.replace(/[\r\n]+/g, ' ').slice(0, 200);

export function buildMime(m: MailMessage): string {
  const boundary = `dojo_${crypto.randomBytes(8).toString('hex')}`;
  const headers = [
    `From: Forge Dojo <${m.from}>`,
    `To: <${m.to}>`,
    `Subject: ${encodeHeader(clean(m.subject))}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomBytes(10).toString('hex')}@${m.from.split('@')[1] ?? 'forge-dojo'}>`,
    'MIME-Version: 1.0',
  ];
  if (!m.attachment) return [...headers, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64lines(m.text)].join('\r\n');
  const name = m.attachment.name.replace(/[^A-Za-z0-9._ -]/g, '_').slice(0, 80) || 'data.csv';
  return [
    ...headers,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64lines(m.text),
    `--${boundary}`,
    `Content-Type: text/csv; charset=utf-8; name="${name}"`,
    `Content-Disposition: attachment; filename="${name}"`,
    'Content-Transfer-Encoding: base64',
    '',
    b64lines('﻿' + m.attachment.content),
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

/** Plain SMTP to an internal relay that needs no credentials: EHLO, MAIL, RCPT, DATA, QUIT. */
export function sendSmtp(host: string, port: number, m: MailMessage, timeoutMs = 20_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    let buf = '';
    let step = 0;
    const data = buildMime(m).replace(/\r\n\./g, '\r\n..') + '\r\n.\r\n';
    const commands = [`EHLO ${os.hostname().replace(/[^A-Za-z0-9.-]/g, '') || 'forge-dojo'}`, `MAIL FROM:<${m.from}>`, `RCPT TO:<${m.to}>`, 'DATA', data, 'QUIT'];
    const expect = [220, 250, 250, 250, 354, 250, 221];
    const finish = (e?: Error) => {
      socket.removeAllListeners();
      socket.destroy();
      if (e) reject(e);
      else resolve();
    };
    socket.setTimeout(timeoutMs, () => finish(new Error(`The mail server ${host}:${port} did not answer in time.`)));
    socket.on('error', (e) => finish(new Error(`Could not reach the mail server ${host}:${port} (${(e as NodeJS.ErrnoException).code ?? e.message}).`)));
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      for (;;) {
        const lines = buf.split('\r\n');
        // A reply is complete at a line "NNN text" (not "NNN-text").
        const end = lines.findIndex((l) => /^\d{3}(?: |$)/.test(l));
        if (end < 0 || end === lines.length - 1) return;
        const reply = lines.slice(0, end + 1);
        buf = lines.slice(end + 1).join('\r\n');
        const code = Number(reply[end].slice(0, 3));
        if (code !== expect[step]) {
          if (step === 6) return finish();
          return finish(new Error(`The mail server refused the message (${reply[end].slice(0, 200)}).`));
        }
        if (step === 6) return finish();
        socket.write(step === 4 ? commands[step] : commands[step] + '\r\n');
        step++;
        if (step === 6) {
          // The QUIT reply is optional for success: the message was accepted at step 5.
        }
      }
    });
  });
}

/** Writes the message to an outbox folder instead of sending it (demo mode, or no relay configured). */
export function writeOutbox(dir: string, m: MailMessage): string {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${m.to.replace(/[^A-Za-z0-9.@_-]/g, '_')}.eml`);
  fs.writeFileSync(file, buildMime(m));
  return file;
}

export function toCsv(rows: Array<Record<string, unknown>>): string {
  const cols: string[] = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
  const cell = (v: unknown): string => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    // Neutralise spreadsheet formulas in exported data.
    const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [cols.map(cell).join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n');
}
