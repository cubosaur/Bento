/* What an agent can read (agents.ts: which of it, and when). An agent asks the same routes as the
 * page, without the key of any PIN lock: it gets what the page gets while everything is locked (or what
 * the person opened for an hour: agents.ts).
 *
 * What a tool answers is text for reading, not JSON: names in the place of ids, and an id only where
 * the agent needs it for its next question. */

import { addDays, daysBetween, fmtTime, fromIso, mondayOf, monthName, weekLabel, weekNumber } from '../shared/dates';
import { asRead } from '../shared/canvas/place';
import { eventsOn } from '../shared/events';
import { hm, km, one, READINGS, words, type Reading } from '../shared/fitness';
import { clockOf } from '../shared/ical';
import { toMarkdown } from '../shared/noteText';
import { doneIn, marksOf, periodOf, summary, type Data, type Routine } from '../shared/routines';
import { boot, dayArg, eventsOf, get, isDay, line, many, meant, say, sayDay, span, tagArg, tagged, tagsOf, ROLES, type Bento, type Event, type Found, type Item, type Note, type Tag, type Tree } from './agentKit';
import { boardRows, readBoard } from './agentKanban';
import type { CanvasElement } from '../shared/canvas/model';
import { bounds } from '../shared/canvas/geometry';
import { viewOf } from './canvasView';
import type { Activity, Curves, Parts } from './garmin';
import { type Content, type Tool, ToolError } from './mcp';

// ---------- small things ----------

interface Board { id: string; name: string; groupId: string | null; tagId: string | null; locked: boolean; changedAt: string }
interface Canvases { boards: Board[]; groups: { id: string; name: string }[]; tray: { id: string; kind: string; asset?: string; w?: number; h?: number; text?: string; url?: string; title?: string }[] }
/** What the tools need of a thing on a canvas (shared/canvas/model.ts). */
interface Thing {
  id: string;
  type: string;
  x: number;
  y: number;
  w: number;
  h: number;
  frame?: string;
  group?: string;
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
/** A block of a card of the weekly notes, or a thing of the canvas they were before. */
interface Block { type?: string; html?: string; asset?: string; nw?: number; nh?: number }

function base64(bytes: Uint8Array): string {
  const own = (bytes as unknown as { toBase64?: () => string }).toBase64;
  if (own) return own.call(bytes);
  let out = '';
  // (In parts of a length that three divides, so they can stand one after the other.)
  for (let i = 0; i < bytes.length; i += 24_573) out += btoa(String.fromCharCode(...bytes.subarray(i, i + 24_573)));
  return out;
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

/** The canvas an agent means. */
function boardArg(boards: Board[], said: unknown): Board {
  if (typeof said !== 'string' || !said.trim()) throw new ToolError('Give the name of a canvas.');
  const hit = boards.filter((b) => b.id === said.trim());
  if (!hit.length) hit.push(...meant(boards, said, (b) => b.name));
  if (hit.length === 1) return hit[0];
  const names = (hit.length ? hit : boards).slice(0, 40).map((b) => `"${line(b.name, 120)}"${hit.length ? ` (id ${b.id}, changed ${b.changedAt.slice(0, 10)})` : ''}`);
  throw new ToolError(hit.length ? `More than one canvas fits "${line(said, 100)}": ${names.join(', ')}. Give the id of one.` : names.length ? `There is no canvas "${line(said, 100)}". There are: ${names.join(', ')}.` : 'There are no canvases yet.');
}

async function thingsOf(bento: Bento, board: Board): Promise<Thing[]> {
  const res = await bento.ask(`/api/canvas/boards/${board.id}`);
  if (res.status === 423) throw new ToolError(`The canvas "${line(board.name, 120)}" is locked with a PIN. The person can open the locked canvases to agents for an hour: Bento, Settings, Agents, "Private". Tell them; never ask for the PIN.`);
  if (!res.ok) throw new Error(`a canvas answered ${res.status}`);
  return ((await res.json()) as { items: Thing[] }).items;
}

/** The things of a canvas by the frames that hold them. */
interface Layout {
  things: Thing[];
  /** The frames as one reads. */
  frames: Thing[];
  /** The frame a thing is in: the one that holds it, else the smallest one it lies on (a thing that
   *  was locked when the frame was drawn is not held by it). Of a frame: the larger one around it. */
  of(t: Thing): Thing | undefined;
  /** What is in a frame; `deep`: also in the frames inside of it. */
  inside(f: Thing, deep?: boolean): Thing[];
  /** It only lies on its frame: it would not move with it. */
  loose(t: Thing): boolean;
  /** Things that the person grouped have the same letter. */
  group(t: Thing): string | undefined;
}

function layoutOf(things: Thing[]): Layout {
  const frames = asRead(things.filter((t) => t.type === 'frame'));
  const byId = new Map(frames.map((f) => [f.id, f]));
  const size = (t: Thing) => t.w * t.h;
  const bySize = [...frames].sort((a, b) => size(a) - size(b));
  const lies = (t: Thing, f: Thing) => {
    const [x, y] = [t.x + t.w / 2, t.y + t.h / 2];
    return x >= f.x && x <= f.x + f.w && y >= f.y && y <= f.y + f.h;
  };
  const around = new Map<string, Thing | undefined>();
  for (const t of things) around.set(t.id, t.type === 'frame' ? bySize.find((f) => size(f) > size(t) && lies(t, f)) : ((t.frame && byId.get(t.frame)) || bySize.find((f) => lies(t, f))));
  const count = new Map<string, number>();
  for (const t of things) if (t.group) count.set(t.group, (count.get(t.group) ?? 0) + 1);
  const letters = new Map<string, string>();
  for (const t of asRead(things)) if (t.group && count.get(t.group)! > 1 && !letters.has(t.group)) letters.set(t.group, letters.size < 26 ? String.fromCharCode(65 + letters.size) : String(letters.size + 1));
  const of = (t: Thing) => around.get(t.id);
  const inside = (f: Thing, deep = false): Thing[] =>
    things.filter((t) => {
      for (let at = of(t), n = 0; at && n < 64; at = deep ? of(at) : undefined, n++) if (at.id === f.id) return true;
      return false;
    });
  return { things, frames, of, inside, loose: (t) => !!of(t) && t.type !== 'frame' && of(t)!.id !== t.frame, group: (t) => (t.group ? letters.get(t.group) : undefined) };
}

const frameName = (f: Thing) => (f.name?.trim() ? `"${line(f.name, 120)}"` : `without a name (id ${f.id})`);

/** The frame an agent means, on a canvas. */
function frameArg(l: Layout, said: unknown, board: Board): Thing {
  if (typeof said !== 'string' || !said.trim()) throw new ToolError('"frame" is the name of a frame.');
  const hit = l.frames.filter((f) => f.id === said.trim());
  if (!hit.length) hit.push(...meant(l.frames, said, (f) => f.name ?? ''));
  if (hit.length === 1) return hit[0];
  const n = (f: Thing) => many(l.inside(f, true).filter((t) => t.type === 'image').length, 'picture');
  if (hit.length) throw new ToolError(`More than one frame on "${line(board.name, 120)}" fits "${line(said, 100)}": ${hit.slice(0, 20).map((f) => `${frameName(f)} with ${n(f)}, id ${f.id}`).join('; ')}. Give the id of one.`);
  throw new ToolError(l.frames.length ? `There is no frame "${line(said, 100)}" on "${line(board.name, 120)}". There are: ${l.frames.slice(0, 60).map((f) => `${frameName(f)} (${n(f)})`).join(', ')}.` : `The canvas "${line(board.name, 120)}" has no frames.`);
}

const pictureAbout = (i: Thing) =>
  [
    `${i.nw} × ${i.nh} px`,
    // What an agent gets is the whole picture as it is stored.
    i.crop && `the canvas shows only ${Math.round(i.crop.w)} × ${Math.round(i.crop.h)} px of it, from ${Math.round(i.crop.x)}, ${Math.round(i.crop.y)}`,
    (i.flipX || i.flipY) && 'mirrored on the canvas',
    i.gray && 'grey on the canvas',
  ].filter(Boolean).join(', ');

/** What the things of a list say, as rows. */
function rowsOf(l: Layout, list: Thing[], pictures = true, places = false): string[] {
  const n = (v: number) => Math.round(v);
  /** A text on one line; a new line in it is " / ". */
  const text = (t: Thing) => `"${line((t.text ?? '').trim().replace(/\s*\n\s*/g, ' / '), 1000)}"`;
  const row = (t: Thing): string | null => {
    if (t.type === 'sticky') return `note (${t.color}): ${text(t)}`;
    if (t.type === 'text') return `${(t.size ?? 0) >= 36 ? 'heading' : 'text'}: ${text(t)}`;
    if (t.type === 'shape') return `${t.kind === 'ellipse' ? 'ellipse' : 'box'} (${t.color})${t.text?.trim() ? `: ${text(t)}` : ''}`;
    if (t.type === 'link') return `link: ${line(t.title) || 'no title'} <${line(t.url, 2000)}>`;
    if (t.type === 'image') return pictures ? `picture ${t.id} (${pictureAbout(t)})` : null;
    return null;
  };
  const pens = list.filter((t) => t.type === 'pen').length;
  return [
    ...asRead(list).flatMap((t) => {
      const r = row(t);
      return r ? [`- ${r}${l.group(t) ? ` [group ${l.group(t)}]` : ''}${l.loose(t) ? ' [lies on the frame, would not move with it]' : ''}${places ? ` [at ${n(t.x)}, ${n(t.y)}, ${n(t.w)} × ${n(t.h)}]` : ''}`] : [];
    }),
    ...(pens ? [`- ${many(pens, 'line')} drawn by hand (not readable as text)`] : []),
  ];
}

/** How many pictures one answer has: a picture costs an agent about as much as a page of text. */
const SIZES = { small: { end: '-s', most: 20 }, normal: { end: '-m', most: 8 }, full: { end: '', most: 1 } } as const;
type Size = keyof typeof SIZES;
/** The most of one answer in bytes: more than a few MB is no answer any more. */
const MOST_BYTES = 4_000_000;
/** A canvas whose outline is longer than this is told by its frames first (in letters). */
const LONG = 60_000;

// ---------- the tools ----------

const DATE = (what: string) => ({ type: 'string', description: `${what}, as YYYY-MM-DD.` });
type Make = (bento: Bento) => Tool | null;
const tool = (name: string, title: string, description: string, properties: Record<string, object>, required: string[], run: Tool['run']): Tool => ({ name, title, description, input: { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false }, reads: true, run });

const overview: Make = (bento) =>
  tool('read_overview', 'Overview', 'What is in Bento: the tasks and meetings of today, how the week stands, the tags, and the canvases and boards with their names. Start here.', {}, [], async () => {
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
      out.push('', '## Canvases, the last changed first', ...boards.map((c) => boardRow(c, groups, tree, !!bento.open.canvas)));
      if (!boards.length) out.push('None.');
      out.push('', `The tray (things without a canvas): ${tray.length ? `${many(tray.length, 'thing')}, ${many(tray.filter((t) => t.kind === 'image').length, 'picture')}` : 'empty'}.`);
    }
    if (may('kanban')) {
      const rows = await boardRows(bento);
      out.push('', '## Boards, and how many cards are in each column', ...(rows.length ? rows : ['None.']));
    }
    const priv = ([['journal', 'the journal'], ['cycle', 'Health']] as const).filter(([p]) => bento.on(p));
    if (priv.length) out.push('', `Private: ${priv.map(([p, name]) => `${name} is ${bento.open[p] ? 'open to you now (read_private)' : 'closed'}`).join(', ')}.`);
    return say(out);
  });

function boardRow(b: Board, groups: { id: string; name: string }[], tree: Tree, open: boolean): string {
  const group = groups.find((g) => g.id === b.groupId);
  const about = [group && `group ${line(group.name, 80)}`, b.tagId && tree.path.has(b.tagId) && `tag ${tree.path.get(b.tagId)}`, b.locked ? (open ? 'locked, open to you now' : 'locked') : `changed ${b.changedAt.slice(0, 10)}`].filter(Boolean);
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
  { kind: 'card', plugin: 'kanban', name: 'Cards of boards' },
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
          else if (kind === 'card') rows.push(`- ${line(f.title)} (${line(f.place, 200)})${around(f.body) ? `: ${around(f.body)}` : ''}`);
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
    ? tool(
        'read_canvas',
        'A canvas',
        'What is on a canvas, as an outline: its frames and what is in them, notes, texts, links, pictures and arrows. Use read_pictures to see the pictures.',
        { canvas: { type: 'string', description: 'Its name.' }, frame: { type: 'string', description: 'Only this frame, by its name, with the frames inside of it.' }, places: { type: 'boolean', description: 'true: also where each thing is and how large (x, y, width × height in px of the canvas).' } },
        ['canvas'],
        async (args) => {
          const { boards, groups } = await get<Canvases>(bento, '/api/canvas');
          const board = boardArg(boards, args.canvas);
          const l = layoutOf(await thingsOf(bento, board));
          const only = args.frame === undefined ? null : frameArg(l, args.frame, board);
          const tree = tagsOf(bento, await boot(bento));
          const shown = only ? l.frames.filter((f) => f === only || l.inside(only, true).includes(f)) : l.frames;
          const head = (f: Thing) => {
            const own = l.inside(f);
            const [n, k] = [own.filter((t) => t.type === 'image').length, own.filter((t) => t.type === 'frame').length];
            // (Arrows have a part of their own below.)
            const rest = own.length - n - k - own.filter((t) => t.type === 'arrow').length;
            const up = l.of(f);
            return `${frameName(f)}${args.places === true ? ` [at ${Math.round(f.x)}, ${Math.round(f.y)}, ${Math.round(f.w)} × ${Math.round(f.h)}]` : ''}${up ? `, inside the frame ${frameName(up)}` : ''}: ${own.length ? [many(n, 'picture'), k && many(k, 'frame'), rest && many(rest, 'other thing')].filter(Boolean).join(', ') : 'empty'}`;
          };
          const count = (list: Thing[]) => many(list.filter((t) => t.type === 'image').length, 'picture');
          const free = l.things.filter((t) => t.type !== 'frame' && !l.of(t));
          const top = [`# ${boardRow(board, groups, tree, !!bento.open.canvas).slice(2)}`, ...(l.frames.length ? [`${many(l.frames.length, 'frame')}, ${count(l.things)}${free.length ? ` (${count(free)} outside of the frames)` : ''}.`] : [])];
          const out = [...top, 'In the order one reads: from the top, and in a row from the left.'];
          for (const f of shown) out.push('', `## Frame ${head(f)}`, ...rowsOf(l, l.inside(f).filter((t) => t.type !== 'frame'), true, args.places === true));
          if (!only) {
            const rows = rowsOf(l, free, true, args.places === true);
            if (rows.length) out.push('', l.frames.length ? '## Outside of the frames' : '## On it', ...rows);
          }
          const called = (id?: string) => {
            const t = l.things.find((x) => x.id === id);
            return !t ? 'nothing' : t.type === 'image' ? `picture ${t.id}` : `"${line(t.text ?? t.name ?? t.title, 80)}"`;
          };
          const here = only && new Set(l.inside(only, true).map((t) => t.id));
          const arrows = l.things.filter((t) => t.type === 'arrow' && (t.a?.bind || t.b?.bind) && (!here || here.has(t.a?.bind ?? '') || here.has(t.b?.bind ?? '')));
          if (arrows.length) out.push('', '## Arrows', ...arrows.map((t) => `- ${called(t.a?.bind)} ${t.head === 'both' ? '↔' : t.head === 'none' ? '—' : '→'} ${called(t.b?.bind)}`));
          if (!l.things.length) out.push('', 'It is empty.');
          if (!only && l.frames.length && out.join('\n').length > LONG)
            return say([...top, 'It has a lot on it: ask again with one "frame" to read what is in it.', '', '## Frames', ...l.frames.map((f) => `- ${head(f)}`), '', `Outside of the frames: ${count(free)}, ${many(free.filter((t) => t.type !== 'image').length, 'other thing')}.`]);
          return say(out);
        },
      )
    : null;

const view: Make = (bento) => {
  const { camera } = bento;
  if (!camera || !bento.may('canvas')) return null;
  return tool(
    'read_canvas_view',
    'See a canvas',
    'Shows you a canvas, or a part of it, as the person sees it: sketches, colours, what stands where. Look at it before you move things and after. Takes a few seconds.',
    {
      canvas: { type: 'string', description: 'Its name.' },
      frame: { type: 'string', description: 'Only this frame, by its name.' },
      around: { type: 'string', description: 'Only this thing and what is near it: its text, or the id of a picture.' },
      numbers: { type: 'boolean', description: 'true: a number on each picture, and the answer says which is which: to sort or move them.' },
    },
    ['canvas'],
    async (args) => {
      const { boards } = await get<Canvases>(bento, '/api/canvas');
      const board = boardArg(boards, args.canvas);
      const things = await thingsOf(bento, board);
      if (!things.length) return say([`The canvas "${line(board.name, 120)}" is empty.`]);
      const l = layoutOf(things);
      if (args.frame !== undefined && args.around !== undefined) throw new ToolError('Either a "frame" or "around" a thing.');
      const frame = args.frame === undefined ? null : frameArg(l, args.frame, board);
      let area = frame && { x: frame.x, y: frame.y, w: frame.w, h: frame.h };
      let mark: string | undefined;
      let where = frame ? `The frame ${frameName(frame)} on the canvas "${line(board.name, 120)}"` : `The canvas "${line(board.name, 120)}"`;
      if (args.around !== undefined) {
        const said = String(args.around).trim();
        const name = (t: Thing) => t.text ?? t.name ?? t.title ?? '';
        const hit = things.filter((t) => t.id === said);
        if (!hit.length) hit.push(...meant(things.filter((t) => name(t).trim()), said, name));
        if (hit.length !== 1) throw new ToolError(`${hit.length ? 'More than one thing fits' : 'There is nothing called'} "${line(said, 100)}" on this canvas${hit.length ? `: ${hit.slice(0, 8).map((t) => `"${line(name(t), 60)}", id ${t.id}`).join('; ')}. Give the id of one` : ''}.`);
        mark = hit[0].id;
        const b = bounds(hit[0] as unknown as CanvasElement);
        const room = Math.max(b.w, b.h) * 0.7;
        area = { x: b.x - room, y: b.y - room, w: b.w + 2 * room, h: b.h + 2 * room };
        where = `Around (with a line about it) "${line(name(hit[0]) || hit[0].id, 80)}" on the canvas "${line(board.name, 120)}"`;
      }
      const numbers: Record<string, number> = {};
      const legend: string[] = [];
      if (args.numbers === true) {
        let n = 0;
        const inside = (t: Thing) => !area || (t.x + t.w > area.x && t.x < area.x + area.w && t.y + t.h > area.y && t.y < area.y + area.h);
        for (const f of [...l.frames, undefined]) {
          const list = asRead(things.filter((x) => x.type === 'image' && l.of(x) === f && inside(x)));
          for (const t of list) numbers[t.id] = ++n;
          if (list.length) legend.push('', `Pictures ${f ? `in the frame ${frameName(f)}` : 'in no frame'}, by their number:`, ...list.map((t) => `${numbers[t.id]}: ${t.id}`));
        }
      }
      const got = await viewOf(camera, things as unknown as CanvasElement[], area, numbers, mark, bento.light, async (asset, small) => {
        for (const end of small ? ['-s', '-m', ''] : ['-m', '']) {
          const res = await bento.ask(`/api/media/${asset}${end}`);
          if (!res.ok) continue;
          const bytes = new Uint8Array(await res.arrayBuffer());
          return bytes.length > 2_000_000 ? null : `data:${res.headers.get('Content-Type') ?? 'image/webp'};base64,${base64(bytes)}`;
        }
        return null;
      });
      const per = got.per >= 1.05 ? ` 1 px here is ${got.per >= 10 ? Math.round(got.per) : got.per.toFixed(1)} px of the canvas${area ? '.' : ': for small things ask for a "frame" or "around" a thing.'}` : '';
      return [
        { type: 'text', text: [`${where}, as it is now.${per}${got.missing ? ` ${many(got.missing, 'picture')} could not be shown.` : ''}`, ...legend].join('\n') },
        { type: 'image', data: base64(got.bytes), mimeType: got.type },
      ];
    },
  );
};

const pictures: Make = (bento) => {
  if (!bento.may('canvas')) return null;
  return tool(
    'read_pictures',
    'Pictures',
    `Shows you the pictures of a canvas, of one frame on it, of the tray, or of the weekly notes of a week. At most ${SIZES.normal.most} in one answer (small: ${SIZES.small.most}, full: ${SIZES.full.most}); the answer says how to get the next ones. In the order one reads: from the top, and in a row from the left.`,
    {
      from: { type: 'string', description: 'The name of the canvas, "tray", or a day of the week (YYYY-MM-DD).' },
      frame: { type: 'string', description: 'Only the pictures of this frame of the canvas, by its name, with the frames inside of it. The first answer has the notes and texts of the frame too, if there are any.' },
      start: { type: 'integer', minimum: 1, description: 'From which one on (none: 1): for the next ones, as an answer says.' },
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

      const start = args.start ?? 1;
      if (typeof start !== 'number' || !Number.isInteger(start) || start < 1) throw new ToolError('"start" is a whole number from 1 on.');

      let where: string;
      /** What else a frame says. */
      let more: string[] = [];
      let all: { id: string; asset: string; about: string }[];
      if (args.frame !== undefined && (from.trim().toLowerCase() === 'tray' || isDay(from))) throw new ToolError('Only a canvas has frames: give its name as "from".');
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
          const l = layoutOf(await thingsOf(bento, board));
          const only = args.frame === undefined ? null : frameArg(l, args.frame, board);
          const things = only ? l.inside(only, true) : l.things;
          if (only) {
            where = `in the frame ${frameName(only)} ${where}`;
            more = rowsOf(l, things.filter((t) => t.type !== 'frame'), false);
          }
          // (Frame by frame: the ones that belong together stand together.)
          const parts = [...l.frames.filter((f) => !only || f === only || things.includes(f)), undefined];
          const list = things.filter((t) => t.type === 'image' && t.asset);
          all = parts
            .flatMap((f) => asRead(list.filter((t) => l.of(t) === f)))
            .map((t) => ({ id: t.id, asset: t.asset!, about: [pictureAbout(t), l.of(t) && l.of(t) !== only && `in the frame ${frameName(l.of(t)!)}`, l.group(t) && `group ${l.group(t)}`].filter(Boolean).join(', ') }));
        }
      }
      const also = more.length ? ['', 'Also in this frame:', ...more] : args.frame !== undefined ? ['No notes or texts are in this frame.'] : [];
      if (!all.length) return say([`There are no pictures ${where}.`, ...also]);

      const unknown = wanted?.filter((id) => !all.some((p) => p.id === id)) ?? [];
      if (unknown.length) throw new ToolError(`Not ${where}: ${unknown.slice(0, 5).map((x) => line(x, 70)).join(', ')}. The pictures there: ${all.slice(0, 100).map((p) => p.id).join(', ')}.`);
      const list = wanted ? all.filter((p) => wanted.includes(p.id)) : all;
      if (start > list.length) throw new ToolError(`There are only ${many(list.length, 'picture')} ${where}${wanted ? ' of these' : ''}: "start" is ${start}.`);
      const { end, most } = SIZES[size];
      const got = await Promise.all(
        list.slice(start - 1, start - 1 + most).map(async (p) => {
          // (A picture from before there were smaller copies has only itself.)
          let res = await bento.ask(`/api/media/${p.asset}${end}`);
          if (res.status === 404 && end) res = await bento.ask(`/api/media/${p.asset}`);
          return { ...p, type: res.headers.get('Content-Type') ?? 'image/webp', bytes: res.ok ? new Uint8Array(await res.arrayBuffer()) : null };
        }),
      );
      // (Large ones: as many as one answer can carry, one at least.)
      let room = MOST_BYTES;
      const shown = got.filter((p, i) => (room -= p.bytes?.length ?? 0) >= 0 || i === 0);
      const last = start + shown.length - 1;
      const next = last < list.length ? `The next ones: ask again with "start": ${last + 1}.` : '';
      const out: Content[] = [{ type: 'text', text: [`${many(list.length, 'picture')} ${where}. ${shown.length === list.length ? 'All of them are here.' : `Here: ${start === last ? start : `${start} to ${last}`}. ${next}`}`, ...(start === 1 ? also : [])].join('\n') }];
      shown.forEach((p, i) => {
        out.push({ type: 'text', text: `${start + i} of ${list.length}, id ${p.id}: ${size === 'full' ? '' : 'stored as '}${p.about}${p.bytes ? '' : '. Its file is missing.'}` });
        if (p.bytes) out.push({ type: 'image', data: base64(p.bytes), mimeType: p.type });
      });
      if (next) out.push({ type: 'text', text: next });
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

/** What was changed, and by whom: for the agent that wants to take something back. */
const changes: Make = (bento) =>
  !bento.mayChange
    ? null
    : tool('read_changes', 'Changes by agents', 'What agents changed in Bento, the last first, with the id that undo_changes takes.', {}, [], async () => {
        const list = (await bento.writer.list(60)).filter((c) => c.plugins.every((p) => (p === 'journal' ? bento.on(p) : bento.may(p)))).slice(0, 20);
        const clock = bento.zone ? clockOf(bento.zone) : null;
        const when = (at: string) => {
          const t = clock?.(new Date(at));
          return t ? `${t.day} ${fmtTime(t.min)}` : `${at.slice(0, 16).replace('T', ' ')} UTC`;
        };
        return say(list.length ? list.flatMap((c) => [`## ${c.id}, ${when(c.at)}, ${line(c.agent, 60)}${c.undone ? ' (undone)' : ''}`, c.what, '']) : ['Agents changed nothing yet.']);
      });

export const readTools = (bento: Bento): Tool[] => [overview, week, search, events, notes, canvas, view, pictures, readBoard, routines, fitness, changes].map((make) => make(bento)).filter((t): t is Tool => !!t);
