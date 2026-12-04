import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { DojoConfig } from './config';

export interface PyResult {
  exitCode: number | null;
  output: string;
  timedOut: boolean;
  /** New files the script wrote, copied to outDir. */
  files: string[];
}

const MAX_OUTPUT = 40_000;

/**
 * Runs a generated script in a fresh temporary folder that holds copies of the input files.
 * This is real code execution on the server: it is off unless python.enabled is true, and the
 * service account's permissions are the real boundary. The time limit and the throw-away folder
 * limit accidents; they do not contain a determined attacker.
 */
export function runPython(cfg: DojoConfig, script: string, inputs: string[], outDir: string, signal?: AbortSignal): Promise<PyResult> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-dojo-py-'));
  const names = new Set<string>(['main.py']);
  fs.writeFileSync(path.join(dir, 'main.py'), script, 'utf8');
  for (const f of inputs) {
    const name = path.basename(f);
    fs.copyFileSync(f, path.join(dir, name));
    names.add(name);
  }
  const keep = ['PATH', 'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'LANG', 'PYTHONPATH', 'VIRTUAL_ENV'];
  const env: NodeJS.ProcessEnv = { PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1', MPLBACKEND: 'Agg' };
  for (const k of keep) if (process.env[k]) env[k] = process.env[k];

  return new Promise((resolve) => {
    const child = spawn(cfg.python.command, ['-B', 'main.py'], { cwd: dir, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let timedOut = false;
    const add = (b: Buffer) => {
      if (output.length < MAX_OUTPUT) output += b.toString('utf8');
    };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, cfg.python.timeoutSeconds * 1000);
    const onAbort = () => child.kill();
    signal?.addEventListener('abort', onAbort, { once: true });
    const done = (code: number | null, err?: string) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      const files: string[] = [];
      try {
        fs.mkdirSync(outDir, { recursive: true });
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          if (!e.isFile() || names.has(e.name) || files.length >= 10) continue;
          const st = fs.statSync(path.join(dir, e.name));
          if (st.size > 10_000_000) continue;
          const safe = e.name.replace(/[^A-Za-z0-9._ -]/g, '_');
          fs.copyFileSync(path.join(dir, e.name), path.join(outDir, safe));
          files.push(safe);
        }
      } catch {
        // Reported through the output below if nothing was produced.
      }
      fs.rmSync(dir, { recursive: true, force: true });
      if (output.length >= MAX_OUTPUT) output = output.slice(0, MAX_OUTPUT) + '\n… (output cut)';
      resolve({ exitCode: code, output: err ? `${err}\n${output}` : output, timedOut, files });
    };
    child.on('error', (e) => done(null, `Could not start Python ("${cfg.python.command}"): ${e.message}`));
    child.on('close', (code) => done(code));
  });
}
