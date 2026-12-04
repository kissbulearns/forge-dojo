import * as fs from 'node:fs';
import * as os from 'node:os';
import { parseEnv, userEnvPath } from '../core/env';
import type { DojoConfig } from './config';

let cache: { file: string; mtime: number; vars: Record<string, string> } | undefined;

/** The secrets file as key/value pairs. Nothing here is ever placed in a prompt, a response or a log. */
export function secretVars(cfg: DojoConfig): Record<string, string> {
  const file = cfg.envFile ? cfg.envFile.replace(/^~(?=$|[\\/])/, os.homedir()) : userEnvPath();
  try {
    const mtime = fs.statSync(file).mtimeMs;
    if (cache?.file !== file || cache.mtime !== mtime) cache = { file, mtime, vars: parseEnv(fs.readFileSync(file, 'utf8')) };
    return cache.vars;
  } catch {
    return {};
  }
}

/** "training" -> "TRAINING", for SF_<ALIAS>_ keys. */
export const aliasKey = (alias: string): string => alias.toUpperCase().replace(/[^A-Z0-9]/g, '_');

export const forgetSecrets = (): void => {
  cache = undefined;
};
