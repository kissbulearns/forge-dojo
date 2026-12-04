/**
 * The course as this server runs it: the built-in exercises plus the administrator's course pack.
 *
 * The pack lives in the data folder (`course/pack.json`), never in the code repository, so a team can
 * write missions about its own CRM, objects and processes without publishing them. It holds:
 *  - edits:  changed fields of built-in exercises (only the differences, so code updates still arrive)
 *  - added:  the team's own exercises
 *  - domain: one paragraph that tells the coach and the model what kind of work and system this is
 *  - tracks: renamed tracks (e.g. "Our CRM" instead of "Salesforce Sales Cloud")
 */
import { EXERCISES as BUILTIN } from '../course/exercises';
import { Check, ChoosableTrack, Exercise, Kind, TrackId, TRACKS } from '../course/types';
import { now, Store } from './store';

export type ExerciseEdit = Partial<Omit<Exercise, 'id'>>;

export interface CoursePack {
  version: 1;
  domain?: string;
  tracks?: Partial<Record<ChoosableTrack, { title?: string; blurb?: string }>>;
  edits: Record<string, ExerciseEdit>;
  added: Exercise[];
  updatedAt?: string;
  updatedBy?: string;
}

export interface ExerciseOrigin {
  builtin: boolean;
  edited: boolean;
}

const FILE = 'course/pack.json';
const KINDS: Kind[] = ['text', 'page', 'crm', 'python', 'agent', 'sql'];
const TRACK_IDS: TrackId[] = ['core', 'salesforce', 'excel', 'postgres'];
const CHECK_ON: Check['on'][] = ['answer', 'prompt', 'code', 'files', 'bridge', 'output', 'db'];
const FIELDS = ['level', 'title', 'kind', 'skill', 'minutes', 'mission', 'why', 'criteria', 'checklist', 'hints', 'material', 'files', 'uploads', 'seed', 'checks', 'rules', 'track'] as const;
const BUILTIN_BY_ID = new Map(BUILTIN.map((e) => [e.id, e]));

export class CourseError extends Error {}

const fail = (msg: string): never => {
  throw new CourseError(msg);
};

function text(v: unknown, field: string, max: number, required = true, keepIndent = false): string | undefined {
  if (v === undefined || v === null || v === '') return required ? fail(`${field} is required.`) : undefined;
  if (typeof v !== 'string') return fail(`${field} must be text.`);
  const t = v.replace(/\r\n/g, '\n');
  // Material is often code: keep its indentation, drop only blank lines around it.
  const s = keepIndent ? (t.trim() ? t.replace(/^(\s*\n)+/, '').trimEnd() : '') : t.trim();
  if (required && !s) fail(`${field} is required.`);
  if (s.length > max) fail(`${field} is longer than ${max} characters.`);
  return s || undefined;
}

function lines(v: unknown, field: string, maxItems: number, maxLen: number, min = 0): string[] | undefined {
  const arr = typeof v === 'string' ? v.split('\n') : v === undefined || v === null ? [] : v;
  if (!Array.isArray(arr)) return fail(`${field} must be a list.`);
  const out = arr.map((x) => (typeof x === 'string' ? x.trim() : fail(`${field} must be a list of text.`))).filter(Boolean) as string[];
  if (out.length < min) fail(`${field} needs at least ${min} item${min === 1 ? '' : 's'}.`);
  if (out.length > maxItems) fail(`${field} has more than ${maxItems} items.`);
  for (const s of out) if (s.length > maxLen) fail(`An item in ${field} is longer than ${maxLen} characters.`);
  return out.length ? out : undefined;
}

/** Validates an exercise coming from the admin editor or an imported pack. Throws CourseError. */
export function cleanExercise(input: any): Exercise {
  if (!input || typeof input !== 'object') fail('Not an exercise.');
  const id = String(input.id ?? '');
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,23}$/.test(id)) fail('The id must be 1–24 letters, digits or dashes, e.g. 4-20 or crm-01.');
  const level = Number(input.level);
  if (![1, 2, 3, 4, 5].includes(level)) fail('Level must be 1 to 5.');
  const kind = input.kind as Kind;
  if (!KINDS.includes(kind)) fail(`Kind must be one of ${KINDS.join(', ')}.`);
  const track = (input.track || 'core') as TrackId;
  if (!TRACK_IDS.includes(track)) fail(`Track must be one of ${TRACK_IDS.join(', ')}.`);
  if (kind === 'sql' && track !== 'postgres') fail('SQL exercises belong to the postgres track.');
  const minutes = Number(input.minutes ?? 10);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) fail('Minutes must be a whole number from 1 to 180.');

  const files = lines(input.files, 'Files', 8, 80);
  for (const f of files ?? []) if (!/^[\w.-]+$/.test(f)) fail(`File name "${f}" may only use letters, digits, dot, dash and underscore.`);

  let seed: Record<string, string> | undefined;
  if (input.seed !== undefined && input.seed !== null) {
    if (typeof input.seed !== 'object' || Array.isArray(input.seed)) fail('Seed must map file names to their content.');
    const entries = Object.entries(input.seed as Record<string, unknown>);
    if (entries.length > 10) fail('At most 10 seed files.');
    seed = {};
    for (const [name, content] of entries) {
      if (!/^[\w.-]{1,80}$/.test(name) || name.startsWith('.')) fail(`Seed file name "${name}" is not allowed.`);
      if (typeof content !== 'string' || content.length > 50_000) fail(`Seed file ${name} must be text up to 50,000 characters.`);
      seed[name] = content as string;
    }
    if (!entries.length) seed = undefined;
  }

  let checks: Check[] | undefined;
  if (input.checks !== undefined && input.checks !== null) {
    if (!Array.isArray(input.checks)) fail('Checks must be a list.');
    if (input.checks.length > 12) fail('At most 12 checks.');
    checks = input.checks.map((c: any, i: number): Check => {
      const label = text(c?.label, `Check ${i + 1} label`, 120)!;
      if (!CHECK_ON.includes(c?.on)) fail(`Check "${label}": "on" must be one of ${CHECK_ON.join(', ')}.`);
      const out: Check = { label, on: c.on };
      if (c.json === true) out.json = true;
      else {
        // Patterns are kept exactly as written: a trailing space can matter.
        const re = typeof c.re === 'string' && c.re.trim() ? c.re : fail(`Check "${label}" needs a pattern.`);
        if (re.length > 500) fail(`Check "${label}": the pattern is longer than 500 characters.`);
        try {
          new RegExp(re, 'im');
        } catch (e) {
          fail(`Check "${label}": the pattern is not a valid regular expression (${(e as Error).message}).`);
        }
        out.re = re;
      }
      if (c.not === true) out.not = true;
      return out;
    });
    if (!checks!.length) checks = undefined;
  }

  const ex: Exercise = {
    id,
    level: level as Exercise['level'],
    title: text(input.title, 'Title', 80)!,
    kind,
    skill: text(input.skill, 'Skill', 80)!,
    minutes,
    mission: text(input.mission, 'Mission', 4000)!,
    why: text(input.why, 'Why it matters', 600, false) ?? '',
    criteria: lines(input.criteria, 'What good looks like', 10, 300, 1)!,
    hints: lines(input.hints, 'Hints', 6, 400) ?? [],
  };
  const checklist = lines(input.checklist, 'Checklist', 10, 300);
  const material = text(input.material, 'Material', 20_000, false, true);
  if (checklist) ex.checklist = checklist;
  if (material) ex.material = material;
  if (files) ex.files = files;
  if (input.uploads === true) ex.uploads = true;
  if (seed) ex.seed = seed;
  if (checks) ex.checks = checks;
  if (input.rules === true) ex.rules = true;
  if (track !== 'core') ex.track = track;
  return ex;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The fields of `ex` that differ from the built-in exercise. */
function diff(base: Exercise, ex: Exercise): ExerciseEdit {
  const out: Record<string, unknown> = {};
  for (const f of FIELDS) if (!same(base[f], ex[f])) out[f] = ex[f] ?? null;
  return out as ExerciseEdit;
}

function apply(base: Exercise, edit: ExerciseEdit): Exercise {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(edit)) {
    if (!(FIELDS as readonly string[]).includes(k)) continue;
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out as unknown as Exercise;
}

const order = (a: Exercise, b: Exercise): number => a.level - b.level || a.id.localeCompare(b.id, 'en', { numeric: true });

export const DEFAULT_DOMAIN = 'CRM application support (Salesforce Sales Cloud)';

export class Course {
  private cache?: { list: Exercise[]; by: Map<string, Exercise>; pack: CoursePack };

  constructor(private readonly store: Store) {}

  pack(): CoursePack {
    return this.load().pack;
  }

  list(): Exercise[] {
    return this.load().list;
  }

  get(id: string): Exercise | undefined {
    return this.load().by.get(id);
  }

  origin(id: string): ExerciseOrigin {
    return { builtin: BUILTIN_BY_ID.has(id), edited: BUILTIN_BY_ID.has(id) && !!this.pack().edits[id] };
  }

  builtin(id: string): Exercise | undefined {
    return BUILTIN_BY_ID.get(id);
  }

  /** The domain paragraph for the coach and the model; undefined = the built-in wording per track. */
  domain(): string | undefined {
    return this.pack().domain?.trim() || undefined;
  }

  trackText(id: ChoosableTrack): { title: string; blurb: string } {
    const t = this.pack().tracks?.[id];
    return { title: t?.title?.trim() || TRACKS[id].title, blurb: t?.blurb?.trim() || TRACKS[id].blurb };
  }

  /** Saves an exercise from the editor. `create` refuses an id that already exists. */
  save(input: unknown, by: string, create = false): Exercise {
    const ex = cleanExercise(input);
    const pack = structuredClone(this.pack());
    const base = BUILTIN_BY_ID.get(ex.id);
    if (create && this.get(ex.id)) fail(`An exercise with id ${ex.id} already exists. Pick another id.`);
    if (base) {
      const d = diff(base, ex);
      if (Object.keys(d).length) pack.edits[ex.id] = d;
      else delete pack.edits[ex.id];
    } else {
      const i = pack.added.findIndex((e) => e.id === ex.id);
      if (i >= 0) pack.added[i] = ex;
      else if (pack.added.length >= 200) fail('At most 200 added exercises.');
      else pack.added.push(ex);
    }
    this.write(pack, by);
    return this.get(ex.id)!;
  }

  /** Built-in: back to the original. Added: removed (learners' progress on it is kept but no longer shown). */
  remove(id: string, by: string): 'reverted' | 'deleted' {
    const pack = structuredClone(this.pack());
    if (BUILTIN_BY_ID.has(id)) {
      delete pack.edits[id];
      this.write(pack, by);
      return 'reverted';
    }
    const before = pack.added.length;
    pack.added = pack.added.filter((e) => e.id !== id);
    if (pack.added.length === before) fail('No such exercise.');
    this.write(pack, by);
    return 'deleted';
  }

  setMeta(meta: { domain?: unknown; tracks?: unknown }, by: string): void {
    const pack = structuredClone(this.pack());
    if (meta.domain !== undefined) pack.domain = text(meta.domain, 'Domain description', 2000, false);
    if (meta.tracks !== undefined) {
      if (!meta.tracks || typeof meta.tracks !== 'object') fail('Tracks must be an object.');
      const out: CoursePack['tracks'] = {};
      for (const id of Object.keys(TRACKS) as ChoosableTrack[]) {
        const t = (meta.tracks as any)[id];
        if (!t) continue;
        const title = text(t.title, `${id} title`, 60, false);
        const blurb = text(t.blurb, `${id} description`, 300, false);
        if (title || blurb) out[id] = { title, blurb };
      }
      pack.tracks = Object.keys(out).length ? out : undefined;
    }
    this.write(pack, by);
  }

  /** Replaces the whole pack with an imported one, after checking every exercise. */
  import(input: unknown, by: string): { edited: number; added: number } {
    const p = input as Partial<CoursePack>;
    if (!p || typeof p !== 'object' || p.version !== 1) fail('This is not a Forge Dojo course pack (version 1).');
    const pack: CoursePack = { version: 1, edits: {}, added: [] };
    if (p.domain !== undefined) pack.domain = text(p.domain, 'Domain description', 2000, false);
    for (const [id, edit] of Object.entries(p.edits ?? {})) {
      const base = BUILTIN_BY_ID.get(id);
      if (!base) fail(`The pack edits ${id}, which is not a built-in exercise of this version.`);
      const d = diff(base!, cleanExercise({ ...apply(base!, edit as ExerciseEdit), id }));
      if (Object.keys(d).length) pack.edits[id] = d;
    }
    const seen = new Set<string>();
    for (const raw of p.added ?? []) {
      const ex = cleanExercise(raw);
      if (BUILTIN_BY_ID.has(ex.id) || seen.has(ex.id)) fail(`Exercise id ${ex.id} appears twice.`);
      seen.add(ex.id);
      pack.added.push(ex);
    }
    if (pack.added.length > 200) fail('At most 200 added exercises.');
    this.write(pack, by);
    if (p.tracks) this.setMeta({ tracks: p.tracks }, by);
    return { edited: Object.keys(pack.edits).length, added: pack.added.length };
  }

  private write(pack: CoursePack, by: string): void {
    pack.updatedAt = now();
    pack.updatedBy = by;
    this.store.dir('course');
    this.store.writeJson(FILE, pack);
    this.cache = undefined;
  }

  private load(): NonNullable<Course['cache']> {
    if (this.cache) return this.cache;
    const raw = this.store.readJson<Partial<CoursePack>>(FILE, {});
    const pack: CoursePack = { version: 1, ...raw, edits: raw.edits ?? {}, added: raw.added ?? [] };
    const list: Exercise[] = [];
    for (const base of BUILTIN) {
      const edit = pack.edits[base.id];
      let ex = base;
      if (edit) {
        try {
          ex = cleanExercise({ ...apply(base, edit), id: base.id });
        } catch {
          ex = base; // a broken edit falls back to the original rather than taking the course down
        }
      }
      list.push(ex);
    }
    for (const raw of pack.added) {
      try {
        const ex = cleanExercise(raw);
        if (!BUILTIN_BY_ID.has(ex.id) && !list.some((e) => e.id === ex.id)) list.push(ex);
      } catch {
        // skip a broken added exercise
      }
    }
    list.sort(order);
    this.cache = { list, by: new Map(list.map((e) => [e.id, e])), pack };
    return this.cache;
  }
}
