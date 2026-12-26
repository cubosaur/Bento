import { addDays, DAY_SHORT, fromIso, monthName, weekdayOf } from '../../lib/dates';
import { hm, isRun, km, many, minutesOf, one, READINGS, words } from '../../../shared/fitness';
import type { Group } from './prefs';
import { activitiesOf, dayOf, type Activity } from './store';

/* The measures of Fitness: for each one its icon and colour, and how it is drawn over weeks
 * (Trends.tsx). Its name, how its number is taken from a day and how it is written are in
 * shared/fitness.ts. One that has no data (the watch does not measure it, or nothing is logged)
 * shows nowhere. */

export { hm, isRun, km, many, one, words };
export const shortDay = (day: string): string => `${DAY_SHORT[weekdayOf(day)]} ${fromIso(day).getDate()} ${monthName(day).slice(0, 3)}`;
export const dayMonth = (day: string): string => `${fromIso(day).getDate()} ${monthName(day).slice(0, 3)}`;
export const iconOf = (a: Activity): string =>
  isRun(a) || /walking|hiking/.test(a.kind) ? 'shoe' : /cycling|bik/.test(a.kind) ? 'bike' : /strength/.test(a.kind) ? 'dumbbell' : /swim/.test(a.kind) ? 'water' : /stair/.test(a.kind) ? 'stairs' : 'bolt';

export interface Measure {
  id: string;
  name: string;
  icon: string;
  /** A variable of app.css: a colour for each kind of thing. */
  color: string;
  group: Group;
  /** Columns from zero, a line, or a bar from the lowest to the highest of the day. */
  draw: 'col' | 'line' | 'range';
  /** The number of a day (undefined: none). */
  of: (day: string) => number | undefined;
  low?: (day: string) => number | undefined;
  /** What is usual as Garmin says it (else it is taken from the last four weeks). */
  band?: (day: string) => [number, number] | undefined;
  /** Adds up over the day: the number of today is not whole yet, and no part of an average. */
  adds?: boolean;
  /** Adds up over a week: always a column for each week. */
  weekly?: boolean;
  /** A number with its unit; `tick`: short, for the axis. */
  say: (v: number, low?: number) => string;
  tick?: (v: number) => string;
  /** A line shows at least this much from its lowest to its highest: a breath more or less is no mountain. */
  span?: number;
  /** Steps of the axis (hours of sleep are counted in 60, not in 50). */
  step?: number[];
}

const HOURS = [60, 120, 180, 240, 300, 480];
const hours = (v: number) => `${Math.round(v / 60)} h`;
const short = (v: number) => (v >= 1000 ? `${Math.round(v / 100) / 10}k` : String(Math.round(v)));

type Drawn = Pick<Measure, 'icon' | 'color' | 'group' | 'draw' | 'band' | 'weekly' | 'tick' | 'span' | 'step'>;
const DRAWN: Record<string, Drawn> = {
  sleep: { icon: 'moon', color: 'var(--fit-sleep)', group: 'sleep', draw: 'col', tick: hours, step: HOURS },
  score: { icon: 'moon', color: 'var(--fit-sleep)', group: 'sleep', draw: 'line', span: 20 },
  hrv: {
    icon: 'pulse',
    color: 'var(--fit-hrv)',
    group: 'heart',
    draw: 'line',
    span: 16,
    band: (d) => {
      const h = dayOf(d).hrv;
      return h?.low && h.up ? [h.low, h.up] : undefined;
    },
    tick: one,
  },
  rhr: { icon: 'heart', color: 'var(--fit-heart)', group: 'heart', draw: 'line', span: 8, tick: one },
  battery: { icon: 'battery', color: 'var(--fit-energy)', group: 'energy', draw: 'range', tick: one },
  stress: { icon: 'wave', color: 'var(--fit-stress)', group: 'energy', draw: 'line', span: 15 },
  breath: { icon: 'wind', color: 'var(--fit-energy)', group: 'energy', draw: 'line', span: 5, tick: one },
  oxygen: { icon: 'water', color: 'var(--fit-energy)', group: 'energy', draw: 'line', span: 6, tick: one },
  steps: { icon: 'stairs', color: 'var(--fit-move)', group: 'moves', draw: 'col', tick: short },
  minutes: { icon: 'bolt', color: 'var(--fit-move)', group: 'moves', draw: 'col', weekly: true, tick: short },
  time: { icon: 'clock', color: 'var(--fit-move)', group: 'moves', draw: 'col', weekly: true, tick: hours, step: HOURS },
  load: { icon: 'dumbbell', color: 'var(--fit-move)', group: 'moves', draw: 'col', weekly: true, tick: short },
  run: { icon: 'shoe', color: 'var(--fit-move)', group: 'moves', draw: 'col', weekly: true, tick: one },
  active: { icon: 'flame', color: 'var(--fit-move)', group: 'moves', draw: 'col', tick: short },
  floors: { icon: 'stairs', color: 'var(--fit-move)', group: 'moves', draw: 'col' },
  vo2: { icon: 'wind', color: 'var(--fit-hrv)', group: 'body', draw: 'line', span: 3 },
  age: { icon: 'watch', color: 'var(--fit-hrv)', group: 'body', draw: 'line', span: 3 },
  weight: { icon: 'scale', color: 'var(--fit-hrv)', group: 'body', draw: 'line', span: 3, tick: one },
  water: { icon: 'water', color: 'var(--fit-energy)', group: 'body', draw: 'col', tick: short },
  food: { icon: 'flame', color: 'var(--fit-stress)', group: 'body', draw: 'col', tick: short },
};

export const MEASURES: Measure[] = READINGS.map((r) => ({ ...r, ...DRAWN[r.id], of: (day) => r.of(dayOf(day), activitiesOf(day)), low: r.low && ((day) => r.low!(dayOf(day))) }));
export const measure = (id: string): Measure => MEASURES.find((m) => m.id === id)!;

export const intensity = (day: string): number | undefined => minutesOf(dayOf(day));

export interface Point {
  day: string;
  v: number;
}
/** The numbers of a measure over days, the ones that are there. */
export function points(m: Measure, from: string, to: string): Point[] {
  const out: Point[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const v = m.of(day);
    if (v !== undefined) out.push({ day, v });
  }
  return out;
}
/** The last number up to a day (a weight, VO2 max: not there every day). */
export function latest(m: Measure, day: string, back = 365): Point | null {
  for (let i = 0; i <= back; i++) {
    const at = addDays(day, -i);
    const v = m.of(at);
    if (v !== undefined) return { day: at, v };
  }
  return null;
}
export const mean = (list: number[]): number => list.reduce((a, b) => a + b, 0) / list.length;

/** What is usual: Garmin's own range, else where most days of the four weeks before lie. */
export function usual(m: Measure, day: string): [number, number] | undefined {
  const own = m.band?.(day);
  if (own) return own;
  const v = points(m, addDays(day, -28), addDays(day, -1))
    .map((p) => p.v)
    .sort((a, b) => a - b);
  // (Of a few days nothing is usual.)
  return v.length < 10 ? undefined : [v[Math.floor(v.length * 0.15)], v[Math.ceil(v.length * 0.85) - 1]];
}

/** The lowest and the highest of a line, at least `span` apart. */
export function bounds(m: Measure, list: number[]): [number, number] {
  const lo = Math.min(...list);
  const hi = Math.max(...list);
  const more = Math.max(0, (m.span ?? 1) - (hi - lo)) / 2;
  return [lo - more, hi + more];
}
