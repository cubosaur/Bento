// The tag a task gets by itself (version 1.16), and a meeting of an import from Teams (1.25).
//
// Bento remembers which tag the tasks with a name have: "Gym" had the tag Personal, so the next
// "Gym" gets it too. The memory is the tasks themselves: the Worker sends the names of the
// tagged tasks with /api/boot (the newest first), and what is tagged on this device is added as
// it happens. A name that is not known gets the tag of a name that is nearly the same.

import { clean, nearest } from '../../shared/names';
import type { Role } from './api';
import { bootSignal } from './boot';
import { Signal } from './signal';

export interface TagHint {
  text: string;
  tagId: string;
}

/** The names of the tagged tasks, the newest first. */
export const tagHints = new Signal<TagHint[]>([]);
bootSignal('hints', tagHints, { hints: true });

/** A task has this tag now: the next task with that name gets it. */
export function learnTag(text: string, tagId: string | null): void {
  const key = clean(text);
  if (!key || !tagId) return;
  const first = tagHints.value[0];
  if (first && clean(first.text) === key && first.tagId === tagId) return;
  tagHints.set([{ text, tagId }, ...tagHints.value.filter((h) => clean(h.text) !== key)].slice(0, 1500));
}

/** The tag for a new task with this name: the tag of the last task with the same name, else of
 *  one with the same mark in brackets, else of the name that shares the most of its words: at
 *  least half of the words of both together, or all the words of the shorter one when both
 *  names are short ("Run" and "Run with Alex"). `known`: is this tag still there? */
export function suggestTag(text: string, known: (tagId: string) => boolean, sameOnly = false): string | null {
  return nearest(
    text,
    tagHints.value.filter((h) => known(h.tagId)).map((h) => ({ text: h.text, value: h.tagId })),
    sameOnly,
  );
}

// ---------- participation (version 1.26) ----------

/** The names of the events with a participation, the newest first (/api/boot: roleHints), and
 *  what was set on this device since. */
export const roleHints = new Signal<{ text: string; role: Role }[]>([]);
bootSignal('roleHints', roleHints, { hints: true });

/** An event has this participation now: the next one with that name gets it. */
export function learnRole(text: string, role: Role | null): void {
  const key = clean(text);
  if (!key || !role) return;
  const first = roleHints.value[0];
  if (first && clean(first.text) === key && first.role === role) return;
  roleHints.set([{ text, role }, ...roleHints.value.filter((h) => clean(h.text) !== key)].slice(0, 1500));
}

/** The participation of the last event with this name, else of one with nearly that name. */
export function suggestRole(text: string): Role | null {
  return nearest(
    text,
    roleHints.value.map((h) => ({ text: h.text, value: h.role })),
    false,
  );
}
