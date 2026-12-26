/* What an agent can change (agents.ts: which of it, and when; agentWrite.ts saves it, with Undo).
 *
 * A thing is named as a person names it: a task by its text and its day, a tag by its path. All that
 * one call asks for is checked first and saved together, so an answer that says what is wrong means
 * that nothing was changed. The rules of the page hold (shared/): a task follows its sub-tasks, a
 * new one gets the tag of its name, a point ends with a full stop. */

import { addDays, daysBetween, fmtTime, fromClock, mondayOf, weekNumber } from '../shared/dates';
import { eventsOn } from '../shared/events';
import { nearest } from '../shared/names';
import { toHtml, toMarkdown } from '../shared/noteText';
import { polishAll } from '../shared/points';
import { splitChange, splitDelete, type RepeatChoice, type Repeating } from '../shared/repeats';
import { marksOf, type Data, type Routine } from '../shared/routines';
import { changeItem, moveItem, prune, settle, type ItemChange, type TaskState } from '../shared/tasks';
import { boot, eventsOf, get, isDay, line, sayDay, tagged, tagsOf, ROLES, type Bento, type Boot, type Event, type Item, type Note, type Tree } from './agentKit';
import { Moved, TooMuch, type Kind, type Part } from './agentWrite';
import { type Content, type Tool, ToolError } from './mcp';

type Args = Record<string, unknown>;
const fresh = () => crypto.randomUUID();
const MOST = 30;

// ---------- what an agent says ----------

const has = (a: Args, name: string) => a[name] !== undefined && a[name] !== null;
/** A text that is there; undefined: it was not given. */
function words(a: Args, name: string, most: number, empty = false): string | undefined {
  if (!has(a, name)) return undefined;
  const v = a[name];
  if (typeof v !== 'string') throw new ToolError(`"${name}" is a text.`);
  if (v.length > most) throw new ToolError(`"${name}" has at most ${most} letters.`);
  if (!empty && !v.trim()) throw new ToolError(`"${name}" is empty.`);
  return v;
}
function day(a: Args, name: string): string | undefined {
  if (!has(a, name)) return undefined;
  if (!isDay(a[name]) || (a[name] as string) < '2000-01-01' || (a[name] as string) > '2199-12-31') throw new ToolError(`"${name}" must be a date such as 2026-06-03.`);
  return a[name] as string;
}
function oneOf<T extends string>(a: Args, name: string, list: readonly T[]): T | undefined {
  if (!has(a, name)) return undefined;
  if (!list.includes(a[name] as T)) throw new ToolError(`"${name}" is one of: ${list.join(', ')}.`);
  return a[name] as T;
}
const none = (v: unknown) => typeof v === 'string' && v.trim().toLowerCase() === 'none';
const quote = (text: string) => `"${line(text, 120)}"`;
const when = (d: string, today: string) => sayDay(d, today);

/** The list of changes of a call, each with only the fields there are. */
function listOf(args: Args, name: string, fields: Record<string, object>): Args[] {
  const list = args[name];
  if (!Array.isArray(list) || !list.length) throw new ToolError(`"${name}" is a list with at least one change.`);
  if (list.length > MOST) throw new ToolError(`At most ${MOST} changes at once.`);
  return list.map((c, i) => {
    if (!c || typeof c !== 'object' || Array.isArray(c)) throw new ToolError(`Change ${i + 1} is not an object.`);
    const other = Object.keys(c).find((k) => !(k in fields));
    if (other) throw new ToolError(`Change ${i + 1}: there is no "${line(other, 60)}". It takes: ${Object.keys(fields).join(', ')}.`);
    return c as Args;
  });
}
/** Each change of a call in turn; what is wrong with one says which. */
async function each(list: Args[], run: (c: Args) => Promise<void> | void): Promise<void> {
  for (const [i, c] of list.entries()) {
    try {
      await run(c);
    } catch (err) {
      if (err instanceof ToolError && list.length > 1) throw new ToolError(`Nothing was changed. Change ${i + 1}: ${err.message}`);
      throw err;
    }
  }
}

/** The thing that is meant: by its id, its name, or a part of its name that only one has. */
function pick<T>(list: T[], said: string, name: (t: T) => string, id: (t: T) => string, about: (t: T) => string): T | null {
  const low = said.trim().toLowerCase();
  const hit = [(t: T) => id(t) === said.trim(), (t: T) => name(t).trim().toLowerCase() === low, (t: T) => name(t).toLowerCase().includes(low)].map((f) => list.filter(f)).find((l) => l.length) ?? [];
  if (hit.length > 1) throw new ToolError(`More than one fits ${quote(said)}: ${hit.slice(0, 8).map((t) => `${about(t)}, id ${id(t)}`).join('; ')}. Give the id in the place of the name.`);
  return hit[0] ?? null;
}

/** The tag of a change: its id, null for "none", undefined when it was not given. */
function tagOf(tree: Tree, a: Args, name = 'tag'): string | null | undefined {
  if (!has(a, name)) return undefined;
  if (none(a[name])) return null;
  const said = words(a, name, 200)!;
  const low = said.trim().toLowerCase().replace(/\s*[>›/]\s*/g, ' › ');
  const all = [...tree.path];
  const hit = [all.filter(([id]) => id === said), all.filter(([, p]) => p.toLowerCase() === low), all.filter(([, p]) => p.toLowerCase().endsWith(` › ${low}`))].find((l) => l.length) ?? [];
  if (hit.length > 1) throw new ToolError(`More than one tag is called ${quote(said)}: ${hit.map(([, p]) => p).join(', ')}.`);
  if (!hit.length) throw new ToolError(all.length ? `There is no tag ${quote(said)}. There are: ${all.map(([, p]) => p).join(', ')}.` : 'There are no tags.');
  return hit[0][0];
}

/** The tag that things of this name had last (src/lib/tagMemory.ts). */
function remembered(b: Boot, tree: Tree, name: string): string | null {
  return nearest(name, (b.hints ?? []).filter((h) => tree.path.has(h.tagId)).map((h) => ({ text: h.text, value: h.tagId })), false);
}

/** Exactly one place, as an editor replaces a text. */
function replaced(text: string, list: unknown, where: string): string {
  if (!Array.isArray(list) || !list.length) throw new ToolError('"replace" is a list of { old, new }.');
  for (const r of list as Args[]) {
    const [from, to] = [words(r ?? {}, 'old', 20_000), words(r ?? {}, 'new', 20_000, true)];
    if (from === undefined || to === undefined) throw new ToolError('"replace" is a list of { old, new }.');
    const n = text.split(from).length - 1;
    if (n !== 1) throw new ToolError(`${n ? `${n} places` : 'No place'} in ${where} ${n > 1 ? 'have' : 'has'} ${quote(from)}: "old" must be there exactly once, letter by letter as it was read.`);
    text = text.replace(from, () => to);
  }
  return text;
}

/** Saves, and says what was done. */
async function done(bento: Bento, parts: Part[], what: string[]): Promise<Content[]> {
  if (!parts.length) return [{ type: 'text', text: 'Nothing changed: it is so already.' }];
  try {
    const { id, failed } = await bento.writer.write(parts, what);
    return [{ type: 'text', text: [...what, ...(failed.length ? ['', 'This did not work:', ...failed.map((f) => `- ${f}`)] : []), '', `(Change ${id}: undo_changes takes it back.)`].join('\n') }];
  } catch (err) {
    if (err instanceof Moved) throw new ToolError('Nothing was changed: these notes were changed by somebody else just now. Read them again first.');
    if (err instanceof TooMuch) throw new ToolError('Nothing was changed: that is too much text for one call. Do it in parts.');
    throw err;
  }
}

/** What of the things in a list differs from how they were. */
function partsOf(kind: Kind, was: Map<string, object | null>, now: Map<string, object | null>, name: (t: never) => string): Part[] {
  const out: Part[] = [];
  for (const [id, after] of now) {
    const before = was.get(id) ?? null;
    if (JSON.stringify(before) !== JSON.stringify(after)) out.push({ kind, id, name: name((after ?? before) as never), before: before as Record<string, unknown> | null, after: after as Record<string, unknown> | null });
  }
  return out;
}

// ---------- tasks ----------

/** The tasks of the weeks a call speaks of. */
class Tasks {
  items: Item[] = [];
  series: { id: string; unit: string; every: number; weekdays: number[]; until: string | null }[] = [];
  private was = new Map<string, Item | null>();
  private weeks = new Set<string>();
  constructor(private bento: Bento) {}

  async week(d: string): Promise<void> {
    const monday = mondayOf(d);
    if (this.weeks.has(monday)) return;
    if (this.weeks.size >= 12) throw new ToolError('That is about too many weeks at once: do it in parts.');
    this.weeks.add(monday);
    const got = await get<{ items: Item[]; series: Tasks['series'] }>(this.bento, `/api/week?start=${monday}`);
    this.series = got.series;
    for (const i of got.items) {
      if (this.was.has(i.id)) continue;
      const item: Item = { id: i.id, day: i.day, text: i.text, state: i.state, parentId: i.parentId, sort: i.sort, tagId: i.tagId, seriesId: i.seriesId, copyOf: i.copyOf ?? null };
      this.was.set(i.id, item);
      this.items.push(item);
    }
  }
  add(i: Item): void {
    this.was.set(i.id, null);
    this.items.push(i);
  }
  /** What the call changed, the tasks before their sub-tasks. */
  parts(): Part[] {
    const now = new Map<string, Item | null>([...this.was.keys()].map((id) => [id, this.items.find((i) => i.id === id) ?? null]));
    const order = (p: Part) => ('after' in p && p.after ? ((p.after as unknown as Item).parentId ? 1 : 0) : 2);
    return partsOf('item', this.was, now, (i: Item) => quote(i.text)).sort((a, b) => order(a) - order(b));
  }

  /** The task that is meant: on its day, else near today. */
  async find(a: Args, name = 'task', dayName = 'day'): Promise<Item> {
    const said = words(a, name, 2000)!;
    const { today } = this.bento;
    const on = day(a, dayName);
    const about = (i: Item) => `${quote(i.text)} on ${when(i.day, today)}`;
    const steps = on ? [[on]] : [[today], [today, addDays(today, 7)], [addDays(today, -7)]];
    for (const step of steps) {
      for (const d of step) await this.week(d);
      const first = step === steps[0];
      const list = first ? this.items.filter((i) => i.day === step[0]) : this.items;
      const hit = pick(list, said, (i) => i.text, (i) => i.id, about);
      if (hit) return hit;
    }
    const there = on ? this.items.filter((i) => i.day === on).map((i) => quote(i.text)) : [];
    throw new ToolError(on ? `There is no task ${quote(said)} on ${when(on, today)}. ${there.length ? `There are: ${there.slice(0, 30).join(', ')}.` : 'That day has no tasks.'}` : `There is no task ${quote(said)} from last week to next week. Give its "day".`);
  }
}

const STATES = ['open', 'done', 'dropped'] as const;
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const DATE = (description: string) => ({ type: 'string', description: `${description} (YYYY-MM-DD).` });
const TEXT = (description: string) => ({ type: 'string', description });

type Rule = { unit: string; every: number; weekdays: number[]; until: string | null };
/** How a task repeats; null: no more. */
function ruleOf(a: Args, from: string): Rule | null | undefined {
  if (!has(a, 'repeat')) return undefined;
  if (none(a.repeat)) return null;
  const r = a.repeat as Args;
  if (typeof r !== 'object' || Array.isArray(r)) throw new ToolError('"repeat" is { unit, every, weekdays, until }, or "none".');
  const unit = oneOf(r, 'unit', ['day', 'week', 'month'] as const);
  if (!unit) throw new ToolError('"repeat" needs its "unit": day, week or month.');
  const every = r.every ?? 1;
  if (typeof every !== 'number' || !Number.isInteger(every) || every < 1 || every > 99) throw new ToolError('"every" is a whole number from 1 to 99.');
  const days = has(r, 'weekdays') ? r.weekdays : unit === 'week' ? [DAYS[(new Date(`${from}T00:00:00Z`).getUTCDay() + 6) % 7]] : [];
  if (!Array.isArray(days) || days.some((d) => !DAYS.includes(d as never)) || (unit === 'week' && !days.length)) throw new ToolError(`"weekdays" is a list of: ${DAYS.join(', ')}.`);
  const until = day(r, 'until') ?? null;
  if (until && until < from) throw new ToolError('"until" is before the day of the task.');
  return { unit, every, weekdays: unit === 'week' ? [...new Set(days.map((d) => DAYS.indexOf(d as never)))].sort() : [], until };
}
const sayRule = (r: Rule) => `${r.unit === 'day' ? (r.every === 1 ? 'every day' : `every ${r.every} days`) : r.unit === 'week' ? `${r.every === 1 ? 'every week' : `every ${r.every} weeks`} on ${r.weekdays.map((d) => DAYS[d]).join(', ')}` : r.every === 1 ? 'every month' : `every ${r.every} months`}${r.until ? ` until ${r.until}` : ''}`;

const TASK: Record<string, object> = {
  task: TEXT('The task to change: its text, or a part that only it has. Leave it out for a new task.'),
  day: DATE('The day the task is on. For a new one: the day it goes on (none: today)'),
  text: TEXT('Its new text; for a new task, its text.'),
  state: { type: 'string', enum: STATES, description: 'dropped: not going to happen.' },
  move_to: DATE('Move it to this day, with its sub-tasks'),
  under: TEXT('The task of that day it becomes a sub-task of; "none": a task of its own again.'),
  tag: TEXT('Its tag, such as "Home › Garden"; "none": no tag. A new task gets the tag of its name by itself: give one only when the person names it.'),
  repeat: { description: '"none", or how it repeats from its day on.', anyOf: [{ type: 'string', enum: ['none'] }, { type: 'object', properties: { unit: { type: 'string', enum: ['day', 'week', 'month'] }, every: { type: 'integer', minimum: 1, maximum: 99 }, weekdays: { type: 'array', items: { type: 'string', enum: DAYS } }, until: DATE('The last day') }, required: ['unit'], additionalProperties: false }] },
};

async function changeTasks(bento: Bento, args: Args): Promise<Content[]> {
  const list = listOf(args, 'changes', TASK);
  const { today } = bento;
  const b = await boot(bento);
  const tree = tagsOf(bento, b);
  const tasks = new Tasks(bento);
  const more: Part[] = [];
  const what: string[] = [];

  /** Under a task of its day (null: a task of its own). */
  const parentOf = async (a: Args, on: string): Promise<Item | null | undefined> => {
    if (!has(a, 'under')) return undefined;
    if (none(a.under)) return null;
    await tasks.week(on);
    const p = pick(tasks.items.filter((i) => i.day === on && !i.parentId), words(a, 'under', 2000)!, (i) => i.text, (i) => i.id, (i) => quote(i.text));
    if (!p) throw new ToolError(`There is no task ${quote(String(a.under))} on ${when(on, today)} to put it under. (Only a task of its own can have sub-tasks.)`);
    return p;
  };
  const lastSort = (on: string, parentId: string | null) => tasks.items.filter((i) => i.day === on && i.parentId === parentId).reduce((m, i) => Math.max(m, i.sort), 0);
  const change = (id: string, to: ItemChange) => {
    const c = changeItem(tasks.items, tasks.series, id, to);
    if (!c) return;
    tasks.items = c.list;
    if (c.spread) more.push({ kind: 'spread', id: c.item.seriesId!, name: quote(c.item.text), day: c.item.day, before: { text: c.item.text, tagId: c.item.tagId }, after: { text: c.next.text, tagId: c.next.tagId } });
  };
  const repeat = (item: Item, rule: Rule | null, said: string[]) => {
    if (item.parentId) throw new ToolError('A sub-task cannot repeat.');
    const was = tasks.series.find((s) => s.id === item.seriesId);
    if (!rule && !was) return;
    more.push({ kind: 'repeat', id: item.seriesId ?? fresh(), name: quote(item.text), item: item.id, day: item.day, before: was ? { unit: was.unit, every: was.every, weekdays: was.weekdays, until: was.until } : null, after: rule && { ...rule } });
    said.push(rule ? `repeats ${sayRule(rule)}` : 'does not repeat any more');
  };

  await each(list, async (c) => {
    if (!has(c, 'task')) {
      const text = words(c, 'text', 2000);
      if (!text) throw new ToolError('A new task needs its "text"; to change one, say which with "task".');
      if (has(c, 'move_to')) throw new ToolError('"move_to" is for a task that is there: a new one goes on its "day".');
      const on = day(c, 'day') ?? today;
      await tasks.week(on);
      const parent = (await parentOf(c, on)) ?? null;
      const tag = tagOf(tree, c);
      const item: Item = { id: fresh(), day: on, text: text.replace(/\s+/g, ' ').trim(), state: oneOf(c, 'state', STATES) ?? 'open', parentId: parent?.id ?? null, sort: lastSort(on, parent?.id ?? null) + 1, tagId: tag !== undefined ? tag : (parent?.tagId ?? remembered(b, tree, text)), seriesId: null, copyOf: null };
      tasks.add(item);
      tasks.items = settle(tasks.items, [item.parentId]).list;
      const said: string[] = [];
      const rule = ruleOf(c, on);
      if (rule) repeat(item, rule, said);
      what.push(`New task ${quote(item.text)} on ${when(on, today)}${parent ? `, under ${quote(parent.text)}` : ''}${tagged(tree, item.tagId)}${said.length ? ` (${said.join('; ')})` : ''}`);
      return;
    }
    const was = await tasks.find(c);
    const said: string[] = [];
    const at = () => tasks.items.find((i) => i.id === was.id)!;
    const to = day(c, 'move_to');
    if (to && to !== was.day) {
      await tasks.week(to);
      const known = new Set(tasks.items.map((i) => i.id));
      const m = moveItem(tasks.items, tasks.items, true, was.id, to, fresh);
      if (m) {
        for (const i of m.list) if (!known.has(i.id)) tasks.add(i);
        tasks.items = m.list;
        said.push(`moved to ${when(to, today)}`);
      }
    }
    const parent = await parentOf(c, at().day);
    if (parent !== undefined && (parent?.id ?? null) !== at().parentId) {
      const now = at();
      if (parent?.id === now.id) throw new ToolError(`${quote(now.text)} cannot go under itself.`);
      if (parent && tasks.items.some((i) => i.parentId === now.id)) throw new ToolError(`${quote(now.text)} has sub-tasks of its own: it cannot go under another task.`);
      if (parent && now.seriesId && tasks.series.some((s) => s.id === now.seriesId)) throw new ToolError(`${quote(now.text)} repeats: a sub-task cannot. Stop the repeat first.`);
      const above = tasks.items.find((i) => i.id === now.parentId);
      change(now.id, { parentId: parent?.id ?? null, sort: parent ? lastSort(now.day, parent.id) + 1 : (above?.sort ?? 0) + 0.5 });
      said.push(parent ? `under ${quote(parent.text)}` : 'a task of its own');
    }
    const next: ItemChange = {};
    const text = words(c, 'text', 2000)?.replace(/\s+/g, ' ').trim();
    if (text && text !== at().text) {
      next.text = text;
      said.push(`now ${quote(text)}`);
    }
    const tag = tagOf(tree, c);
    if (tag !== undefined && tag !== at().tagId) {
      next.tagId = tag;
      said.push(tag ? `tag ${tree.path.get(tag)}` : 'no tag');
    }
    const state = oneOf(c, 'state', STATES) as TaskState | undefined;
    if (state && state !== at().state) {
      next.state = state;
      said.push(state === 'open' ? 'open again' : state);
    }
    if (Object.keys(next).length) change(was.id, next);
    const rule = ruleOf(c, at().day);
    if (rule !== undefined) repeat(at(), rule, said);
    if (said.length) what.push(`Task ${quote(was.text)} (${when(was.day, today)}): ${said.join('; ')}`);
  });
  const parts = tasks.parts();
  // A task that follows its sub-tasks, or the other way round: it is said too.
  for (const p of parts) {
    if (p.kind !== 'item' || !p.before || !p.after || p.before.state === p.after.state || what.some((w) => w.includes(p.name))) continue;
    what.push(`With it: task ${p.name} is ${p.after.state}`);
  }
  return done(bento, [...parts, ...more], what);
}

// ---------- the weekly notes ----------

interface Block { id: string; type: string; html?: string }
interface Card { id: string; title: string; tint: string | null; blocks: Block[] }
const TINTS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'grey'];

const NOTE: Record<string, object> = {
  note: TEXT('The card to change: its title, or a part that only it has. Leave it out for a new card.'),
  title: TEXT('Its new title.'),
  text: TEXT('All of its text, as Markdown: lines, "- " points (two spaces more for a point inside), **bold**, _italic_, ~~strike~~, ==highlight==, [links](https://…). It has no headings, tables or to-dos.'),
  add: TEXT('Lines to add at its end, as Markdown.'),
  replace: { type: 'array', description: 'Words to replace, exactly as read_week gave them.', items: { type: 'object', properties: { old: TEXT(''), new: TEXT('') }, required: ['old', 'new'], additionalProperties: false } },
  colour: { type: 'string', enum: [...TINTS, 'none'] },
};

async function weekOf(bento: Bento, monday: string): Promise<{ body: string; cards: Card[] }> {
  const { page } = await get<{ page: { body: string } }>(bento, `/api/week?start=${monday}`);
  if (!page.body.trim()) return { body: page.body, cards: [] };
  const cards = page.body.startsWith('{"v":3') ? (JSON.parse(page.body) as { cards?: Card[] }).cards : null;
  if (!Array.isArray(cards)) throw new ToolError('The notes of that week are of an old kind: open that week in Bento once, then they can be changed.');
  return { body: page.body, cards };
}
const cardName = (c: Card) => c.title.trim() || toMarkdown(c.blocks.find((x) => x.type === 'text')?.html ?? '').split('\n')[0];
function findCard(cards: Card[], said: string, monday: string): Card {
  const card = pick(cards, said, cardName, (c) => c.id, (c) => quote(cardName(c)));
  if (!card) throw new ToolError(`There is no note ${quote(said)} in week ${weekNumber(monday)}. ${cards.length ? `There are: ${cards.map((c) => quote(cardName(c))).join(', ')}.` : 'It has no notes.'}`);
  return card;
}
const saved = (cards: Card[]) => (cards.length ? JSON.stringify({ v: 3, cards }) : '');

async function changeWeek(bento: Bento, args: Args): Promise<Content[]> {
  const monday = mondayOf(day(args, 'day') ?? bento.today);
  const list = listOf(args, 'changes', NOTE);
  const { body, cards } = await weekOf(bento, monday);
  let next = cards;
  const what: string[] = [];
  const in_ = `of week ${weekNumber(monday)}`;
  await each(list, (c) => {
    const title = words(c, 'title', 200, true)?.replace(/\s+/g, ' ').trim();
    const text = words(c, 'text', 50_000, true);
    const add = words(c, 'add', 50_000);
    const colour = oneOf(c, 'colour', [...TINTS, 'none']);
    const tint = colour === undefined ? undefined : colour === 'none' ? null : colour;
    if (!has(c, 'note')) {
      const html = toHtml([text, add].filter((t) => t !== undefined).join('\n'));
      if (!title && !html) throw new ToolError('A new note needs a "title" or a "text".');
      if (has(c, 'replace')) throw new ToolError('"replace" is for a note that is there: say which with "note".');
      const card: Card = { id: fresh(), title: title ?? '', tint: tint ?? null, blocks: [{ id: fresh(), type: 'text', html }] };
      next = [card, ...next];
      what.push(`New note ${quote(cardName(card))} ${in_}`);
      return;
    }
    const was = findCard(next, words(c, 'note', 500)!, monday);
    let card: Card = { ...was, blocks: was.blocks.map((x) => ({ ...x })) };
    const said: string[] = [];
    if (title !== undefined && title !== was.title) {
      card.title = title;
      said.push(`title ${quote(title)}`);
    }
    if (tint !== undefined && tint !== was.tint) {
      card.tint = tint;
      said.push(tint ?? 'no colour');
    }
    const texts = card.blocks.filter((x) => x.type === 'text');
    if (text !== undefined) {
      if (texts.length) {
        texts[0].html = toHtml(text);
        card.blocks = card.blocks.filter((x) => x.type !== 'text' || x === texts[0]);
      } else card.blocks = [{ id: fresh(), type: 'text', html: toHtml(text) }, ...card.blocks];
      said.push('new text');
    }
    if (has(c, 'replace')) {
      const md = texts.map((x) => toMarkdown(x.html ?? ''));
      // (More than one text only where pictures of before stand between them: joined by a letter nobody
      // types.)
      const now = replaced(md.join('\u0000'), c.replace, `the note ${quote(cardName(was))}`).split('\u0000');
      if (now.length !== md.length) throw new ToolError('"old" goes over two parts of the note.');
      now.forEach((t, i) => {
        if (t === md[i]) return;
        if (toMarkdown(toHtml(md[i])) !== md[i]) throw new ToolError(`The note ${quote(cardName(was))} has a form that would be lost: use "add", or "text" for all of it.`);
        texts[i].html = toHtml(t);
      });
      said.push('words changed');
    }
    if (add !== undefined) {
      const last = card.blocks.filter((x) => x.type === 'text').at(-1);
      if (last) last.html = `${last.html ?? ''}${toHtml(add)}`.replace(/<\/ul><ul>/g, '');
      else card.blocks = [...card.blocks, { id: fresh(), type: 'text', html: toHtml(add) }];
      said.push('added to');
    }
    if (!said.length) return;
    next = next.map((x) => (x.id === was.id ? card : x));
    what.push(`Note ${quote(cardName(was))} ${in_}: ${said.join('; ')}`);
  });
  const after = saved(next);
  return done(bento, after === body ? [] : [{ kind: 'week', id: monday, name: `the notes ${in_}`, before: body, after }], what);
}

// ---------- meeting notes and achievements ----------

const RECORD = (kinds: string[]): Record<string, object> => ({
  kind: { type: 'string', enum: kinds },
  note: TEXT('The one to change: its title (an achievement: words of its text). Leave it out for a new one.'),
  day: DATE('The day it is of (a new one: none is today). Give it when several have the same title'),
  meeting: TEXT('A new meeting note for a meeting of the calendar on that day: its title. The note gets its time and tag.'),
  title: TEXT('The title of a meeting note.'),
  text: TEXT('All of its text. Of a meeting note each line is a point.'),
  add: TEXT('Lines to add at its end.'),
  replace: { type: 'array', description: 'Words to replace, exactly as read_notes gave them.', items: { type: 'object', properties: { old: TEXT(''), new: TEXT('') }, required: ['old', 'new'], additionalProperties: false } },
  move_to: DATE('Another day'),
  tag: TEXT('Its tag, or "none".'),
});

const noteName = (n: Note) => line(n.title) || line(n.body.split('\n')[0], 80);
async function notesOf(bento: Bento, kind: 'meeting' | 'achievement'): Promise<Note[]> {
  const { notes } = await get<{ notes: Note[] }>(bento, `/api/notes?kind=${kind}`);
  return notes.map((n) => ({ id: n.id, kind, day: n.day, title: n.title, body: n.body, tagId: n.tagId, eventId: n.eventId ?? null, start: n.start ?? null }));
}
function findNote(notes: Note[], a: Args, name: string, today: string): Note {
  const said = words(a, name, 500)!;
  const on = day(a, 'day');
  const list = on ? notes.filter((n) => n.day === on) : notes;
  const hit = pick(list, said, noteName, (n) => n.id, (n) => `${quote(noteName(n))} of ${n.day}`);
  if (!hit) throw new ToolError(`There is no such note as ${quote(said)}${on ? ` on ${when(on, today)}` : ''}.`);
  return hit;
}

async function changeNotes(bento: Bento, kinds: string[], args: Args): Promise<Content[]> {
  const list = listOf(args, 'changes', RECORD(kinds));
  const { today } = bento;
  const b = await boot(bento);
  const tree = tagsOf(bento, b);
  const all = new Map<string, Map<string, Note | null>>();
  const was = new Map<string, Note | null>();
  const what: string[] = [];
  await each(list, async (c) => {
    const kind = oneOf(c, 'kind', kinds);
    if (!kind) throw new ToolError(`"kind" is ${kinds.join(' or ')}.`);
    const own = kind === 'meetings' ? 'meeting' : 'achievement';
    if (!all.has(own)) {
      const got = await notesOf(bento, own);
      all.set(own, new Map(got.map((n) => [n.id, n])));
      for (const n of got) was.set(n.id, n);
    }
    const notes = all.get(own)!;
    const tidy = (t: string) => (own === 'meeting' ? polishAll(t) : t.replace(/\r\n?/g, '\n').trim());
    const there = [...notes.values()].filter((n): n is Note => !!n);
    const title = words(c, 'title', 200, true)?.replace(/\s+/g, ' ').trim();
    if (title !== undefined && own === 'achievement') throw new ToolError('An achievement has only a "text", no title.');
    const text = words(c, 'text', 90_000, true);
    const add = words(c, 'add', 90_000);
    const tag = tagOf(tree, c);
    if (!has(c, 'note')) {
      if (has(c, 'replace') || has(c, 'move_to')) throw new ToolError('Say which one with "note".');
      const on = day(c, 'day') ?? today;
      const note: Note = { id: fresh(), kind: own, day: on, title: title ?? '', body: tidy([text, add].filter((t) => t !== undefined).join('\n')), tagId: tag ?? null, eventId: null, start: null };
      if (has(c, 'meeting')) {
        if (own !== 'meeting') throw new ToolError('"meeting" is for meeting notes.');
        if (!bento.may('calendar')) throw new ToolError('The calendar is not here: give a "title".');
        const m = await findEvent(bento, b, c, 'meeting', on);
        const key = m.calendar ? m.uid! : m.id;
        const old = there.find((n) => n.day === on && n.eventId === key);
        if (old) throw new ToolError(`${quote(m.title)} has notes on ${when(on, today)} already: change them with "note": ${quote(noteName(old))}.`);
        Object.assign(note, { title: note.title || m.title, eventId: key, start: m.start, tagId: tag !== undefined ? tag : m.tagId });
      } else if (tag === undefined && note.title) note.tagId = remembered(b, tree, note.title);
      if (!note.title && !note.body) throw new ToolError(own === 'meeting' ? 'A new note needs a "title" (or the "meeting" it is for).' : 'A new achievement needs its "text".');
      notes.set(note.id, note);
      what.push(`New ${own === 'meeting' ? 'meeting note' : 'achievement'} ${quote(noteName(note))}, ${on}${tagged(tree, note.tagId)}`);
      return;
    }
    const old = findNote(there, c, 'note', today);
    const next = { ...old };
    const said: string[] = [];
    if (title !== undefined && title !== old.title) {
      next.title = title;
      said.push(`title ${quote(title)}`);
    }
    const to = day(c, 'move_to');
    if (to && to !== old.day) {
      next.day = to;
      said.push(`on ${when(to, today)}`);
    }
    if (tag !== undefined && tag !== old.tagId) {
      next.tagId = tag;
      said.push(tag ? `tag ${tree.path.get(tag)}` : 'no tag');
    }
    if (text !== undefined) next.body = tidy(text);
    if (has(c, 'replace')) next.body = tidy(replaced(next.body, c.replace, `the note ${quote(noteName(old))}`));
    if (add !== undefined) next.body = tidy(`${next.body}\n${add}`);
    if (next.body.length > 100_000) throw new ToolError('The note would be too long.');
    if (next.body !== old.body) said.push(text !== undefined ? 'new text' : has(c, 'replace') ? 'words changed' : 'added to');
    if (!said.length) return;
    notes.set(old.id, next);
    what.push(`${own === 'meeting' ? 'Meeting note' : 'Achievement'} ${quote(noteName(old))} (${old.day}): ${said.join('; ')}`);
  });
  const now = new Map([...all.values()].flatMap((m) => [...m]));
  return done(bento, partsOf('note', was, now, (n: Note) => quote(noteName(n))), what);
}

// ---------- events ----------

const PARTS = ['hosting', 'active', 'passive', 'ignore', 'none'] as const;
const ROLE: Record<string, string> = { hosting: 'host' };
const REPEATS = ['none', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly'] as const;
const WHICH = ['one', 'later', 'all'] as const;

const EVENT: Record<string, object> = {
  event: TEXT('The event to change: its title, or a part that only it has on that day. Leave it out for a new one.'),
  day: DATE('The day it is on: of one that repeats, the day of the repeat you mean'),
  which: { type: 'string', enum: WHICH, description: 'Of an event that repeats: only this one, this and the later ones, or all of them. Ask the person when it is not clear.' },
  title: TEXT(''),
  move_to: DATE('Another day'),
  start: TEXT('When it starts, as 14:30. A new event without one is all day.'),
  end: TEXT('When it ends, as 15:00 (24:00: midnight). None: it keeps its length; a new one lasts half an hour.'),
  all_day: { type: 'boolean' },
  last_day: DATE('Of an all-day event over several days: its last day'),
  place: TEXT('A place or a link; empty: none.'),
  tag: TEXT('Its tag, or "none".'),
  participation: { type: 'string', enum: PARTS, description: 'How the person takes part.' },
  repeat: { type: 'string', enum: REPEATS },
  until: DATE('The last day it repeats'),
};

function clock(a: Args, name: string): number | undefined {
  if (!has(a, name)) return undefined;
  const m = typeof a[name] === 'string' ? fromClock(a[name] as string, name === 'end') : null;
  if (m === null) throw new ToolError(`"${name}" is a time such as 14:30.`);
  return m;
}

/** The event that is meant, on a day. */
async function findEvent(bento: Bento, b: Boot, a: Args, name: string, on: string): Promise<Event> {
  const { events } = await eventsOf(bento, b, on, on);
  const list = eventsOn(events, on);
  const said = words(a, name, 500)!;
  const hit = pick(list, said, (e) => e.title, (e) => e.id, (e) => `${quote(e.title)} at ${e.start === null ? 'all day' : fmtTime(e.start)}`);
  if (!hit) throw new ToolError(`There is no event ${quote(said)} on ${sayDay(on, bento.today)}. ${list.length ? `There are: ${list.map((e) => quote(e.title)).join(', ')}.` : 'That day has none.'}`);
  return hit;
}
type Own = Event & Repeating;
const plainEvent = (e: Event): Own => ({ id: e.id, day: e.day, start: e.start, end: e.end, title: e.title, location: e.location, tagId: e.tagId, repeat: e.repeat, until: e.until, role: e.role ?? null, endDay: e.endDay ?? null, origin: (e as Own).origin ?? null, skip: e.skip ?? [] }) as Own;

async function changeEvents(bento: Bento, args: Args): Promise<Content[]> {
  const list = listOf(args, 'changes', EVENT);
  const { today } = bento;
  const b = await boot(bento);
  const tree = tagsOf(bento, b);
  const parts: Part[] = [];
  const what: string[] = [];
  const touched = new Set<string>();
  await each(list, async (c) => {
    const title = words(c, 'title', 200)?.replace(/\s+/g, ' ').trim();
    const place = words(c, 'place', 500, true)?.trim();
    const [start, end] = [clock(c, 'start'), clock(c, 'end')];
    const tag = tagOf(tree, c);
    const part = oneOf(c, 'participation', PARTS);
    const role = part === undefined ? undefined : (ROLE[part] ?? part);
    const repeat = oneOf(c, 'repeat', REPEATS);
    const until = day(c, 'until');
    const last = day(c, 'last_day');
    const on = day(c, 'day');
    const allDay = c.all_day;
    if (allDay !== undefined && typeof allDay !== 'boolean') throw new ToolError('"all_day" is true or false.');
    if (allDay && (start !== undefined || end !== undefined)) throw new ToolError('An all-day event has no "start" and no "end".');
    /** The times that go together, put right. */
    const checked = (e: Own): Own => {
      if (e.start !== null && (e.end === null || e.end < e.start)) throw new ToolError('It would end before it starts.');
      if (e.start !== null) e.endDay = null;
      if (e.endDay && e.endDay < e.day) throw new ToolError('"last_day" is before its day.');
      if (e.endDay === e.day) e.endDay = null;
      if (e.repeat === 'none') Object.assign(e, { until: null, skip: [] });
      if (e.until && e.until < e.day) throw new ToolError('"until" is before the day of the event.');
      return e;
    };
    const time = (e: Event) => (e.start === null ? 'all day' : `${fmtTime(e.start)}–${e.end === 1440 ? '24:00' : fmtTime(e.end ?? e.start)}`);
    if (!has(c, 'event')) {
      if (!title || !on) throw new ToolError('A new event needs its "title" and its "day"; to change one, say which with "event".');
      if (has(c, 'move_to') || has(c, 'which')) throw new ToolError('"move_to" and "which" are for an event that is there.');
      if (end !== undefined && start === undefined) throw new ToolError('It needs a "start" too.');
      if (last !== undefined && start !== undefined) throw new ToolError('"last_day" is for an all-day event.');
      if (until !== undefined && (repeat ?? 'none') === 'none') throw new ToolError('"until" goes with a "repeat".');
      const e = checked({ id: fresh(), day: on, start: start ?? null, end: start === undefined ? null : (end ?? Math.min(1440, start + 30)), title, location: place ?? '', tagId: tag !== undefined ? tag : remembered(b, tree, title), repeat: repeat ?? 'none', until: until ?? null, role: role ?? null, endDay: last ?? null, origin: null, skip: [] } as Own);
      parts.push({ kind: 'event', id: e.id, name: quote(e.title), before: null, after: { ...e } });
      what.push(`New event ${quote(e.title)} on ${when(on, today)}, ${time(e)}${e.repeat === 'none' ? '' : `, repeats ${e.repeat}`}${tagged(tree, e.tagId)}`);
      return;
    }
    if (!on) throw new ToolError('Which day is the event on? Give its "day".');
    const e = await findEvent(bento, b, c, 'event', on);
    if (touched.has(e.uid ?? e.id)) throw new ToolError(`${quote(e.title)} is changed twice here: put it into one change.`);
    touched.add(e.uid ?? e.id);
    if (e.calendar) {
      const only = Object.keys(c).filter((k) => !['event', 'day', 'which', 'tag', 'participation'].includes(k));
      if (only.length || (tag === undefined && role === undefined)) throw new ToolError(`${quote(e.title)} is of the Google calendar "${e.calendar}": Bento only reads it. Its "tag" and "participation" can be changed, for all its repeats.`);
      const said: string[] = [];
      if (tag !== undefined && tag !== (b.eventTags[e.uid!] ?? null)) {
        parts.push({ kind: 'eventTag', id: e.uid!, name: quote(e.title), before: b.eventTags[e.uid!] ?? null, after: tag });
        said.push(tag ? `tag ${tree.path.get(tag)}` : 'the tag of its calendar');
      }
      const to = role === 'none' ? null : role;
      if (to !== undefined && to !== (b.eventRoles[e.uid!] ?? null)) {
        parts.push({ kind: 'eventRole', id: e.uid!, name: quote(e.title), before: b.eventRoles[e.uid!] ?? null, after: to });
        said.push(to ? ROLES[to] : 'no participation');
      }
      if (said.length) what.push(`Event ${quote(e.title)}: ${said.join('; ')}`);
      return;
    }
    const was = plainEvent(e);
    const which = oneOf(c, 'which', WHICH);
    if (was.repeat !== 'none' && !which) throw new ToolError(`${quote(e.title)} repeats (${was.repeat}). Say with "which": one (only ${when(on, today)}), later (this and the later ones) or all.`);
    const to = day(c, 'move_to');
    const by = to ? daysBetween(on, to) : 0;
    const said: string[] = [];
    // The change as it would be for all its repeats.
    const next: Own = { ...was };
    if (by) Object.assign(next, { day: addDays(was.day, by), until: was.until ? addDays(was.until, by) : null, endDay: was.endDay ? addDays(was.endDay, by) : null });
    if (title) next.title = title;
    if (place !== undefined) next.location = place;
    if (tag !== undefined) next.tagId = tag;
    if (role !== undefined) next.role = role;
    if (allDay) Object.assign(next, { start: null, end: null });
    else if (allDay === false && was.start === null && start === undefined) throw new ToolError('Give its "start".');
    if (start !== undefined) {
      const length = was.start === null || was.end === null ? 30 : was.end - was.start;
      Object.assign(next, { start, end: end ?? Math.min(1440, start + length) });
    } else if (end !== undefined) {
      if (was.start === null) throw new ToolError('Give its "start" too.');
      next.end = end;
    }
    if (last !== undefined && next.start !== null) throw new ToolError('"last_day" is for an all-day event.');
    if (until !== undefined && next.repeat === 'none' && !(repeat && repeat !== 'none')) throw new ToolError(`${quote(e.title)} does not repeat: "until" goes with a "repeat".`);
    if (last !== undefined) next.endDay = was.day === on ? last : addDays(next.day, daysBetween(to ?? on, last));
    if (repeat) next.repeat = repeat;
    if (until !== undefined) next.until = until;
    const ofRepeats = !!repeat && repeat !== was.repeat ? true : until !== undefined;
    if (ofRepeats && was.repeat !== 'none' && which === 'one') throw new ToolError('How it repeats is not of one repeat alone: "later" or "all".');
    checked(next);
    if (to && by) said.push(`moved to ${when(to, today)}`);
    if (next.title !== was.title) said.push(`now ${quote(next.title)}`);
    if (next.start !== was.start || next.end !== was.end) said.push(time(next));
    if (next.location !== was.location) said.push(next.location ? `at ${line(next.location, 100)}` : 'no place');
    if (next.tagId !== was.tagId) said.push(next.tagId ? `tag ${tree.path.get(next.tagId)}` : 'no tag');
    if (next.role !== was.role) said.push(next.role && next.role !== 'none' ? ROLES[next.role] : 'no participation');
    if (last !== undefined) said.push(`until ${when(last, today)}`);
    if (ofRepeats) said.push(next.repeat === 'none' ? 'does not repeat any more' : `repeats ${next.repeat}${next.until ? ` until ${next.until}` : ''}`);
    if (!said.length) return;
    const save = was.repeat === 'none' ? [next] : splitChange<Own>(was, on, next, which as RepeatChoice, fresh).save;
    for (const s of save) parts.push({ kind: 'event', id: s.id, name: quote(s.title), before: s.id === was.id ? { ...was } : null, after: { ...s } });
    what.push(`Event ${quote(was.title)} (${when(on, today)}${which && was.repeat !== 'none' ? `, ${which === 'one' ? 'only this one' : which === 'later' ? 'this and the later ones' : 'all of them'}` : ''}): ${said.join('; ')}`);
  });
  return done(bento, parts, what);
}

// ---------- tags ----------

const COLOURS = ['red', 'coral', 'orange', 'amber', 'yellow', 'lime', 'green', 'mint', 'teal', 'sky', 'blue', 'indigo', 'violet', 'purple', 'pink', 'rose', 'sand', 'grey'] as const;
const TAG: Record<string, object> = {
  tag: TEXT('The tag to change, such as "Garden" or "Home › Garden". Leave it out for a new one.'),
  name: TEXT('Its new name; for a new tag, its name.'),
  under: TEXT('The tag it goes under; "none": a category of its own.'),
  colour: { type: 'string', enum: [...COLOURS, 'none'], description: 'none: the colour of the tag above it.' },
};

async function changeTags(bento: Bento, args: Args): Promise<Content[]> {
  const list = listOf(args, 'changes', TAG);
  const b = await boot(bento);
  type T = { id: string; name: string; parentId: string | null; color: string | null; sort: number };
  const was = new Map<string, T | null>((b.tags as T[]).map((t) => [t.id, { id: t.id, name: t.name, parentId: t.parentId, color: t.color ?? null, sort: t.sort }]));
  const now = new Map(was);
  const what: string[] = [];
  await each(list, (c) => {
    // (A tag of an earlier change of this call counts already.)
    const tree = tagsOf(bento, { ...b, tags: [...now.values()].filter((t): t is T => !!t) });
    const name = words(c, 'name', 60)?.replace(/\s+/g, ' ').trim();
    const under = tagOf(tree, c, 'under');
    const colour = oneOf(c, 'colour', [...COLOURS, 'none']);
    const last = (parentId: string | null) => [...now.values()].reduce((m, t) => (t && t.parentId === parentId ? Math.max(m, t.sort) : m), 0) + 1;
    if (!has(c, 'tag')) {
      if (!name) throw new ToolError('A new tag needs its "name".');
      const parentId = under ?? null;
      if ([...now.values()].some((t) => t && t.parentId === parentId && t.name.toLowerCase() === name.toLowerCase())) throw new ToolError(`There is a tag ${quote(name)} there already.`);
      const taken = new Set([...now.values()].filter((t) => t && !t.parentId).map((t) => t!.color));
      const t: T = { id: fresh(), name, parentId, color: colour && colour !== 'none' ? colour : parentId ? null : (COLOURS.find((x) => !taken.has(x)) ?? 'grey'), sort: last(parentId) };
      now.set(t.id, t);
      what.push(`New tag ${quote(name)}${parentId ? ` under ${tree.path.get(parentId)}` : ', a category'}`);
      return;
    }
    const id = tagOf(tree, c);
    if (!id) throw new ToolError('Which "tag"?');
    const old = now.get(id)!;
    const next = { ...old };
    const said: string[] = [];
    if (name && name !== old.name) {
      next.name = name;
      said.push(`now ${quote(name)}`);
    }
    if (under !== undefined && under !== old.parentId) {
      for (let p: string | null = under, n = 0; p && n < 64; p = now.get(p)?.parentId ?? null, n++) if (p === id) throw new ToolError(`${tree.path.get(id)} cannot go under itself.`);
      Object.assign(next, { parentId: under, sort: last(under) });
      said.push(under ? `under ${tree.path.get(under)}` : 'a category');
    }
    if (colour !== undefined && (colour === 'none' ? null : colour) !== old.color) {
      next.color = colour === 'none' ? null : colour;
      said.push(colour === 'none' ? 'the colour of the tag above it' : colour);
    }
    if (!said.length) return;
    now.set(id, next);
    what.push(`Tag ${tree.path.get(id)}: ${said.join('; ')}`);
  });
  return done(bento, partsOf('tag', was, now, (t: T) => quote(t.name)), what);
}

// ---------- routines ----------

const CADENCE = { daily: 'day', weekly: 'week', monthly: 'month' } as const;
const MOST_TIMES = { day: 1, week: 6, month: 10 } as const;
const MARKS = ['nothing', 'done', 'rest'] as const;
const ROUTINE: Record<string, object> = {
  routine: TEXT('The routine to tick or to change: its name. Leave it out for a new one.'),
  mark: { type: 'string', enum: MARKS, description: 'What it was on that day: done, a rest day (only of a daily one), or nothing.' },
  day: DATE('The day of the mark (none: today)'),
  name: TEXT('Its new name; for a new routine, its name.'),
  how_often: { type: 'string', enum: Object.keys(CADENCE) },
  times: { type: 'integer', minimum: 1, maximum: 10, description: 'How many times a week (up to 6) or a month (up to 10).' },
};

async function routinesOf(bento: Bento): Promise<Data> {
  const got = await get<{ routines: Routine[]; days: Record<string, { done: string[]; rest: string[] }>; target: number }>(bento, '/api/routines');
  return { routines: got.routines, target: got.target, marks: new Map(Object.entries(got.days).map(([id, d]) => [id, new Map([...d.done.map((x) => [x, 1] as const), ...d.rest.map((x) => [x, 2] as const)])])) };
}
function findRoutine(list: Routine[], said: string): Routine {
  const hit = pick(list, said, (r) => r.name, (r) => r.id, (r) => quote(r.name));
  if (!hit) throw new ToolError(`There is no routine ${quote(said)}. ${list.length ? `There are: ${list.map((r) => quote(r.name)).join(', ')}.` : 'There are none.'}`);
  return hit;
}

async function changeRoutines(bento: Bento, args: Args): Promise<Content[]> {
  const list = listOf(args, 'changes', ROUTINE);
  const { today } = bento;
  const data = await routinesOf(bento);
  const was = new Map<string, Routine | null>(data.routines.map((r) => [r.id, r]));
  const now = new Map(was);
  const marks = new Map<string, Part>();
  const what: string[] = [];
  await each(list, (c) => {
    const there = [...now.values()].filter((r): r is Routine => !!r && !(r.until && r.until <= today));
    const name = words(c, 'name', 120)?.replace(/\s+/g, ' ').trim();
    const often = oneOf(c, 'how_often', Object.keys(CADENCE) as (keyof typeof CADENCE)[]);
    const mark = oneOf(c, 'mark', MARKS);
    const on = day(c, 'day') ?? today;
    if (on > today) throw new ToolError('That day has not come yet.');
    const timesOf = (cadence: Routine['cadence'], other: number) => {
      const n = c.times ?? other;
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MOST_TIMES[cadence]) throw new ToolError(`"times" is 1 to ${MOST_TIMES[cadence]} for a ${cadence === 'day' ? 'daily' : cadence === 'week' ? 'weekly' : 'monthly'} routine.`);
      return n;
    };
    const lastSort = (cadence: Routine['cadence']) => there.reduce((m, r) => (r.cadence === cadence ? Math.max(m, r.sort) : m), 0) + 1;
    let r: Routine;
    if (!has(c, 'routine')) {
      if (!name) throw new ToolError('A new routine needs its "name"; to tick one, say which with "routine".');
      const cadence = CADENCE[often ?? 'daily'];
      r = { id: fresh(), name, cadence, times: timesOf(cadence, 1), sort: lastSort(cadence), first: today, until: null };
      now.set(r.id, r);
      what.push(`New ${often ?? 'daily'} routine ${quote(name)}${cadence === 'day' ? '' : `, ${r.times} times a ${cadence}`}`);
    } else {
      r = findRoutine(there, words(c, 'routine', 200)!);
      const next = { ...r };
      const said: string[] = [];
      if (name && name !== r.name) {
        next.name = name;
        said.push(`now ${quote(name)}`);
      }
      const cadence = often ? CADENCE[often] : r.cadence;
      // One that becomes daily counts as daily from today on: the days before are not missed ones.
      if (cadence !== r.cadence) Object.assign(next, { cadence, sort: lastSort(cadence), first: cadence === 'day' ? today : r.first });
      next.times = timesOf(cadence, Math.min(r.times, MOST_TIMES[cadence]));
      if (cadence !== r.cadence || next.times !== r.times) said.push(cadence === 'day' ? 'every day' : `${next.times} times a ${cadence}`);
      if (said.length) {
        now.set(r.id, next);
        what.push(`Routine ${quote(r.name)}: ${said.join('; ')}`);
      }
      r = next;
    }
    if (!mark) return;
    if (mark === 'rest' && r.cadence !== 'day') throw new ToolError('Only a daily routine has rest days.');
    const before = marksOf(data, r.id).get(on) ?? 0;
    const after = MARKS.indexOf(mark);
    if (before === after) return void marks.delete(`${r.id}:${on}`);
    marks.set(`${r.id}:${on}`, { kind: 'mark', id: r.id, name: `${quote(r.name)} on ${on}`, day: on, before, after });
    what.push(`Routine ${quote(r.name)} on ${when(on, today)}: ${mark === 'rest' ? 'a rest day' : mark === 'done' ? 'done' : 'not done'}`);
  });
  return done(bento, [...partsOf('routine', was, now, (r: Routine) => quote(r.name)), ...marks.values()], what);
}

// ---------- delete ----------

const KINDS: { kind: string; plugin: string }[] = [
  { kind: 'task', plugin: 'notes' },
  { kind: 'weekly note', plugin: 'notes' },
  { kind: 'event', plugin: 'calendar' },
  { kind: 'meeting note', plugin: 'meetings' },
  { kind: 'achievement', plugin: 'achievements' },
  { kind: 'tag', plugin: 'tags' },
  { kind: 'routine', plugin: 'consistency' },
];

async function deleteThings(bento: Bento, kinds: string[], fields: Record<string, object>, args: Args): Promise<Content[]> {
  const list = listOf(args, 'things', fields);
  const { today } = bento;
  const parts: Part[] = [];
  const what: string[] = [];
  const tasks = new Tasks(bento);
  const weeks = new Map<string, { body: string; cards: Card[]; next: Card[] }>();
  const gone = new Set<string>();
  const once = (id: string, name: string) => {
    if (gone.has(id)) throw new ToolError(`${name} is there twice.`);
    gone.add(id);
  };
  await each(list, async (c) => {
    const kind = oneOf(c, 'kind', kinds);
    if (!kind) throw new ToolError(`"kind" is one of: ${kinds.join(', ')}.`);
    const name = words(c, 'name', 2000);
    if (!name) throw new ToolError('It needs a "name".');
    const on = day(c, 'day');
    if (kind === 'task') {
      const t = await tasks.find(c, 'name');
      const kids = tasks.items.filter((i) => i.parentId === t.id);
      const s = settle(tasks.items.filter((i) => i.id !== t.id && i.parentId !== t.id), [t.parentId]);
      tasks.items = prune(s.list, [t.parentId]).list;
      what.push(`Deleted task ${quote(t.text)} of ${when(t.day, today)}${kids.length ? ` with its ${kids.length} sub-tasks` : ''}`);
    } else if (kind === 'weekly note') {
      const monday = mondayOf(on ?? today);
      let w = weeks.get(monday);
      if (!w) {
        const got = await weekOf(bento, monday);
        weeks.set(monday, (w = { ...got, next: got.cards }));
      }
      const card = findCard(w.next, name, monday);
      w.next = w.next.filter((x) => x.id !== card.id);
      what.push(`Deleted note ${quote(cardName(card))} of week ${weekNumber(monday)}`);
    } else if (kind === 'event') {
      if (!on) throw new ToolError('Which day is the event on? Give its "day".');
      const e = await findEvent(bento, await boot(bento), c, 'name', on);
      if (e.calendar) throw new ToolError(`${quote(e.title)} is of the Google calendar "${e.calendar}": Bento only reads it.`);
      once(e.id, quote(e.title));
      const was = plainEvent(e);
      const which = oneOf(c, 'which', WHICH);
      if (was.repeat !== 'none' && !which) throw new ToolError(`${quote(e.title)} repeats (${was.repeat}). Say with "which": one (only ${when(on, today)}), later (this and the later ones) or all.`);
      const left = was.repeat === 'none' ? null : splitDelete<Own>(was, on, which as RepeatChoice);
      parts.push({ kind: 'event', id: was.id, name: quote(was.title), before: { ...was }, after: left && { ...left } });
      what.push(`Deleted event ${quote(was.title)} (${when(on, today)}${was.repeat === 'none' ? '' : `, ${which === 'one' ? 'only this one' : which === 'later' ? 'this and the later ones' : 'all of them'}`})`);
    } else if (kind === 'meeting note' || kind === 'achievement') {
      const n = findNote(await notesOf(bento, kind === 'achievement' ? 'achievement' : 'meeting'), c, 'name', today);
      once(n.id, quote(noteName(n)));
      parts.push({ kind: 'note', id: n.id, name: quote(noteName(n)), before: { ...n }, after: null });
      what.push(`Deleted ${kind} ${quote(noteName(n))} of ${n.day}`);
    } else if (kind === 'tag') {
      const b = await boot(bento);
      const tree = tagsOf(bento, b);
      const id = tagOf(tree, c, 'name');
      if (!id) throw new ToolError('Which tag?');
      if (parts.some((p) => p.kind === 'tagGone')) throw new ToolError('One tag at a time.');
      const t = b.tags.find((x) => x.id === id) as { name: string; parentId: string | null; color?: string | null; sort?: number };
      const { had, n } = await get<{ had: Record<string, string[]>; n: number }>(bento, `/api/tags/${id}/had`);
      parts.push({ kind: 'tagGone', id, name: quote(t.name), before: { name: t.name, parentId: t.parentId, color: t.color ?? null, sort: t.sort ?? 0 }, had });
      what.push(`Deleted tag ${tree.path.get(id)}: ${n ? `${n} things that had it ${t.parentId ? `have ${tree.path.get(t.parentId)}` : 'have no tag'} now` : 'nothing had it'}`);
    } else {
      const r = findRoutine((await routinesOf(bento)).routines.filter((x) => !(x.until && x.until <= today)), name);
      once(r.id, quote(r.name));
      // (The days before keep what was done then.)
      parts.push({ kind: 'routine', id: r.id, name: quote(r.name), before: { ...r }, after: { ...r, until: today } });
      what.push(`Deleted routine ${quote(r.name)}`);
    }
  });
  for (const [monday, w] of weeks) parts.push({ kind: 'week', id: monday, name: `the notes of week ${weekNumber(monday)}`, before: w.body, after: saved(w.next) });
  return done(bento, [...tasks.parts(), ...parts], what);
}

// ---------- the list ----------

/** The tools that change something, for the plugins the person lets agents change. */
export function changeTools(bento: Bento): Tool[] {
  const may = (p: string) => bento.changes.includes(p);
  const out: Tool[] = [];
  const add = (name: string, title: string, description: string, field: string, properties: Record<string, object>, run: Tool['run'], more: Partial<Tool> = {}, top: Record<string, object> = {}, required: string[] = []) =>
    out.push({
      name,
      title,
      description,
      input: { type: 'object', properties: { ...top, [field]: { type: 'array', minItems: 1, maxItems: MOST, items: { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false } } }, required: [field], additionalProperties: false },
      reads: false,
      run,
      ...more,
    });
  if (may('notes')) {
    add('change_tasks', 'Change tasks', 'Adds tasks, and changes, ticks, drops, moves, tags or repeats them. Put all changes that belong together into one call: they are saved together.', 'changes', TASK, (a) => changeTasks(bento, a));
    add('change_weekly_notes', 'Change the weekly notes', 'Adds cards to the notes of a week, and changes them.', 'changes', NOTE, (a) => changeWeek(bento, a), {}, { day: DATE('Any day of the week (none: this week)') });
  }
  if (may('calendar')) add('change_events', 'Change events', 'Adds events to the calendar of Bento, and changes or moves them. Of a Google event only the tag and the participation.', 'changes', EVENT, (a) => changeEvents(bento, a));
  const kinds = [...(may('meetings') ? ['meetings'] : []), ...(may('achievements') ? ['achievements'] : [])];
  if (kinds.length) add('change_notes', `Change ${kinds.map((k) => (k === 'meetings' ? 'meeting notes' : k)).join(' and ')}`, `Adds ${kinds.map((k) => (k === 'meetings' ? 'meeting notes' : k)).join(' and ')}, and changes them.`, 'changes', RECORD(kinds), (a) => changeNotes(bento, kinds, a), {}, {}, ['kind']);
  if (may('tags')) add('change_tags', 'Change tags', 'Adds tags, and renames, colours or moves them.', 'changes', TAG, (a) => changeTags(bento, a));
  if (may('consistency')) add('change_routines', 'Change routines', 'Ticks routines, on any day that has come, adds them and changes them.', 'changes', ROUTINE, (a) => changeRoutines(bento, a));
  const gone = KINDS.filter((k) => may(k.plugin)).map((k) => k.kind);
  if (gone.length) {
    const fields: Record<string, object> = {
      kind: { type: 'string', enum: gone },
      name: TEXT('Its text, title or name, or a part that only it has.'),
      day: DATE('The day it is on (a weekly note: any day of its week)'),
      ...(gone.includes('event') ? { which: EVENT.which } : {}),
    };
    add('delete_things', 'Delete', 'Deletes things. Say to the person what will go before you do it. undo_changes brings them back.', 'things', fields, (a) => deleteThings(bento, gone, fields, a), { deletes: true }, {}, ['kind', 'name']);
  }
  if (out.length) {
    out.push({
      name: 'undo_changes',
      title: 'Undo',
      description: 'Takes back what an agent changed: the last change, or the one with this id (read_changes). What the person changed since stays.',
      input: { type: 'object', properties: { change: TEXT('Its id.') }, additionalProperties: false },
      reads: false,
      run: async (a) => {
        const got = await bento.writer.undo(words(a, 'change', 40)?.trim(), bento.changes);
        if (!got) throw new ToolError(has(a, 'change') ? 'There is no such change that agents may take back: read_changes has them.' : 'There is nothing to undo.');
        return [{ type: 'text', text: [`Undone: change ${got.change.id}`, got.change.what, ...(got.left.length ? ['', `Changed since, and left as they are: ${got.left.join(', ')}.`] : [])].join('\n') }];
      },
    });
  }
  return out;
}
