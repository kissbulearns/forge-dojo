import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { DbLimits } from './postgres';

export interface DojoConfig {
  dataDir: string;
  host: string;
  port: number;
  tls?: { pfx?: string; passphraseEnv?: string; cert?: string; key?: string };
  /** Secrets file: the Azure OpenAI connection and, optionally, SF_TRAINING_* credentials. */
  envFile?: string;
  demo: boolean;
  auth: {
    mode: 'windows' | 'local';
    /** The only domain accepted in DOMAIN\user. */
    domain?: string;
    /** Accounts that get the admin role, as DOMAIN\user (or a local name). */
    admins: string[];
    /** When set, only these accounts may sign in. */
    allow?: string[];
  };
  sessionMinutes: number;
  budget: {
    monthlyUsd: number;
    dailyUsd: number;
    dailyTokensPerLearner: number;
    checksPerExercisePerDay: number;
    runsPerExercisePerDay: number;
    agentRunsPerExercisePerDay: number;
    requestsPerMinute: number;
    maxPromptChars: number;
    agentSteps: number;
    emailsPerDay: number;
  };
  /** Your per-million-token rates. "light" is the cheaper deployment used by the coach and judge. */
  pricing: { inputPerMillion: number; cachedInputPerMillion: number; outputPerMillion: number; lightInputPerMillion?: number; lightOutputPerMillion?: number };
  model: { reasoningEffort?: string };
  salesforce: {
    /** "practice" is the built-in data set; "org" is the real training org. */
    source: 'practice' | 'org';
    orgs: string[];
    maxRows: number;
    apiVersion?: string;
    loginUrls?: Record<string, string>;
    extraHosts?: string[];
  };
  smtp?: { host: string; port: number; from: string; allowedDomain: string };
  /**
   * enabled: run generated scripts on the server (code execution — off by default).
   * browser: otherwise run them in the learner's browser with Pyodide (on by default; nothing runs on the server).
   */
  python: { enabled: boolean; browser: boolean; command: string; timeoutSeconds: number };
  /** The PostgreSQL track. The connection is PG_TRAINING_* in the secrets file. */
  postgres: { limits: Partial<DbLimits> };
}

const DEFAULTS: DojoConfig = {
  dataDir: path.join(os.homedir(), '.forge-dojo', 'data'),
  host: '127.0.0.1',
  port: 8790,
  demo: false,
  auth: { mode: 'local', admins: [] },
  sessionMinutes: 480,
  budget: {
    monthlyUsd: 150,
    dailyUsd: 15,
    dailyTokensPerLearner: 200_000,
    checksPerExercisePerDay: 10,
    runsPerExercisePerDay: 6,
    agentRunsPerExercisePerDay: 3,
    requestsPerMinute: 6,
    maxPromptChars: 4000,
    agentSteps: 8,
    emailsPerDay: 10,
  },
  pricing: { inputPerMillion: 0, cachedInputPerMillion: 0, outputPerMillion: 0 },
  model: {},
  salesforce: { source: 'practice', orgs: ['training'], maxRows: 200 },
  python: { enabled: false, browser: true, command: process.platform === 'win32' ? 'python' : 'python3', timeoutSeconds: 30 },
  postgres: { limits: {} },
};

export function loadConfig(file: string | undefined, demo: boolean): DojoConfig {
  let raw: Partial<DojoConfig> = {};
  const candidate = file ?? (fs.existsSync('dojo.config.json') ? 'dojo.config.json' : undefined);
  if (candidate) {
    try {
      raw = JSON.parse(fs.readFileSync(candidate, 'utf8'));
    } catch (e) {
      throw new Error(`Could not read ${candidate}: ${(e as Error).message}`);
    }
  }
  const cfg: DojoConfig = {
    ...DEFAULTS,
    ...raw,
    auth: { ...DEFAULTS.auth, ...raw.auth },
    budget: { ...DEFAULTS.budget, ...raw.budget },
    pricing: { ...DEFAULTS.pricing, ...raw.pricing },
    model: { ...DEFAULTS.model, ...raw.model },
    salesforce: { ...DEFAULTS.salesforce, ...raw.salesforce },
    python: { ...DEFAULTS.python, ...raw.python },
    postgres: { limits: { ...raw.postgres?.limits } },
    demo,
  };
  if (demo) {
    cfg.auth = { ...cfg.auth, mode: 'local' };
    cfg.salesforce = { ...cfg.salesforce, source: 'practice' };
    // Example rates so the spend view and the USD caps can be shown in a demo. Not real prices.
    if (!(cfg.pricing.inputPerMillion > 0)) cfg.pricing = { inputPerMillion: 2, cachedInputPerMillion: 0.5, outputPerMillion: 8, lightInputPerMillion: 0.4, lightOutputPerMillion: 1.6 };
    if (!raw.dataDir) cfg.dataDir = path.join(os.homedir(), '.forge-dojo', 'demo-data');
  }
  if (cfg.auth.mode === 'windows' && !cfg.auth.domain) throw new Error('auth.mode is "windows" but auth.domain is not set.');
  if (!Number.isInteger(cfg.port) || cfg.port < 1 || cfg.port > 65535) throw new Error('port must be a number between 1 and 65535.');
  return cfg;
}
