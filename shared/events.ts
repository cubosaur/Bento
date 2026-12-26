import { addDays, daysBetween, weekdayOf } from './dates';

/* On which days an event is. The page and the server share this file. */

/** What the rules need of an event (src/lib/api.ts: CalEvent). */
export interface Occurs {
  day: string;
  /** Minutes from midnight; null: all day. */
  start: number | null;
  title: string;
  repeat: 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'yearly';
  until: string | null;
  /** An all-day event over several days: its last day. */
  endDay?: string | null;
  /** The days of repeats that are left out. */
  skip?: string[];
}

/** True when the event (or one of its repeats) is on this day. */
export function occursOn(ev: Occurs, day: string): boolean {
  // An all-day event over several days: each of its days, from each day it starts.
  const span = ev.start === null && ev.endDay && ev.endDay > ev.day ? Math.min(60, daysBetween(ev.day, ev.endDay)) : 0;
  for (let k = 1; k <= span; k++) if (startsOn(ev, addDays(day, -k))) return true;
  return startsOn(ev, day);
}

/** The event (or one of its repeats) starts on this day. */
function startsOn(ev: Occurs, day: string): boolean {
  if (day < ev.day) return false;
  if (ev.repeat === 'none') return day === ev.day;
  if (ev.until && day > ev.until) return false;
  // A repeat that was changed on its own (an event of its own now) or deleted (1.38).
  if (ev.skip?.includes(day)) return false;
  switch (ev.repeat) {
    case 'daily':
      return true;
    case 'weekdays':
      return weekdayOf(day) < 5;
    case 'weekly':
      return weekdayOf(day) === weekdayOf(ev.day);
    case 'monthly':
      return day.slice(8) === ev.day.slice(8);
    case 'yearly':
      return day.slice(5) === ev.day.slice(5);
  }
}

/** The events of a day: all-day events first, then by start time. */
export function eventsOn<T extends Occurs>(events: T[], day: string): T[] {
  return events.filter((e) => occursOn(e, day)).sort((a, b) => (a.start ?? -1) - (b.start ?? -1) || a.title.localeCompare(b.title));
}
