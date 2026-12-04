/**
 * The one yardstick every prompt is scored on, in every exercise: five parts, 20 points each.
 * The exercise's own criteria only tell the coach what "good" means for each part.
 */
export const RUBRIC = [
  { key: 'goal', label: 'Goal', icon: '🎯', ask: 'The task is clear: what the AI should produce, and why.' },
  { key: 'context', label: 'Reader and context', icon: '👥', ask: 'Who the result is for and what they already know, plus the background or material the AI needs (or a clear pointer to it).' },
  { key: 'output', label: 'Output shape', icon: '📐', ask: 'Format and length: bullets, table, page, file, number of words or items.' },
  { key: 'constraints', label: 'Limits and examples', icon: '📏', ask: 'Must / must not, scope, tone, and an example or analogy where it helps.' },
  { key: 'check', label: 'Check', icon: '✅', ask: 'How the AI should check its work or flag doubts, or when the job is done.' },
] as const;

export type RubricKey = (typeof RUBRIC)[number]['key'];

export interface RubricPart {
  key: RubricKey;
  label: string;
  /** 0–20. */
  score: number;
  note: string;
}

/** Points per part. */
export const PART_MAX = 20;
