import { addDays, daysBetween } from './dates';
import type { Occurs } from './events';

/* A change or a delete of one repeat of an own event that repeats: what is left of the series, and
 * what is new. The page and the server share this file.
 *
 *   one     this event: the day is left out of the series (`skip`); the change is an event of its own
 *   later   this and the following: the series ends the day before; a new one starts that day
 *   all     the series itself changes */

export type RepeatChoice = 'one' | 'later' | 'all';

/** What the rules need of an event (src/lib/api.ts: CalEvent). */
export interface Repeating extends Occurs {
  id: string;
  origin?: 'teams' | null;
}

/** The event on another day, an all-day event over several days with its last day. */
function onDay<E extends Repeating>(ev: E, day: string): E {
  return { ...ev, day, endDay: ev.endDay ? addDays(day, daysBetween(ev.day, ev.endDay)) : ev.endDay };
}

const months = (iso: string) => +iso.slice(0, 4) * 12 + +iso.slice(5, 7) - 1;
const two = (n: number) => String(n).padStart(2, '0');
/** A day that is in the calendar ("2027-02-31" is not: that month has no repeat, and the server
 *  refuses the whole event for it). */
const real = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(iso);
};

/** The days left out of a series (`skip`) when its repeat on `from` is on `to` now (the series, or
 *  its part from there on, moved to another day): each goes with its repeat, so a repeat that was
 *  deleted or changed on its own stays away (until 1.102 a weekly series moved by a day brought
 *  it back on the day after). A daily or weekday series keeps the days: its repeats do not move. */
function moveSkip(skip: string[] | undefined, repeat: Repeating['repeat'], from: string, to: string): string[] | undefined {
  if (!skip?.length || from === to) return skip;
  switch (repeat) {
    case 'weekly':
      return skip.map((d) => addDays(d, daysBetween(from, to)));
    case 'monthly': {
      const by = months(to) - months(from);
      return skip
        .map((d) => {
          const m = months(d) + by;
          return `${Math.floor(m / 12)}-${two((m % 12) + 1)}-${to.slice(8)}`;
        })
        .filter(real);
    }
    case 'yearly':
      return skip.map((d) => `${+d.slice(0, 4) + +to.slice(0, 4) - +from.slice(0, 4)}-${to.slice(5)}`).filter(real);
    default:
      return skip;
  }
}

/** What to keep for a change of the repeat on `day` of `was`. `next`: the series with the change,
 *  as it would be for all its repeats (moved to another day: its day and its end of repeats moved
 *  as much; its left-out days as kept). Gives the events to save, and the one that is the changed
 *  repeat now. */
export function splitChange<E extends Repeating>(was: E, day: string, next: E, choice: RepeatChoice, fresh: () => string): { save: E[]; changed: E } {
  const shift = daysBetween(was.day, next.day);
  // The left-out days go with their repeats only while the rule stays: another rule has other repeats.
  const keepRule = next.repeat === was.repeat;
  if (choice === 'all' || (choice === 'later' && day <= was.day)) {
    const all: E = keepRule ? { ...next, skip: moveSkip(next.skip, next.repeat, was.day, next.day) } : next;
    return { save: [all], changed: all };
  }
  if (choice === 'one') {
    const one: E = { ...onDay(next, addDays(day, shift)), id: fresh(), repeat: 'none', until: null, skip: undefined, origin: was.origin ?? null };
    return { save: [{ ...was, skip: [...new Set([...(was.skip ?? []), day])].sort() }, one], changed: one };
  }
  const later = (was.skip ?? []).filter((d) => d >= day);
  const rest: E = {
    ...onDay(next, addDays(day, shift)),
    id: fresh(),
    skip: keepRule ? moveSkip(later, next.repeat, day, addDays(day, shift)) : later,
    origin: was.origin ?? null,
  };
  // Repeats until a day before this one: no repeat is left from here on, so the series only ends
  // on that day (1.81: until then a new part that ended before it began was refused by the server,
  // and its save never went through).
  if (rest.until && rest.until < rest.day) {
    const end = addDays(rest.until, -shift);
    const ended: E = { ...was, until: end < was.day ? was.day : end, skip: (was.skip ?? []).filter((d) => d <= end) };
    return { save: [ended], changed: ended };
  }
  return { save: [{ ...was, until: addDays(day, -1), skip: (was.skip ?? []).filter((d) => d < day) }, rest], changed: rest };
}

/** What is left of the series when the repeat on `day` is deleted; null: nothing. */
export function splitDelete<E extends Repeating>(was: E, day: string, choice: RepeatChoice): E | null {
  if (choice === 'all' || (choice === 'later' && day <= was.day)) return null;
  if (choice === 'one') return { ...was, skip: [...new Set([...(was.skip ?? []), day])].sort() };
  return { ...was, until: addDays(day, -1), skip: (was.skip ?? []).filter((d) => d < day) };
}
