// A change or a delete of one repeat of an own event that repeats (1.38): Bento
// asks whether it is for this event only, for this and the following ones, or for all of them
// (also the past ones). The dialog is RepeatDialog (RepeatDialog.tsx), on every page.
//
//   This event       the day is left out of the series (`skip`); the change is an event of its own
//   This and later   the series ends the day before; a new series with the change starts that day
//   All events       the series itself changes (as before 1.38)

import { splitChange, splitDelete, type RepeatChoice } from '../../../shared/repeats';
import { newId, type CalEvent } from '../../lib/api';
import { addDays, daysBetween } from '../../lib/dates';
import { Signal } from '../../lib/signal';

export type { RepeatChoice };

export interface RepeatAsk {
  kind: 'change' | 'delete';
  ev: CalEvent;
  /** The day of the repeat it is for. */
  day: string;
  /** "This event" can be picked (not when the change is one of the repeats themselves). */
  one: boolean;
  resolve: (choice: RepeatChoice | null) => void;
}

/** The question that shows now, or null. */
export const repeatAsk = new Signal<RepeatAsk | null>(null);

function ask(kind: RepeatAsk['kind'], ev: CalEvent, day: string, one: boolean): Promise<RepeatChoice | null> {
  repeatAsk.value?.resolve(null);
  return new Promise((resolve) => repeatAsk.set({ kind, ev, day, one, resolve }));
}

/** An own event that repeats: the question is asked for it. */
const repeats = (ev: CalEvent) => !ev.source && ev.repeat !== 'none';

/** Keep a change of an own event (`was` as it is kept, `next` with the change) whose repeat on
 *  `day` was changed: an event that repeats asks first. Gives the event that is the changed one
 *  now, or null when the question was let be (nothing was kept). */
export async function keepChange(save: (ev: CalEvent) => void, was: CalEvent, day: string, next: CalEvent): Promise<CalEvent | null> {
  if (!repeats(was)) {
    save(next);
    return next;
  }
  const shift = daysBetween(was.day, next.day);
  // A change of the repeats themselves is for the series: not for one event.
  const ofRepeats = next.repeat !== was.repeat || (next.until ?? null) !== (was.until ? addDays(was.until, shift) : null);
  const choice = await ask('change', was, day, !ofRepeats);
  if (!choice) return null;
  const { save: list, changed } = splitChange(was, day, next, choice, newId);
  list.forEach(save);
  return changed;
}

/** Delete an own event, or the repeat of it on `day`: an event that repeats asks first. Gives
 *  false when the question was let be. */
export async function deleteRepeat(save: (ev: CalEvent) => void, remove: (id: string) => void, was: CalEvent, day: string): Promise<boolean> {
  if (!repeats(was)) {
    remove(was.id);
    return true;
  }
  const choice = await ask('delete', was, day, true);
  if (!choice) return false;
  const left = splitDelete(was, day, choice);
  if (left) save(left);
  else remove(was.id);
  return true;
}
