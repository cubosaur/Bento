/* What a change of a task does to the tasks around it: a task with sub-tasks follows them, a tag goes
 * down to the sub-tasks, a sub-task that is moved comes under a copy of its task. Pure functions on
 * a list of tasks. The page and the server share this file. */

export type TaskState = 'open' | 'done' | 'dropped';

/** A task (src/lib/api.ts: Item). */
export interface Task {
  id: string;
  day: string;
  text: string;
  state: TaskState;
  parentId: string | null;
  sort: number;
  tagId: string | null;
  seriesId: string | null;
  copyOf?: string | null;
}
type Item = Task;
type ItemState = TaskState;

export type ItemChange = Partial<Pick<Item, 'text' | 'state' | 'parentId' | 'sort' | 'day' | 'tagId'>>;

/** A task with sub-tasks follows them (1.44): it is done when each of them is
 *  done or dropped (one done at least), and open again when one of them is open. `ids`: the tasks
 *  to look at, after a change of their sub-tasks (a tick, a new one, one more or one less). Gives
 *  the list with those tasks set, and the ones that changed. Not the other way round: a task that
 *  is opened by hand keeps its ticked sub-tasks. */
export function settle(all: Item[], ids: (string | null | undefined)[]): { list: Item[]; changed: Item[] } {
  const changed: Item[] = [];
  for (const id of new Set(ids)) {
    const task = id ? all.find((i) => i.id === id) : undefined;
    const subs = task ? all.filter((i) => i.parentId === task.id) : [];
    if (!task || !subs.length) continue;
    const state: ItemState = subs.some((i) => i.state === 'open') ? (task.state === 'done' ? 'open' : task.state) : subs.some((i) => i.state === 'done') ? 'done' : task.state;
    if (state !== task.state) changed.push({ ...task, state });
  }
  if (!changed.length) return { list: all, changed };
  const by = new Map(changed.map((i) => [i.id, i]));
  return { list: all.map((i) => by.get(i.id) ?? i), changed };
}

/** A copy of a task (1.67) that has no sub-task any more goes away: it was made
 *  only to hold the sub-tasks that were moved to its day. `ids`: the tasks a sub-task left. Gives
 *  the list without them, and the ones that went. A task of its own always stays. */
export function prune(all: Item[], ids: (string | null | undefined)[]): { list: Item[]; gone: Item[] } {
  const gone = all.filter((t) => ids.includes(t.id) && t.copyOf && !t.parentId && !all.some((i) => i.parentId === t.id));
  if (!gone.length) return { list: all, gone };
  const out = new Set(gone.map((i) => i.id));
  return { list: all.filter((i) => !out.has(i.id)), gone };
}

/** The versions of these tasks in a list (null: not in it). */
export const versionsIn = (ids: Iterable<string>, list: Item[]) => new Map([...new Set(ids)].map((id) => [id, list.find((i) => i.id === id) ?? null] as const));

/** What a change of one item makes of the items of its week: the item itself (`next`), the other
 *  items that change with it (`others`: its sub-tasks, the task it is under), and the list. The
 *  page of the week uses it (`update`), and a tick from outside it (`setItemState`). */
export function changeItem(all: Item[], series: { id: string }[], id: string, change: ItemChange): { item: Item; next: Item; list: Item[]; spread: boolean; also: string[]; others: Item[]; gone: Item[] } | null {
  const item = all.find((i) => i.id === id);
  if (!item) return null;
  const next = { ...item, ...change };
  // A sub-item takes the tag of its task when it becomes one (1.42).
  if (change.parentId && change.parentId !== item.parentId && change.tagId === undefined) next.tagId = all.find((i) => i.id === change.parentId)?.tagId ?? next.tagId;
  // A repeating task: its new text or tag is also for the open tasks after it (the Worker
  // does the same to the ones of other weeks).
  const spread = !!item.seriesId && series.some((s) => s.id === item.seriesId) && (next.text !== item.text || next.tagId !== item.tagId);
  const later = (i: Item) => spread && i.seriesId === item.seriesId && i.day > item.day && i.state === 'open';
  const also = all.filter(later).map((i) => i.id);
  // The sub-items of a task that gets another tag follow it, unless they had a tag of their own.
  const follows = (i: Item) => next.tagId !== item.tagId && !next.parentId && i.parentId === id && (i.tagId === item.tagId || i.tagId === null);
  // A task that is ticked ticks its open sub-tasks too (1.44; the dropped ones stay dropped).
  const ticks = (i: Item) => next.state === 'done' && item.state !== 'done' && !next.parentId && i.parentId === id && i.state === 'open';
  const kids: Item[] = [];
  const list = all.map((i) => {
    if (i.id === id) return next;
    if (later(i)) return { ...i, text: next.text, tagId: next.tagId };
    if (!follows(i) && !ticks(i)) return i;
    const to = { ...i, tagId: follows(i) ? next.tagId : i.tagId, state: ticks(i) ? ('done' as const) : i.state };
    kids.push(to);
    return to;
  });
  // A sub-task that is ticked, opened, dropped, or put under another task: its task follows.
  const s = next.state !== item.state || next.parentId !== item.parentId ? settle(list, [item.parentId, next.parentId]) : { list, changed: [] };
  // A sub-task that left a copy of a task (Shift+Tab): the copy goes when it is empty (1.67).
  const p = next.parentId !== item.parentId ? prune(s.list, [item.parentId]) : { list: s.list, gone: [] };
  const out = new Set(p.gone.map((i) => i.id));
  return { item, next, list: p.list, spread, also, others: [...kids, ...s.changed].filter((i) => !out.has(i.id)), gone: p.gone };
}

/** Move an item (with its sub-items) to another day, at the end of that day. A sub-task goes under
 *  its task on that day: a task with the same text there already, else a copy of its task made for
 *  it. `shown`: the items of that day are in `all` too; else they are `there` (null: not known).
 *  `fresh` makes an id. Null: nothing to do. */
export function moveItem(all: Item[], there: Item[] | null, shown: boolean, id: string, day: string, fresh: () => string) {
  const item = all.find((i) => i.id === id);
  if (!item || item.day === day) return null;
  const tops = there?.filter((i) => i.day === day && !i.parentId) ?? [];
  // At the end of that day; a day not in memory: a number that is after all its tasks.
  const last = there ? tops.reduce((m, i) => Math.max(m, i.sort), 0) : 1e6 + (Math.floor(Date.now() / 1000) % 1e6);
  const parent = item.parentId ? all.find((i) => i.id === item.parentId) : undefined;
  /** The task the sub-task goes under on that day: one with the text of its task, or a copy. */
  let under: Item | null = null;
  let copy: Item | null = null;
  if (parent) {
    under = tops.find((i) => i.text.trim() === parent.text.trim()) ?? null;
    if (!under) {
      copy = { id: fresh(), day, text: parent.text, state: 'open', parentId: null, sort: last + 1, tagId: parent.tagId, seriesId: null, copyOf: parent.copyOf ?? parent.id };
      under = copy;
    }
  }
  const subSort = under ? (there ?? []).filter((i) => i.parentId === under!.id).reduce((m, i) => Math.max(m, i.sort), 0) + 1 : 0;
  const moved = all.map((i) => (i.id === id ? { ...i, day, parentId: under?.id ?? null, sort: under ? subSort : last + 1 } : i.parentId === id ? { ...i, day } : i));
  if (copy && shown) moved.push(copy);
  // A sub-task that leaves: its task follows the ones that stay; the task it comes under
  // follows it (a copy is done when the sub-task is).
  const s0 = settle(moved, [item.parentId, shown ? under?.id : null]);
  // The copy it leaves, when it was its last sub-task: away.
  const p = prune(s0.list, [item.parentId]);
  const out = new Set(p.gone.map((i) => i.id));
  const s = { list: p.list, changed: s0.changed.filter((i) => !out.has(i.id)) };
  const group = s.list.filter((i) => i.id === id || i.parentId === id);
  /** The task it comes under, when that is on a day of another week: as it is after the move. */
  let away: Item | null = null;
  if (under && !shown) {
    const kids = [...(there ?? []).filter((i) => i.parentId === under!.id && i.id !== id), ...group.filter((i) => i.id === id)];
    const t = settle([under, ...kids], [under.id]);
    away = t.changed[0] ?? (copy ? copy : null);
  }
  const ids = [...group.map((i) => i.id), ...s.changed.map((i) => i.id), ...(copy ? [copy.id] : []), ...out];
  const before = versionsIn(ids, all);
  const after = versionsIn(ids, s.list);
  if (away) {
    before.set(away.id, copy ? null : under);
    after.set(away.id, away);
  }
  return { list: s.list, group, changed: s.changed, gone: p.gone, copy, away, before, after };
}
