/* When two names mean the same kind of thing: "Gym" had the tag Personal, so the next "Gym" gets it
 * too (src/lib/tagMemory.ts). The page and the server share this file. */

/** Words that say nothing about what a task is. */
const SMALL = new Set(['a', 'an', 'the', 'and', 'or', 'for', 'with', 'to', 'of', 'on', 'in', 'at', 'my', 'from', 'about']);

export const clean = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();
/** The words of a name that count: not the small words, and not numbers ("Walk 30 min" is a walk). */
const words = (text: string) => new Set(clean(text).match(/[\p{L}\d]+/gu)?.filter((w) => !SMALL.has(w) && !/^\d+$/.test(w)) ?? []);
/** "[Atlas] Check the texts": the mark in brackets at the start says what the task belongs to. */
const mark = (text: string) => clean(text).match(/^\[([^\]]{1,24})\]/)?.[1] ?? null;

/** The value of the same name, else of the same mark in brackets, else of the name that shares
 *  the most words (src/lib/tagMemory.ts: suggestTag). */
export function nearest<T>(text: string, hints: { text: string; value: T }[], sameOnly: boolean): T | null {
  const key = clean(text);
  if (!key) return null;
  const same = hints.find((h) => clean(h.text) === key);
  if (same) return same.value;
  const m = mark(text);
  if (m) {
    const marked = hints.find((h) => mark(h.text) === m);
    if (marked) return marked.value;
  }
  // (Only a name that is the same, or has the same mark: src/plugins/calendar/teamsImport.ts asks this first.)
  if (sameOnly) return null;
  const mine = words(text);
  if (!mine.size) return null;
  let best: T | null = null;
  let score = 0;
  for (const h of hints) {
    const theirs = words(h.text);
    let shared = 0;
    for (const w of mine) if (theirs.has(w)) shared++;
    if (!shared) continue;
    const s = shared / (mine.size + theirs.size - shared);
    const near = s >= 0.5 || (shared === Math.min(mine.size, theirs.size) && Math.max(mine.size, theirs.size) <= 3);
    // The newest of equally good names wins (the list is newest first).
    if (near && s > score) {
      score = s;
      best = h.value;
    }
  }
  return best;
}
