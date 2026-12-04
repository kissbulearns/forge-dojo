import { ChoosableTrack, Exercise, TRACKS, trackOf } from '../course/types';
import type { Profile } from './auth';
import { DEFAULT_TRACK_MODES, Settings, TrackMode } from './budget';

export const CHOOSABLE = Object.keys(TRACKS) as ChoosableTrack[];

export interface TrackInfo {
  id: ChoosableTrack;
  title: string;
  icon: string;
  blurb: string;
  learn: string[];
  /** As set by the administrator. */
  mode: TrackMode;
  /** False when the track needs something the server does not have (the training database). */
  available: boolean;
  /** "mandatory", "optional" or "off" after availability. */
  effective: TrackMode;
  exercises: number;
}

export function trackInfo(settings: Settings, available: Partial<Record<ChoosableTrack, boolean>>, exercises: Exercise[], text: (id: ChoosableTrack) => { title: string; blurb: string } = (id) => TRACKS[id]): TrackInfo[] {
  return CHOOSABLE.map((id) => {
    const mode = settings.tracks?.[id] ?? DEFAULT_TRACK_MODES[id];
    const ok = available[id] !== false;
    return { id, ...TRACKS[id], ...text(id), mode, available: ok, effective: ok ? mode : 'off', exercises: exercises.filter((e) => trackOf(e) === id).length };
  });
}

/** The tracks a learner follows: core, every mandatory track, and the optional ones they chose. */
export function learnerTracks(profile: Profile, tracks: TrackInfo[]): Set<string> {
  const chosen = new Set(profile.tracks ?? []);
  const out = new Set<string>(['core']);
  for (const t of tracks) if (t.effective === 'mandatory' || (t.effective === 'optional' && chosen.has(t.id))) out.add(t.id);
  return out;
}

/** Exercises the learner sees, in course order, without switched-off ones. */
export function visibleExercises(profile: Profile, settings: Settings, tracks: TrackInfo[], exercises: Exercise[]): Exercise[] {
  const mine = learnerTracks(profile, tracks);
  const off = new Set(settings.disabled);
  return exercises.filter((e) => mine.has(trackOf(e)) && !off.has(e.id));
}

/** True when the learner should be asked to choose tracks (first sign-in, and optional tracks exist). */
export const needsTrackChoice = (profile: Profile, tracks: TrackInfo[]): boolean => profile.tracks === undefined && tracks.some((t) => t.effective === 'optional');
