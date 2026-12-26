import type { Activity, Parts } from '../worker/garmin';

/* What Fitness measures: how each number is taken from a day, and how it is written. The page
 * (src/plugins/fitness/measures.ts) adds how it is drawn. The page and the server share this file. */

/** Metres as kilometres. */
export const km = (m: number): string => (m >= 99_950 ? String(Math.round(m / 1000)) : (m / 1000).toFixed(1));
/** Thousands with a comma. */
export const many = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ',');
export const one = (n: number): string => String(Math.round(n * 10) / 10);
export const hm = (min: number): string => {
  const m = Math.round(min);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
};
/** "GOOD" or "EASY_AEROBIC" as words. */
export const words = (key: string): string => {
  const s = key.toLowerCase().replaceAll('_', ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};
/** A run, also on a treadmill or a trail. */
export const isRun = (a: Activity): boolean => /running|_run$|^run$/.test(a.kind);

const total = (list: Activity[], of: (a: Activity) => number | undefined): number => list.reduce((s, a) => s + (of(a) ?? 0), 0);

/** Garmin counts a vigorous minute twice. */
export function minutesOf(day: Parts): number | undefined {
  const s = day.sum;
  return s && (s.moderate !== undefined || s.vigorous !== undefined) ? (s.moderate ?? 0) + 2 * (s.vigorous ?? 0) : undefined;
}

export interface Reading {
  id: string;
  name: string;
  /** The number of a day (undefined: none), from its numbers and its activities. */
  of: (day: Parts, activities: Activity[]) => number | undefined;
  /** The other end, of what goes from a lowest to a highest. */
  low?: (day: Parts) => number | undefined;
  /** Adds up over the day: the number of today is not whole yet, and no part of an average. */
  adds?: boolean;
  /** A number with its unit. */
  say: (v: number, low?: number) => string;
}

export const READINGS = [
  { id: 'sleep', name: 'Sleep', of: (d) => d.sleep?.total, say: hm },
  { id: 'score', name: 'Sleep score', of: (d) => d.sleep?.score, say: (v) => String(Math.round(v)) },
  { id: 'hrv', name: 'HRV', of: (d) => d.hrv?.avg, say: (v) => `${Math.round(v)} ms` },
  { id: 'rhr', name: 'Resting heart rate', of: (d) => d.sum?.rhr, say: (v) => `${Math.round(v)} bpm` },
  { id: 'battery', name: 'Body Battery', of: (d) => d.sum?.bbHigh, low: (d) => d.sum?.bbLow, say: (v, l) => (l === undefined ? one(v) : `${Math.round(l)} – ${Math.round(v)}`) },
  { id: 'stress', name: 'Stress', of: (d) => d.sum?.stress, say: (v) => String(Math.round(v)) },
  { id: 'breath', name: 'Breathing', of: (d) => d.sum?.breath, say: (v) => `${one(v)} a minute` },
  { id: 'oxygen', name: 'Blood oxygen', of: (d) => d.sum?.oxygen, say: (v) => `${one(v)} %` },
  { id: 'steps', name: 'Steps', adds: true, of: (d) => d.sum?.steps, say: many },
  { id: 'minutes', name: 'Intensity minutes', adds: true, of: minutesOf, say: (v) => `${Math.round(v)} min` },
  { id: 'time', name: 'Activity time', adds: true, of: (_, a) => total(a, (x) => x.len), say: hm },
  { id: 'load', name: 'Training load', adds: true, of: (_, a) => total(a, (x) => x.load), say: many },
  { id: 'run', name: 'Running', adds: true, of: (_, a) => total(a.filter(isRun), (x) => x.far) / 1000, say: (v) => `${one(v)} km` },
  { id: 'active', name: 'Active calories', adds: true, of: (d) => d.sum?.active, say: (v) => `${many(v)} kcal` },
  { id: 'floors', name: 'Floors', adds: true, of: (d) => d.sum?.floors, say: (v) => String(Math.round(v)) },
  { id: 'vo2', name: 'VO2 max', of: (d) => d.vo2?.run ?? d.vo2?.bike, say: one },
  { id: 'age', name: 'Fitness age', of: (d) => d.age?.age, say: one },
  { id: 'weight', name: 'Weight', of: (d) => d.weight?.kg, say: (v) => `${one(v)} kg` },
  { id: 'water', name: 'Water', adds: true, of: (d) => d.sum?.water, say: (v) => `${many(v)} ml` },
  { id: 'food', name: 'Food', adds: true, of: (d) => d.food?.kcal, say: (v) => `${many(v)} kcal` },
] satisfies Reading[] as Reading[];
