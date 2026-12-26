/* What an agent can read (agents.ts: which of it, and when). An agent asks the same routes as the
 * page, without the key of any PIN lock: it gets what the page gets while everything is locked.
 *
 * What a tool answers is text for reading, not JSON: names in the place of ids, and an id only where
 * the agent needs it for its next question. */

import ICAL from 'ical.js';
import { addDays, DAY_NAMES, daysBetween, fmtTime, fromIso, mondayOf, monthName, weekdayOf, weekLabel, weekNumber } from '../shared/dates';
import { eventsOn, type Occurs } from '../shared/events';
import { hm, km, one, READINGS, words, type Reading } from '../shared/fitness';
import { clockOf, deviceClock, feedEvents, near, parseFeed } from '../shared/ical';
import { toMarkdown } from '../shared/noteText';
import { doneIn, marksOf, periodOf, summary, type Data, type Routine } from '../shared/routines';
import type { Activity, Curves, Parts } from './garmin';
import { type Content, type Tool, ToolError } from './mcp';

/** What was found (worker/index.ts: searchAll). */
export interface Found {
  kind: 'task' | 'event' | 'meeting' | 'achievement' | 'week' | 'canvas';
  day: string;
  title: string;
  body: string;
  state?: string;
  tagId?: string | null;
  repeat?: string;
}

export interface Bento {
  /** Asks a route, as the page does. */
  ask(path: string): Promise<Response>;
  search(text: string, kinds: Found['kind'][], from: string, to: string): Promise<Found[]>;
  /** The date and the time zone of the person (null: not known, the clock of the server counts). */
  today: string;
  zone: string | null;
  /** The person lets agents read this plugin, and it is on. */
  may(plugin: string): boolean;
}

interface Tag { id: string; name: string; parentId: string | null }
interface Item { id: string; day: string; text: string; state: string; parentId: string | null; sort: number; tagId: string | null }
interface Event extends Occurs { id: string; end: number | null; location: string; tagId: string | null; role?: string | null; uid?: string; calendar?: string }
interface Note { id: string; day: string; title: string; body: string; tagId: string | null; eventId: string | null; start: number | null }
interface Board { id: string; name: string; groupId: string | null; tagId: string | null; locked: boolean; changedAt: string }
interface Canvases { boards: Board[]; groups: { id: string; name: string }[]; tray: { id: string; kind: string; asset?: string; w?: number; h?: number; text?: string; url?: string; title?: string }[] }
/** What the tools need of a thing on a canvas (src/plugins/canvas/model.ts). */
interface Thing {
  id: string;
  type: string;
  x: number;
  y: number;
  w: number;
  h: number;
  frame?: string;
  name?: string;
  text?: string;
  size?: number;
  color?: string;
  kind?: string;
  url?: string;
  title?: string;
  a?: { bind?: string };
  b?: { bind?: string };
  head?: string;
  asset?: string;
  nw?: number;
  nh?: number;
  crop?: { x: number; y: number; w: number; h: number };
  flipX?: boolean;
  flipY?: boolean;
  gray?: boolean;
}
interface Boot { tags: Tag[]; calendars: { id: string; name: string; tagId: string | null }[]; eventTags: Record<string, string>; eventRoles: Record<string, string> }
/** A block of a card of the weekly notes, or a thing of the canvas they were before. */
interface Block { type?: string; html?: string; asset?: string; nw?: number; nh?: number }

// ---------- small things ----------

const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
/** "Monday 21 December", with the year when it is not the one of `near`. */
const sayDay = (day: string, near?: string) => `${DAY_NAMES[weekdayOf(day)]} ${fromIso(day).getDate()} ${monthName(day)}${near && near.slice(0, 4) === day.slice(0, 4) ? '' : ` ${day.slice(0, 4)}`}`;
const line = (text: unknown, most = 300) => {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > most ? `${s.slice(0, most)}…` : s;
};
const many = (n: number, word: string, more = `${word}s`) => `${n} ${n === 1 ? word : more}`;
const say = (lines: string[]): Content[] => [{ type: 'text', text: lines.join('\n') }];

function dayArg(args: Record<string, unknown>, name: string, other: string): string {
  const v = args[name];
  if (v === undefined) return other;
  if (!isDay(v)) throw new ToolError(`"${name}" must be a date such as 2026-06-03.`);
  return v;
}
function span(args: Record<string, unknown>, from: string, to: string, most: number): [string, string] {
  const b = dayArg(args, 'to', args.from !== undefined && args.to === undefined && (args.from as string) > to ? String(args.from) : to);
  const a = dayArg(args, 'from', from < b ? from : b);
  if (a > b) throw new ToolError('"from" must not be after "to".');
  if (daysBetween(a, b) >= most) throw new ToolError(`At most ${most} days in one answer: from ${a} that is up to ${addDays(a, most - 1)}.`);
  return [a, b];
}

async function get<T>(bento: Bento, path: string): Promise<T> {
  const res = await bento.ask(path);
  if (!res.ok) throw new Error(`${path.split('?')[0]} answered ${res.status}`);
  return (await res.json()) as T;
}

function base64(bytes: Uint8Array): string {
  const own = (bytes as unknown as { toBase64?: () => string }).toBase64;
  if (own) return own.call(bytes);
  let out = '';
  // (In parts of a length that three divides, so they can stand one after the other.)
  for (let i = 0; i < bytes.length; i += 24_573) out += btoa(String.fromCharCode(...bytes.subarray(i, i + 24_573)));
  return out;
}

// ---------- tags ----------

interface Tree {
  /** Each with the names above it: "Home › Garden". */
  path: Map<string, string>;
  /** As the person ordered them. */
  order: string[];
  tags: Tag[];
}

function treeOf(tags: Tag[]): Tree {
  const order: string[] = [];
  const path = new Map<string, string>();
  const walk = (t: Tag, above: string) => {
    if (path.has(t.id)) return;
    order.push(t.id);
    path.set(t.id, above ? `${above} › ${line(t.name, 80)}` : line(t.name, 80));
    for (const kid of tags.filter((k) => k.parentId === t.id)) walk(kid, path.get(t.id)!);
  };
  for (const t of tags.filter((k) => !k.parentId)) walk(t, '');
  return { path, order, tags };
}
const boot = (bento: Bento) => get<Boot>(bento, '/api/boot');
const tagsOf = (bento: Bento, b: Boot): Tree => treeOf(bento.may('tags') ? b.tags : []);
const tagged = (tree: Tree, id: string | null | undefined) => (id && tree.path.has(id) ? ` — ${tree.path.get(id)}` : '');

/** The tag an agent means, with all the tags under it. */
function tagArg(tree: Tree, said: unknown): Set<string> | null {
  if (said === undefined) return null;
  if (typeof said !== 'string' || !said.trim()) throw new ToolError('"tag" is the name of a tag, such as "Garden" or "Home › Garden".');
  const low = said.trim().toLowerCase().replace(/\s*[>›/]\s*/g, ' › ');
  const all = [...tree.path];
  const hit = [all.filter(([, p]) => p.toLowerCase() === low), all.filter(([, p]) => p.toLowerCase().endsWith(` › ${low}`)), all.filter(([, p]) => p.toLowerCase().includes(low))].find((l) => l.length) ?? [];
  if (hit.length !== 1 && !hit.every(([, p]) => p.startsWith(hit[0][1]))) throw new ToolError(`More than one tag fits "${line(said, 80)}": ${hit.map(([, p]) => p).join(', ')}.`);
  if (!hit.length) throw new ToolError(`There is no tag "${line(said, 80)}". There are: ${all.map(([, p]) => p).join(', ')}.`);
  const ids = new Set([hit[0][0]]);
  for (const id of tree.order) if (ids.has(tree.tags.find((t) => t.id === id)?.parentId ?? '')) ids.add(id);
  return ids;
}

// ---------- tasks ----------

const BOX: Record<string, string> = { open: '[ ]', done: '[x]', dropped: '[dropped]' };

/** The tasks of a day in the order of the page: by category, then as they were put. */
function tasksOn(items: Item[], day: string, tree: Tree): string[] {
  const tops = tree.tags.filter((t) => !t.parentId).map((t) => line(t.name, 80));
  const place = (i: Item) => {
    const n = tops.indexOf((tree.path.get(i.tagId ?? '') ?? '').split(' › ')[0]);
    return n < 0 ? Infinity : n;
  };
  const here = items.filter((i) => i.day === day);
  const row = (i: Item, deep: string) => `${deep}- ${BOX[i.state] ?? ''} ${line(i.text)}${tagged(tree, i.tagId)}`;
  return here
    .filter((i) => !i.parentId || !here.some((p) => p.id === i.parentId))
    .sort((a, b) => (place(a) === place(b) ? a.sort - b.sort : place(a) - place(b)))
    .flatMap((i) => [row(i, ''), ...here.filter((k) => k.parentId === i.id).sort((a, b) => a.sort - b.sort).map((k) => row(k, '  '))]);
}

// ---------- events ----------

const ROLES: Record<string, string> = { host: 'hosting', active: 'taking part', passive: 'only listening', ignore: 'need not be there' };

/** The own events and the ones of the linked Google calendars on these days, and what went wrong. */
async function eventsOf(bento: Bento, b: Boot, from: string, to: string): Promise<{ events: Event[]; wrong: string[] }> {
  const { events } = await get<{ events: Event[] }>(bento, `/api/events?from=${from}&to=${to}`);
  const wrong: string[] = [];
  const clock = (bento.zone && clockOf(bento.zone)) || deviceClock;
  const theirs = await Promise.all(
    b.calendars.map(async (link) => {
      const name = line(link.name, 80);
      try {
        const res = await bento.ask(`/api/calendars/${link.id}/feed`);
        if (!res.ok) throw new Error(((await res.json()) as { error?: string }).error ?? 'could not be read');
        return feedEvents(parseFeed(ICAL, near(await res.text(), from, to)), from, to, clock).map(
          (e): Event => ({ ...e, id: e.key, tagId: b.eventTags[e.uid] ?? link.tagId, role: b.eventRoles[e.uid] ?? null, repeat: 'none', until: null, calendar: name }),
        );
      } catch (err) {
        wrong.push(`The Google calendar "${name}" is missing here: ${err instanceof Error ? line(err.message, 200) : 'it could not be read'}.`);
        return [];
      }
    }),
  );
  return { events: [...events, ...theirs.flat()], wrong };
}

function eventRow(e: Event, tree: Tree, noted: Set<string>, day: string): string {
  const time = e.start === null ? 'All day' : `${fmtTime(e.start)}–${e.end === 1440 ? '24:00' : fmtTime(e.end ?? e.start)}`;
  const about = [
    e.role && ROLES[e.role],
    e.location && `at ${line(e.location, 200)}`,
    e.repeat !== 'none' && `repeats ${e.repeat === 'weekdays' ? 'on weekdays' : e.repeat}`,
    noted.has(`${e.uid ?? e.id}|${day}`) && 'has meeting notes',
    e.calendar && `from the Google calendar "${e.calendar}"`,
  ].filter(Boolean);
  return `- ${time} ${line(e.title)}${tagged(tree, e.tagId)}${about.length ? ` (${about.join('; ')})` : ''}`;
}

/** Which meetings have notes: the event and the day. */
async function notedOf(bento: Bento): Promise<Set<string>> {
  if (!bento.may('meetings')) return new Set();
  const { notes } = await get<{ notes: Note[] }>(bento, '/api/notes?kind=meeting');
  return new Set(notes.filter((n) => n.eventId).map((n) => `${n.eventId}|${n.day}`));
}

// ---------- the weekly notes ----------

interface Card { title: string; tint: string | null; text: string; pictures: { asset: string; about: string }[] }

/** The cards of a saved week; the texts and pictures of the canvas a week was before cards. */
function cardsOf(body: string): Card[] {
  const pictures = (list: Block[]) => list.filter((b) => b.type === 'image' && b.asset).map((b) => ({ asset: b.asset!, about: `${b.nw} × ${b.nh} px` }));
  try {
    const doc = JSON.parse(body) as { v?: number; cards?: { title?: string; tint?: string | null; blocks?: Block[] }[]; els?: Block[] };
    if (Array.isArray(doc.cards)) {
      return doc.cards.map((c) => {
        const blocks = Array.isArray(c.blocks) ? c.blocks : [];
        const sketches = blocks.filter((b) => b.type === 'sketch').length;
        const text = [...blocks.filter((b) => b.type === 'text').map((b) => toMarkdown(b.html ?? '')), sketches ? `(${many(sketches, 'sketch', 'sketches')}, not readable as text)` : ''].filter(Boolean).join('\n');
        return { title: line(c.title, 200), tint: c.tint ?? null, text, pictures: pictures(blocks) };
      });
    }
    if (Array.isArray(doc.els)) return [{ title: '', tint: null, text: doc.els.filter((e) => e.type === 'text').map((e) => toMarkdown(e.html ?? '')).join('\n\n'), pictures: pictures(doc.els) }];
  } catch {
    /* plain text of the first version */
  }
  return body.trim() ? [{ title: '', tint: null, text: body.trim(), pictures: [] }] : [];
}

// ---------- canvases ----------

/** The canvas an agent means: its name, or a part of it that only one has. */
function boardArg(boards: Board[], said: unknown): Board {
  if (typeof said !== 'string') throw new ToolError('Give the name of a canvas.');
  const low = said.trim().toLowerCase();
  const hit = [(b: Board) => b.id === said, (b: Board) => b.name.trim().toLowerCase() === low, (b: Board) => b.name.toLowerCase().includes(low)].map((f) => boards.filter(f)).find((l) => l.length) ?? [];
  if (low && hit.length === 1) return hit[0];
  const names = (hit.length ? hit : boards).slice(0, 40).map((b) => `"${line(b.name, 120)}"${hit.length ? ` (id ${b.id}, changed ${b.changedAt.slice(0, 10)})` : ''}`);
  throw new ToolError(hit.length ? `More than one canvas fits "${line(said, 100)}": ${names.join(', ')}. Give the id of one.` : names.length ? `There is no canvas "${line(said, 100)}". There are: ${names.join(', ')}.` : 'There are no canvases yet.');
}

async function thingsOf(bento: Bento, board: Board): Promise<Thing[]> {
  const res = await bento.ask(`/api/canvas/boards/${board.id}`);
  if (res.status === 423) throw new ToolError(`The canvas "${line(board.name, 120)}" is locked with a PIN. Agents cannot open it; tell the person.`);
  if (!res.ok) throw new Error(`a canvas answered ${res.status}`);
  return ((await res.json()) as { items: Thing[] }).items;
}

/** As one reads: row by row. What begins in the upper half of the first one of a row is in it. */
function asRead(list: Thing[]): Thing[] {
  const rows: Thing[][] = [];
  for (const t of [...list].sort((a, b) => a.y - b.y)) {
    const row = rows.at(-1);
    if (row && t.y < row[0].y + row[0].h / 2) row.push(t);
    else rows.push([t]);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x));
}

const pictureAbout = (i: Thing) =>
  [
    `${i.nw} × ${i.nh} px`,
    // What an agent gets is the whole picture as it is stored.
    i.crop && `the canvas shows only ${Math.round(i.crop.w)} × ${Math.round(i.crop.h)} px of it, from ${Math.round(i.crop.x)}, ${Math.round(i.crop.y)}`,
    (i.flipX || i.flipY) && 'mirrored on the canvas',
    i.gray && 'grey on the canvas',
  ].filter(Boolean).join(', ');

/** How many pictures one answer has: a picture costs an agent about as much as a page of text. */
const SIZES = { small: { end: '-s', most: 12 }, normal: { end: '-m', most: 4 }, full: { end: '', most: 1 } } as const;
type Size = keyof typeof SIZES;

// ---------- the tools ----------

const DATE = (what: string) => ({ type: 'string', description: `${what}, as YYYY-MM-DD.` });
type Make = (bento: Bento) => Tool | null;
const tool = (name: string, title: string, description: string, properties: Record<string, object>, required: string[], run: Tool['run']): Tool => ({ name, title, description, input: { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false }, reads: true, run });

const overview: Make = (bento) =>
  tool('read_overview', 'Overview', 'What is in Bento: the tasks and meetings of today, how the week stands, the tags, and the canvases with their names. Start here.', {}, [], async () => {
    const { today, may } = bento;
    const b = await boot(bento);
    const tree = tagsOf(bento, b);
    const out = [`# Bento on ${sayDay(today)}, week ${weekNumber(today)}`];
    if (may('notes')) {
      const monday = mondayOf(today);
      const { items } = await get<{ items: Item[] }>(bento, `/api/week?start=${monday}`);
      const list = tasksOn(items, today, tree);
      out.push('', '## Tasks of today', ...(list.length ? list : ['None.']), '', '## Tasks of this week');
      for (let n = 0; n < 7; n++) {
        const day = addDays(monday, n);
        const of = items.filter((i) => i.day === day);
        const count = (state: string) => of.filter((i) => i.state === state).length;
        out.push(`- ${sayDay(day, today)}: ${of.length ? [`${count('open')} open`, `${count('done')} done`, ...(count('dropped') ? [`${count('dropped')} dropped`] : [])].join(', ') : 'none'}${day === today ? ' (today)' : ''}`);
      }
    }
    if (may('calendar')) {
      const [{ events, wrong }, noted] = await Promise.all([eventsOf(bento, b, today, today), notedOf(bento)]);
      const list = eventsOn(events, today).map((e) => eventRow(e, tree, noted, today));
      out.push('', '## Meetings of today', ...(list.length ? list : ['None.']), ...wrong);
    }
    if (may('tags')) {
      const under = (t: Tag): string => {
        const kids = b.tags.filter((k) => k.parentId === t.id);
        return line(t.name, 80) + (kids.length ? ` (${kids.map(under).join(', ')})` : '');
      };
      const tops = b.tags.filter((t) => !t.parentId).map((t) => `- ${under(t)}`);
      out.push('', '## Tags', ...(tops.length ? tops : ['None.']));
    }
    if (may('canvas')) {
      const { boards, groups, tray } = await get<Canvases>(bento, '/api/canvas');
      out.push('', '## Canvases, the last changed first', ...boards.map((c) => boardRow(c, groups, tree)));
      if (!boards.length) out.push('None.');
      out.push('', `The tray (things without a canvas): ${tray.length ? `${many(tray.length, 'thing')}, ${many(tray.filter((t) => t.kind === 'image').length, 'picture')}` : 'empty'}.`);
    }
    return say(out);
  });

function boardRow(b: Board, groups: { id: string; name: string }[], tree: Tree): string {
  const group = groups.find((g) => g.id === b.groupId);
  const about = [group && `group ${line(group.name, 80)}`, b.tagId && tree.path.has(b.tagId) && `tag ${tree.path.get(b.tagId)}`, b.locked ? 'locked' : `changed ${b.changedAt.slice(0, 10)}`].filter(Boolean);
  return `- "${line(b.name, 120)}" (${about.join('; ')})`;
}

const week: Make = (bento) => {
  const { may, today } = bento;
  if (!may('notes')) return null;
  return tool('read_week', 'A week', `The tasks${may('calendar') ? ' and meetings' : ''} of each day of a week, and its weekly notes.`, { day: DATE('Any day of the week (none: this week)') }, [], async (args) => {
    const day = dayArg(args, 'day', today);
    const monday = mondayOf(day);
    const sunday = addDays(monday, 6);
    const b = await boot(bento);
    const tree = tagsOf(bento, b);
    const [{ items, page }, cal, noted] = await Promise.all([
      get<{ items: Item[]; page: { body: string } }>(bento, `/api/week?start=${monday}`),
      may('calendar') ? eventsOf(bento, b, monday, sunday) : { events: [], wrong: [] },
      may('calendar') ? notedOf(bento) : new Set<string>(),
    ]);
    const out = [`# Week ${weekNumber(monday)}, ${weekLabel(monday)}`];
    for (let n = 0; n < 7; n++) {
      const d = addDays(monday, n);
      const tasks = tasksOn(items, d, tree);
      const meetings = eventsOn(cal.events, d).map((e) => eventRow(e, tree, noted, d));
      out.push('', `## ${sayDay(d, monday)}${d === today ? ' (today)' : ''}`, ...(tasks.length ? ['Tasks:', ...tasks] : []), ...(meetings.length ? ['Meetings:', ...meetings] : []));
      if (!tasks.length && !meetings.length) out.push('Nothing.');
    }
    if (cal.wrong.length) out.push('', ...cal.wrong);
    const cards = cardsOf(page.body);
    out.push('', '# Weekly notes');
    for (const c of cards) out.push('', `## ${c.title || '(no title)'}${c.tint ? ` (${c.tint})` : ''}`, ...(c.text ? [c.text] : []), ...(c.pictures.length ? [`(${many(c.pictures.length, 'picture')}: read_pictures with "from": "${monday}")`] : []));
    if (!cards.length) out.push('None.');
    return say(out);
  });
};

const events: Make = (bento) =>
  bento.may('calendar')
    ? tool('read_events', 'Events', 'The meetings and events of some days, own ones and those of the linked Google calendars. At most 62 days.', { from: DATE('The first day (none: today)'), to: DATE('The last day (none: a week from the first)') }, [], async (args) => {
        const first = dayArg(args, 'from', bento.today);
        const [from, to] = span({ ...args, from: first }, first, addDays(first, 6), 62);
        const b = await boot(bento);
        const tree = tagsOf(bento, b);
        const [{ events: list, wrong }, noted] = await Promise.all([eventsOf(bento, b, from, to), notedOf(bento)]);
        const out: string[] = [];
        for (let d = from; d <= to; d = addDays(d, 1)) {
          const rows = eventsOn(list, d).map((e) => eventRow(e, tree, noted, d));
          if (rows.length) out.push('', `## ${sayDay(d, bento.today)}`, ...rows);
        }
        return say([`# Events from ${sayDay(from, bento.today)} to ${sayDay(to, bento.today)}`, ...(out.length ? out : ['None.']), ...(wrong.length ? ['', ...wrong] : [])]);
      })
    : null;

const notes: Make = (bento) => {
  const kinds = [...(bento.may('meetings') ? ['meetings'] : []), ...(bento.may('achievements') ? ['achievements'] : [])];
  if (!kinds.length) return null;
  const MOST = 25;
  return tool(
    'read_notes',
    kinds.map((k) => (k === 'meetings' ? 'Meeting notes' : 'Achievements')).join(' and '),
    `The ${kinds.map((k) => (k === 'meetings' ? 'notes of meetings' : 'achievements')).join(' or the ')}, the newest first. At most ${MOST} in one answer.`,
    { kind: { type: 'string', enum: kinds }, from: DATE('Only from this day on'), to: DATE('Only up to this day'), tag: { type: 'string', description: 'Only with this tag or one under it.' }, title: { type: 'string', description: 'Only where the title has these words.' } },
    ['kind'],
    async (args) => {
      if (!kinds.includes(args.kind as string)) throw new ToolError(`"kind" is ${kinds.join(' or ')}.`);
      const from = dayArg(args, 'from', '0000-01-01');
      const to = dayArg(args, 'to', '9999-12-31');
      const tree = tagsOf(bento, await boot(bento));
      const tag = tagArg(tree, args.tag);
      const title = typeof args.title === 'string' ? args.title.trim().toLowerCase() : '';
      const { notes: all } = await get<{ notes: Note[] }>(bento, `/api/notes?kind=${args.kind === 'meetings' ? 'meeting' : 'achievement'}`);
      const list = all.filter((n) => n.day >= from && n.day <= to && (!tag || (n.tagId && tag.has(n.tagId))) && (!title || n.title.toLowerCase().includes(title)));
      if (!list.length) return say([`No ${args.kind} there.`]);
      const shown = list.slice(0, MOST);
      const out = [`# ${args.kind === 'meetings' ? 'Meeting notes' : 'Achievements'}: ${shown.length === list.length ? list.length : `${shown.length} of ${list.length}`}`];
      for (const n of shown) {
        const head = `${n.day}${n.start === null ? '' : ` ${fmtTime(n.start)}`}${tagged(tree, n.tagId)}`;
        if (args.kind === 'meetings') out.push('', `## ${line(n.title) || '(no title)'}, ${head}`, ...n.body.split('\n').filter((l) => l.trim()).map((l) => `- ${l.trim()}`));
        else out.push('', `## ${head}`, n.body.trim() || line(n.title));
      }
      if (shown.length < list.length) out.push('', `${list.length - shown.length} older ones: ask again with "to": "${shown.at(-1)!.day}".`);
      return say(out);
    },
  );
};

const SEARCH: { kind: Found['kind']; plugin: string; name: string }[] = [
  { kind: 'task', plugin: 'notes', name: 'Tasks' },
  { kind: 'week', plugin: 'notes', name: 'Weekly notes' },
  { kind: 'event', plugin: 'calendar', name: 'Events' },
  { kind: 'meeting', plugin: 'meetings', name: 'Meeting notes' },
  { kind: 'achievement', plugin: 'achievements', name: 'Achievements' },
  { kind: 'canvas', plugin: 'canvas', name: 'Canvases' },
];

const search: Make = (bento) => {
  const kinds = SEARCH.filter((s) => bento.may(s.plugin));
  if (!kinds.length) return null;
  const MOST = 30;
  return tool(
    'read_search',
    'Search',
    `Finds a word or a phrase in ${kinds.map((k) => k.name.toLowerCase()).join(', ')}, of all time. (Not in Google calendars: read_events.)`,
    { text: { type: 'string', description: 'What to look for, exactly as it is written there. One word finds more than a sentence.' }, from: DATE('Only from this day on'), to: DATE('Only up to this day') },
    ['text'],
    async (args) => {
      const text = typeof args.text === 'string' ? args.text.trim() : '';
      if (text.length < 2 || text.length > 100) throw new ToolError('"text" has 2 to 100 letters.');
      const found = await bento.search(text, kinds.map((k) => k.kind), dayArg(args, 'from', '0000-01-01'), dayArg(args, 'to', '9999-12-31'));
      const tree = tagsOf(bento, await boot(bento));
      const low = text.toLowerCase();
      /** The words around what was found. */
      const around = (body: string) => {
        const flat = body.replace(/\s+/g, ' ').trim();
        const at = flat.toLowerCase().indexOf(low);
        const from = Math.max(0, at - 80);
        return at < 0 ? '' : `${from ? '…' : ''}${flat.slice(from, at + text.length + 120)}${at + text.length + 120 < flat.length ? '…' : ''}`;
      };
      const out: string[] = [];
      for (const { kind, name } of kinds) {
        const rows: string[] = [];
        for (const f of found.filter((x) => x.kind === kind)) {
          if (kind === 'task') rows.push(`- ${f.day} ${BOX[f.state ?? ''] ?? ''} ${line(f.title)}${tagged(tree, f.tagId)}`);
          else if (kind === 'event') rows.push(`- ${f.day}${f.repeat && f.repeat !== 'none' ? ` (first of a repeat: ${f.repeat})` : ''} ${line(f.title)}${tagged(tree, f.tagId)}${around(f.body) ? ` (at ${around(f.body)})` : ''}`);
          else if (kind === 'week') {
            for (const c of cardsOf(f.body)) if (`${c.title}\n${c.text}`.toLowerCase().includes(low)) rows.push(`- week of ${f.day}, "${c.title || '(no title)'}": ${around(c.text) || '(its title)'}`);
          } else if (kind === 'canvas') rows.push(`- "${line(f.title, 120)}"${around(f.body) ? `: ${around(f.body)}` : ''}`);
          else rows.push(`- ${f.day}${f.title ? ` ${line(f.title)}` : ''}${tagged(tree, f.tagId)}${around(f.body) ? `: ${around(f.body)}` : ''}`);
        }
        if (rows.length) out.push('', `## ${name}`, ...rows.slice(0, MOST), ...(rows.length > MOST ? [`(more: narrow it with "from" and "to")`] : []));
      }
      return say(out.length ? [`# "${line(text)}"`, ...out] : [`Nothing has "${line(text)}".`]);
    },
  );
};

const canvas: Make = (bento) =>
  bento.may('canvas')
    ? tool('read_canvas', 'A canvas', 'What is on a canvas, as an outline: its frames and what is in them, notes, texts, links, pictures and arrows. Use read_pictures to see the pictures.', { canvas: { type: 'string', description: 'Its name.' } }, ['canvas'], async (args) => {
        const { boards, groups } = await get<Canvases>(bento, '/api/canvas');
        const board = boardArg(boards, args.canvas);
        const things = await thingsOf(bento, board);
        const tree = tagsOf(bento, await boot(bento));
        const frames = asRead(things.filter((t) => t.type === 'frame'));
        const inFrame = (t: Thing) => frames.some((f) => f.id === t.frame);
        /** A text on one line; a new line in it is " / ". */
        const text = (t: Thing) => `"${line((t.text ?? '').trim().replace(/\s*\n\s*/g, ' / '), 1000)}"`;
        const row = (t: Thing): string | null => {
          if (t.type === 'sticky') return `- note (${t.color}): ${text(t)}`;
          if (t.type === 'text') return `- ${(t.size ?? 0) >= 36 ? 'heading' : 'text'}: ${text(t)}`;
          if (t.type === 'shape') return `- ${t.kind === 'ellipse' ? 'ellipse' : 'box'} (${t.color})${t.text?.trim() ? `: ${text(t)}` : ''}`;
          if (t.type === 'link') return `- link: ${line(t.title) || 'no title'} <${line(t.url, 2000)}>`;
          if (t.type === 'image') return `- picture ${t.id} (${pictureAbout(t)})`;
          return null;
        };
        const part = (list: Thing[]) => {
          const pens = list.filter((t) => t.type === 'pen').length;
          return [...asRead(list).map(row).filter((r): r is string => !!r), ...(pens ? [`- ${many(pens, 'line')} drawn by hand (not readable as text)`] : [])];
        };
        const out = [`# ${boardRow(board, groups, tree).slice(2)}`, 'In the order one reads: from the top, and in a row from the left.'];
        for (const f of frames) {
          const list = part(things.filter((t) => t.frame === f.id));
          out.push('', `## Frame "${line(f.name, 120)}"`, ...(list.length ? list : ['Empty.']));
        }
        const free = part(things.filter((t) => t.type !== 'frame' && !inFrame(t)));
        if (free.length) out.push('', frames.length ? '## Outside of the frames' : '## On it', ...free);
        const called = (id?: string) => {
          const t = things.find((x) => x.id === id);
          return !t ? 'nothing' : t.type === 'image' ? `picture ${t.id}` : `"${line(t.text ?? t.name ?? t.title, 80)}"`;
        };
        const arrows = things.filter((t) => t.type === 'arrow' && (t.a?.bind || t.b?.bind));
        if (arrows.length) out.push('', '## Arrows', ...arrows.map((t) => `- ${called(t.a?.bind)} ${t.head === 'both' ? '↔' : t.head === 'none' ? '—' : '→'} ${called(t.b?.bind)}`));
        if (!things.length) out.push('', 'It is empty.');
        return say(out);
      })
    : null;

const pictures: Make = (bento) => {
  if (!bento.may('canvas')) return null;
  return tool(
    'read_pictures',
    'Pictures',
    `Shows you the pictures of a canvas, of the tray, or of the weekly notes of a week. At most ${SIZES.normal.most} in one answer (small: ${SIZES.small.most}, full: ${SIZES.full.most}); the answer names the others.`,
    {
      from: { type: 'string', description: 'The name of the canvas, "tray", or a day of the week (YYYY-MM-DD).' },
      pictures: { type: 'array', items: { type: 'string' }, description: 'Only these, by the ids of an earlier answer.' },
      size: { type: 'string', enum: Object.keys(SIZES), description: 'small: 240 px, to find one among many. normal: 1024 px. full: as stored, for small print.' },
    },
    ['from'],
    async (args) => {
      const size = (args.size ?? 'normal') as Size;
      if (typeof size !== 'string' || !(size in SIZES)) throw new ToolError('"size" is small, normal or full.');
      const from = args.from;
      if (typeof from !== 'string') throw new ToolError('"from" is the name of a canvas, "tray", or a day.');
      const wanted = args.pictures as string[] | undefined;
      if (wanted !== undefined && !(Array.isArray(wanted) && wanted.every((x) => typeof x === 'string'))) throw new ToolError('"pictures" is a list of ids, as an earlier answer gave them.');

      let where: string;
      let all: { id: string; asset: string; about: string }[];
      if (isDay(from) && bento.may('notes')) {
        const monday = mondayOf(from);
        where = `in the weekly notes of week ${weekNumber(monday)}`;
        const { page } = await get<{ page: { body: string } }>(bento, `/api/week?start=${monday}`);
        all = cardsOf(page.body).flatMap((c) => c.pictures).map((p) => ({ ...p, id: p.asset }));
      } else {
        const { boards, tray } = await get<Canvases>(bento, '/api/canvas');
        if (from.trim().toLowerCase() === 'tray') {
          where = 'in the tray';
          all = tray.filter((t) => t.kind === 'image' && t.asset).map((t) => ({ id: t.id, asset: t.asset!, about: `${t.w} × ${t.h} px` }));
        } else {
          const board = boardArg(boards, from);
          where = `on the canvas "${line(board.name, 120)}"`;
          const things = await thingsOf(bento, board);
          const frame = (t: Thing) => things.find((f) => f.type === 'frame' && f.id === t.frame);
          all = asRead(things.filter((t) => t.type === 'image' && t.asset)).map((t) => ({ id: t.id, asset: t.asset!, about: pictureAbout(t) + (frame(t) ? `, in the frame "${line(frame(t)!.name, 120)}"` : '') }));
        }
      }
      if (!all.length) return say([`There are no pictures ${where}.`]);

      const unknown = wanted?.filter((id) => !all.some((p) => p.id === id)) ?? [];
      if (unknown.length) throw new ToolError(`Not ${where}: ${unknown.slice(0, 5).map((x) => line(x, 70)).join(', ')}. The pictures there: ${all.slice(0, 100).map((p) => p.id).join(', ')}.`);
      const list = wanted ? all.filter((p) => wanted.includes(p.id)) : all;
      const { end, most } = SIZES[size];
      const shown = list.slice(0, most);
      const out: Content[] = [{ type: 'text', text: `${many(all.length, 'picture')} ${where}, ${shown.length === all.length ? 'all of them here' : `${shown.length} of them here`}.` }];
      for (const p of shown) {
        // (A picture from before there were smaller copies has only itself.)
        let res = await bento.ask(`/api/media/${p.asset}${end}`);
        if (res.status === 404 && end) res = await bento.ask(`/api/media/${p.asset}`);
        out.push({ type: 'text', text: `${p.id}: ${p.about}${res.ok ? '' : '. Its file is missing.'}` });
        if (res.ok) out.push({ type: 'image', data: base64(new Uint8Array(await res.arrayBuffer())), mimeType: res.headers.get('Content-Type') ?? 'image/webp' });
      }
      if (list.length > shown.length) out.push({ type: 'text', text: `Not here yet, ask again with "pictures": ${list.slice(most).map((p) => p.id).join(', ')}` });
      return out;
    },
  );
};

const routines: Make = (bento) =>
  bento.may('consistency')
    ? tool('read_routines', 'Routines', 'The routines of Consistency (daily, weekly, monthly): what was done, and the streaks.', { days: { type: 'integer', minimum: 7, maximum: 366, description: 'How many days back to look (none: 28).' } }, [], async (args) => {
        const back = args.days ?? 28;
        if (typeof back !== 'number' || !Number.isInteger(back) || back < 7 || back > 366) throw new ToolError('"days" is a whole number from 7 to 366.');
        const { today } = bento;
        const got = await get<{ routines: Routine[]; days: Record<string, { done: string[]; rest: string[] }>; target: number }>(bento, '/api/routines');
        const data: Data = { routines: got.routines, target: got.target, marks: new Map(Object.entries(got.days).map(([id, d]) => [id, new Map([...d.done.map((x) => [x, 1] as const), ...d.rest.map((x) => [x, 2] as const)])])) };
        const s = summary(data, today, mondayOf(today));
        const from = addDays(today, 1 - back);
        const short = (day: string) => `${fromIso(day).getDate()} ${monthName(day).slice(0, 3)}`;
        const out = [`# Routines, the last ${back} days`, `In a row: ${many(s.streak, 'day')}, ${many(s.weeks, 'week')}, ${many(s.months, 'month')}. (A day counts from ${got.target}% of its daily routines on.)`];
        const shares = s.line.slice(-back).filter((v): v is number => v !== null);
        if (shares.length) out.push(`Done of what was due: ${Math.round((shares.reduce((a, b) => a + b, 0) / shares.length) * 100)}% on average.`);
        for (const [cadence, name] of [['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly']] as const) {
          const list = got.routines.filter((r) => r.cadence === cadence && !(r.until && r.until <= today));
          if (!list.length) continue;
          out.push('', `## ${name}`);
          for (const r of list) {
            const marks = marksOf(data, r.id);
            if (cadence === 'day') {
              const first = r.first > from ? r.first : from;
              const due: string[] = [];
              for (let d = first; d <= today; d = addDays(d, 1)) if (marks.get(d) !== 2 && !(d === today && marks.get(d) !== 1)) due.push(d);
              const missed = due.filter((d) => marks.get(d) !== 1);
              out.push(`- ${line(r.name)}: ${due.length - missed.length} of ${many(due.length, 'day')}; today ${marks.get(today) === 1 ? 'done' : marks.get(today) === 2 ? 'a rest day' : 'not yet'}${missed.length ? `; missed ${missed.slice(-12).map(short).join(', ')}${missed.length > 12 ? ' and before' : ''}` : ''}`);
            } else {
              const now = doneIn(data, r, today);
              const before: string[] = [];
              for (let d = addDays(periodOf(cadence, today), -1); d >= from && d >= r.first; d = addDays(periodOf(cadence, d), -1)) before.push(`${doneIn(data, r, d).length}/${r.times}`);
              out.push(`- ${line(r.name)}: ${now.length}/${r.times} this ${cadence}${now.length ? ` (${now.map(short).join(', ')})` : ''}${before.length ? `; before, the last one first: ${before.join(', ')}` : ''}`);
            }
          }
        }
        if (out.length === 2) out.push('There are none.');
        return say(out);
      })
    : null;

const fitness: Make = (bento) => {
  if (!bento.may('fitness')) return null;
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  return tool(
    'read_fitness',
    'Fitness',
    'The data of the person\'s Garmin watch: sleep, heart, stress, steps, training and more, by day or by week, and the activities. At most 400 days. With "curves", heart rate, HRV and Body Battery through one day.',
    {
      from: DATE('The first day (none: two weeks back)'),
      to: DATE('The last day (none: today)'),
      measures: { type: 'array', items: { type: 'string', enum: READINGS.map((r) => r.id) }, description: `Only these. ${READINGS.map((r) => `${r.id}: ${r.name}`).join(', ')}.` },
      by: { type: 'string', enum: ['day', 'week'], description: 'week: the mean of a day in each week (none: by day up to 62 days, else by week).' },
      curves: { type: 'boolean', description: 'true: the curves of one day ("from").' },
    },
    [],
    async (args) => {
      const { today } = bento;
      if (args.curves === true) {
        const day = dayArg(args, 'from', dayArg(args, 'to', today));
        const { curves } = await get<{ curves: Curves }>(bento, `/api/fitness/day/${day}`);
        const STEP = 15;
        const names: [keyof Curves, string][] = [['heart', 'Heart rate (bpm)'], ['hrv', 'HRV (ms)'], ['batt', 'Body Battery'], ['oxygen', 'Blood oxygen (%)']];
        const out = [`# ${sayDay(day)}, the mean of each ${STEP} minutes`];
        for (const [key, name] of names) {
          const parts = new Map<number, number[]>();
          for (const [min, v] of curves[key] ?? []) if (typeof v === 'number') parts.set(Math.floor(min / STEP), [...(parts.get(Math.floor(min / STEP)) ?? []), v]);
          // (The minutes of a night begin before midnight.)
          if (parts.size) out.push('', `## ${name}`, [...parts].sort(([a], [b]) => a - b).map(([n, v]) => `${n < 0 ? '-1d ' : ''}${fmtTime(n * STEP)} ${Math.round(mean(v))}`).join(', '));
        }
        return say(out.length > 1 ? out : [...out, 'There are none for this day.']);
      }
      const last = dayArg(args, 'to', today);
      const [from, to] = span(args, addDays(last < today ? last : today, -13), today, 400);
      const asked = args.measures;
      if (asked !== undefined && !(Array.isArray(asked) && asked.length && asked.every((m) => READINGS.some((r) => r.id === m)))) throw new ToolError(`"measures" is a list of: ${READINGS.map((r) => r.id).join(', ')}.`);
      const by = args.by ?? (daysBetween(from, to) >= 62 ? 'week' : 'day');
      if (by !== 'day' && by !== 'week') throw new ToolError('"by" is day or week.');
      const got = await get<{ days: Record<string, Parts>; activities: Activity[] }>(bento, `/api/fitness?from=${from}&to=${to}`);
      const all: string[] = [];
      for (let d = from; d <= to; d = addDays(d, 1)) all.push(d);
      const of = (r: Reading, d: string) => (got.days[d] || got.activities.some((a) => a.day === d) ? r.of(got.days[d] ?? {}, got.activities.filter((a) => a.day === d)) : undefined);
      /** The mean of some days; the day that still runs is no part of what adds up. */
      const usual = (r: Reading, days: string[]) => {
        const v = days.filter((d) => !(r.adds && d === today)).map((d) => of(r, d)).filter((x): x is number => x !== undefined);
        const low = r.low && days.map((d) => r.low!(got.days[d] ?? {})).filter((x): x is number => x !== undefined);
        return v.length ? r.say(mean(v), low?.length ? mean(low) : undefined) : '';
      };
      const list = READINGS.filter((r) => (!asked || (asked as string[]).includes(r.id)) && all.some((d) => of(r, d)));
      const out = [`# Fitness from ${sayDay(from, today)} to ${sayDay(to, today)}`];
      if (!list.length) return say([...out, 'There is no data for these days.']);
      const rows = by === 'day' ? all.filter((d) => got.days[d]).map((d) => [d + (d === today ? ' (so far)' : ''), ...list.map((r) => (of(r, d) === undefined ? '' : r.say(of(r, d)!, r.low?.(got.days[d]))))]) : [...new Set(all.map(mondayOf))].map((m) => [`week of ${m}`, ...list.map((r) => usual(r, all.filter((d) => mondayOf(d) === m)))]);
      const table = (cells: string[]) => `| ${cells.join(' | ')} |`;
      out.push('', table([by === 'day' ? 'Day' : 'Week (mean of a day)', ...list.map((r) => r.name)]), table(['---', ...list.map(() => '---')]), ...rows.map(table), table(['Mean', ...list.map((r) => usual(r, all))]));
      if (!asked || (asked as string[]).some((m) => ['time', 'load', 'run'].includes(m))) {
        const acts = [...got.activities].sort((a, b) => (a.day === b.day ? a.at - b.at : a.day < b.day ? -1 : 1));
        if (acts.length) out.push('', '## Activities');
        if (by === 'week') {
          // Over a long time only what adds up: one by one they come with fewer days.
          for (const kind of new Set(acts.map((a) => a.kind))) {
            const of = acts.filter((a) => a.kind === kind);
            const far = of.reduce((s, a) => s + (a.far ?? 0), 0);
            out.push(`- ${words(kind).toLowerCase()}: ${many(of.length, 'time')}, ${hm(of.reduce((s, a) => s + a.len, 0))}${far ? `, ${km(far)} km` : ''}`);
          }
        } else for (const a of acts) {
          const about = [hm(a.len), a.far && `${km(a.far)} km`, a.hr && `${Math.round(a.hr)} bpm`, a.load && `load ${Math.round(a.load)}`, a.kcal && `${Math.round(a.kcal)} kcal`, a.sets && `${a.sets} sets`, a.effect && words(a.effect).toLowerCase(), a.vo2 && `VO2 max ${one(a.vo2)}`].filter(Boolean);
          out.push(`- ${a.day} ${fmtTime(a.at)} ${line(a.name, 120)} (${words(a.kind).toLowerCase()}): ${about.join(', ')}`);
        }
      }
      return say(out);
    },
  );
};

export const readTools = (bento: Bento): Tool[] => [overview, week, search, events, notes, canvas, pictures, routines, fitness].map((make) => make(bento)).filter((t): t is Tool => !!t);
