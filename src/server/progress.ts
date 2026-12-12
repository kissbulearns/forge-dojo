import type { RubricPart } from '../course/rubric';
import type { Exercise } from '../course/types';
import { appendLine, readLines, Store } from './store';

export interface CoachResult {
  /** Sum of the five rubric parts. */
  score: number;
  /** The same five parts for every exercise (see course/rubric.ts). Missing in results saved before the rubric. */
  parts?: RubricPart[];
  verdict: string;
  strengths: string[];
  gaps: string[];
  suggestions: string[];
  ready: boolean;
  /** The prompt only copies or paraphrases the mission and adds nothing of the learner's own. */
  restated?: boolean;
}

export interface JudgeResult {
  pass: boolean;
  score: number;
  feedback: string;
  criteria: Array<{ label: string; met: boolean }>;
  /** As in CoachResult; a restated prompt does not pass. */
  restated?: boolean;
}

export interface CheckResult {
  label: string;
  ok: boolean;
}

export interface LastRun {
  at: string;
  run: string;
  prompt: string;
  rules?: string;
  /** Text answer, or the agent's final summary. */
  answer?: string;
  /** Generated HTML or Python. */
  code?: string;
  /** Python output. */
  output?: string;
  /** Files produced (Python outputs or the agent workspace). */
  files?: string[];
  /** Bridge calls seen since this run: query, export, email. */
  bridge: string[];
  judge?: JudgeResult;
  checks: CheckResult[];
  steps?: Array<{ tool: string; summary: string; ok: boolean }>;
  /** The page can be previewed at /play/<exercise>. */
  playable?: boolean;
  /** PostgreSQL: the learner's schema after the run, one object per line (for checks). */
  db?: string;
  /** PostgreSQL: the statements and their results. */
  sql?: { statements: unknown[]; error?: { line: number; sql: string; message: string }; renamed: Array<{ from: string; to: string }>; replaced: string[]; committed: boolean; limitErrors: string[] };
  /** The script is waiting to be run in the learner's browser. */
  browserPython?: boolean;
}

export interface ExState {
  status: 'open' | 'passed';
  stars: number;
  runs: number;
  checks: number;
  bestScore?: number;
  passedAt?: string;
  lastPrompt?: string;
  lastRules?: string;
  lastCoach?: CoachResult & { prompt: string };
  last?: LastRun;
}

export interface Attempt {
  ts: string;
  ex: string;
  type: 'coach' | 'run' | 'pass';
  prompt?: string;
  score?: number;
  ok?: boolean;
  note?: string;
}

/** Passes needed in a level to open the next one. */
export const needed = (visible: Exercise[], level: number): number => Math.ceil(visible.filter((e) => e.level === level).length * 0.7);

export const starsFor = (runs: number): number => (runs <= 2 ? 3 : runs <= 4 ? 2 : 1);

export class Progress {
  constructor(private readonly store: Store) {}

  private file(user: string): string {
    return `progress/${user}.json`;
  }

  all(user: string): Record<string, ExState> {
    return this.store.readJson<Record<string, ExState>>(this.file(user), {});
  }

  get(user: string, ex: string): ExState {
    return this.all(user)[ex] ?? { status: 'open', stars: 0, runs: 0, checks: 0 };
  }

  update(user: string, ex: string, fn: (s: ExState) => void): ExState {
    const all = this.all(user);
    const s = all[ex] ?? { status: 'open', stars: 0, runs: 0, checks: 0 };
    fn(s);
    all[ex] = s;
    this.store.writeJson(this.file(user), all);
    return s;
  }

  reset(user: string): void {
    this.store.writeJson(this.file(user), {});
  }

  log(user: string, a: Omit<Attempt, 'ts'>): void {
    appendLine(this.store.p('attempts', `${user}.jsonl`), { ts: new Date().toISOString(), ...a, prompt: a.prompt?.slice(0, 4000) });
  }

  attempts(user: string): Attempt[] {
    return readLines<Attempt>(this.store.p('attempts', `${user}.jsonl`));
  }

  /** Passes and stars over the given exercises (all exercises when not given). */
  summary(user: string, list: Exercise[]): { passed: number; stars: number; byLevel: Record<number, number> } {
    const all = this.all(user);
    const byLevel: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let passed = 0;
    let stars = 0;
    for (const e of list) {
      const s = all[e.id];
      if (s?.status === 'passed') {
        passed++;
        stars += s.stars;
        byLevel[e.level]++;
      }
    }
    return { passed, stars, byLevel };
  }

  /**
   * A level opens when 70% of the learner's exercises in the previous level are passed. Only the
   * exercises the learner can see count, so choosing more tracks never slows anyone down.
   */
  unlockedLevels(user: string, openAll: boolean, visible: Exercise[]): number[] {
    if (openAll) return [1, 2, 3, 4, 5];
    const { byLevel } = this.summary(user, visible);
    const open = [1];
    for (let l = 2; l <= 5; l++) {
      if (byLevel[l - 1] >= needed(visible, l - 1) && open.includes(l - 1)) open.push(l);
    }
    return open;
  }
}
