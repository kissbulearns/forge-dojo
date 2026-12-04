import type { Profile } from './auth';
import type { ChoosableTrack } from '../course/types';
import type { DojoConfig } from './config';
import type { DbLimits } from './postgres';
import { appendLine, readLines, Store } from './store';

export type Purpose = 'coach' | 'run' | 'judge' | 'agent';

export interface UsageRec {
  ts: string;
  day: string;
  user: string;
  ex: string;
  purpose: Purpose;
  /** Groups the calls of one run (an agent run makes several). */
  run: string;
  input: number;
  cached: number;
  output: number;
  cost: number;
  light: boolean;
}

/** Settings an administrator changes at run time. */
export interface Settings {
  paused: boolean;
  openAll: boolean;
  leaderboard: boolean;
  announcement: string;
  disabled: string[];
  budget: Partial<DojoConfig['budget']>;
  /** Track modes set on the Admin page; missing tracks use DEFAULT_TRACK_MODES. */
  tracks: Partial<Record<ChoosableTrack, TrackMode>>;
  /** Overrides of the training-database limits. */
  dbLimits: Partial<DbLimits>;
}

export type TrackMode = 'mandatory' | 'optional' | 'off';
export const DEFAULT_TRACK_MODES: Record<ChoosableTrack, TrackMode> = { salesforce: 'mandatory', excel: 'optional', postgres: 'optional' };

export const DEFAULT_SETTINGS: Settings = { paused: false, openAll: false, leaderboard: true, announcement: '', disabled: [], budget: {}, tracks: {}, dbLimits: {} };

export class BudgetError extends Error {}

/** Local calendar day on the server, YYYY-MM-DD. */
export const today = (d = new Date()): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * The one gate every model call passes. It refuses before a token is spent: when AI is paused, a
 * cap is reached, a learner is going too fast, or already has a call running.
 */
export class Budget {
  private readonly file: string;
  private recs: UsageRec[];
  private readonly inFlight = new Set<string>();
  private readonly recent = new Map<string, number[]>();

  constructor(
    private readonly store: Store,
    private readonly cfg: DojoConfig,
  ) {
    this.file = store.p('usage.jsonl');
    this.recs = readLines<UsageRec>(this.file);
  }

  settings(): Settings {
    return { ...DEFAULT_SETTINGS, ...this.store.readJson<Partial<Settings>>('settings.json', {}) };
  }

  saveSettings(s: Settings): void {
    this.store.writeJson('settings.json', s);
  }

  caps(): DojoConfig['budget'] {
    return { ...this.cfg.budget, ...this.settings().budget };
  }

  cost(input: number, cached: number, output: number, light: boolean): number {
    const p = this.cfg.pricing;
    const inRate = light && p.lightInputPerMillion !== undefined ? p.lightInputPerMillion : p.inputPerMillion;
    const outRate = light && p.lightOutputPerMillion !== undefined ? p.lightOutputPerMillion : p.outputPerMillion;
    const cachedRate = light && p.lightInputPerMillion !== undefined ? p.lightInputPerMillion / 10 : p.cachedInputPerMillion;
    return ((input - cached) * inRate + cached * cachedRate + output * outRate) / 1_000_000;
  }

  private spend(filter: (r: UsageRec) => boolean): { cost: number; tokens: number; calls: number } {
    let cost = 0;
    let tokens = 0;
    let calls = 0;
    for (const r of this.recs) {
      if (!filter(r)) continue;
      cost += r.cost;
      tokens += r.input + r.output;
      calls++;
    }
    return { cost, tokens, calls };
  }

  tokenLimit(p: Profile): number {
    return p.dailyTokens ?? this.caps().dailyTokensPerLearner;
  }

  /** How many coach checks or runs the learner has used on this exercise today. */
  used(userId: string, ex: string, purpose: 'coach' | 'run' | 'agent'): number {
    const d = today();
    return new Set(this.recs.filter((r) => r.day === d && r.user === userId && r.ex === ex && r.purpose === purpose).map((r) => r.run)).size;
  }

  limitFor(purpose: 'coach' | 'run' | 'agent'): number {
    const c = this.caps();
    return purpose === 'coach' ? c.checksPerExercisePerDay : purpose === 'agent' ? c.agentRunsPerExercisePerDay : c.runsPerExercisePerDay;
  }

  /** Spending checks that apply to every single call, including each agent step and the judge. */
  checkSpend(p: Profile): void {
    const s = this.settings();
    if (s.paused) throw new BudgetError('AI is paused by the course administrator. Try again later.');
    const caps = this.caps();
    const d = today();
    const month = d.slice(0, 7);
    if (this.cfg.pricing.inputPerMillion > 0 || this.cfg.pricing.outputPerMillion > 0) {
      if (this.spend((r) => r.day.startsWith(month)).cost >= caps.monthlyUsd) throw new BudgetError("This month's AI budget for the course is used up. The administrator has been shown this.");
      if (this.spend((r) => r.day === d).cost >= caps.dailyUsd) throw new BudgetError("Today's AI budget for the course is used up. It resets tomorrow.");
    }
    if (this.spend((r) => r.day === d && r.user === p.id).tokens >= this.tokenLimit(p)) throw new BudgetError("You have used today's AI fuel. It refills tomorrow — a good moment to review what worked.");
  }

  /** Admits one coach check, run or agent run. Call release() when it ends, whatever happens. */
  admit(p: Profile, ex: string, purpose: 'coach' | 'run' | 'agent'): { run: string; release: () => void } {
    this.checkSpend(p);
    if (this.inFlight.has(p.id)) throw new BudgetError('You already have an AI request running. Wait for it to finish.');
    const t = Date.now();
    const recent = (this.recent.get(p.id) ?? []).filter((x) => t - x < 60_000);
    if (recent.length >= this.caps().requestsPerMinute) throw new BudgetError('Slow down a little — too many AI requests in the last minute.');
    if (this.used(p.id, ex, purpose) >= this.limitFor(purpose)) {
      throw new BudgetError(purpose === 'coach' ? "You have used today's coach checks on this exercise. Run your best prompt, or come back tomorrow." : "You have used today's runs on this exercise. Read the feedback, refine, and try again tomorrow.");
    }
    recent.push(t);
    this.recent.set(p.id, recent);
    this.inFlight.add(p.id);
    const run = `${t.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    let released = false;
    return {
      run,
      release: () => {
        if (!released) this.inFlight.delete(p.id);
        released = true;
      },
    };
  }

  record(r: Omit<UsageRec, 'ts' | 'day' | 'cost'>): UsageRec {
    const rec: UsageRec = { ...r, ts: new Date().toISOString(), day: today(), cost: this.cost(r.input, r.cached, r.output, r.light) };
    this.recs.push(rec);
    appendLine(this.file, rec);
    return rec;
  }

  learnerStatus(p: Profile, ex?: string) {
    const d = today();
    const mine = this.spend((r) => r.day === d && r.user === p.id);
    return {
      tokensToday: mine.tokens,
      tokenLimit: this.tokenLimit(p),
      ...(ex
        ? {
            coachLeft: Math.max(0, this.limitFor('coach') - this.used(p.id, ex, 'coach')),
            runsLeft: Math.max(0, this.limitFor('run') - this.used(p.id, ex, 'run')),
            agentRunsLeft: Math.max(0, this.limitFor('agent') - this.used(p.id, ex, 'agent')),
          }
        : {}),
    };
  }

  overview() {
    const d = today();
    const month = d.slice(0, 7);
    const t = this.spend((r) => r.day === d);
    const m = this.spend((r) => r.day.startsWith(month));
    const byUser = new Map<string, { cost: number; tokens: number; calls: number }>();
    const byEx = new Map<string, { cost: number; tokens: number; calls: number }>();
    const byDay = new Map<string, number>();
    for (const r of this.recs) {
      if (!r.day.startsWith(month)) continue;
      for (const [map, key] of [
        [byUser, r.user],
        [byEx, r.ex],
      ] as const) {
        const x = map.get(key) ?? { cost: 0, tokens: 0, calls: 0 };
        x.cost += r.cost;
        x.tokens += r.input + r.output;
        x.calls++;
        map.set(key, x);
      }
      byDay.set(r.day, (byDay.get(r.day) ?? 0) + r.cost);
    }
    const top = (map: Map<string, { cost: number; tokens: number; calls: number }>) =>
      [...map.entries()]
        .map(([k, v]) => ({ id: k, ...v }))
        .sort((a, b) => b.tokens - a.tokens)
        .slice(0, 10);
    const caps = this.caps();
    return {
      today: t,
      month: m,
      caps,
      priced: this.cfg.pricing.inputPerMillion > 0 || this.cfg.pricing.outputPerMillion > 0,
      activeToday: new Set(this.recs.filter((r) => r.day === d).map((r) => r.user)).size,
      byUser: top(byUser),
      byExercise: top(byEx),
      byDay: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)),
    };
  }

  userTotals(userId: string): { tokens: number; cost: number; calls: number } {
    return this.spend((r) => r.user === userId);
  }
}
