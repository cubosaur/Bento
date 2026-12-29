/* What the tools of agents share (agentRead.ts, agentChange.ts): how they ask Bento, and how they find a
 * tag, a day or an event by what an agent says. */

import ICAL from 'ical.js';
import { addDays, DAY_NAMES, daysBetween, fromIso, monthName, weekdayOf } from '../shared/dates';
import type { Occurs } from '../shared/events';
import { clockOf, deviceClock, feedEvents, near, parseFeed } from '../shared/ical';
import type { TaskState } from '../shared/tasks';
import type { Writer } from './agentWrite';
import type { Camera } from './canvasView';
import { type Content, ToolError } from './mcp';
import type { Goal } from './upload';

/** What was found (worker/index.ts: searchAll). */
export interface Found {
  kind: 'task' | 'event' | 'meeting' | 'achievement' | 'week' | 'canvas' | 'card';
  day: string;
  title: string;
  body: string;
  state?: string;
  tagId?: string | null;
  repeat?: string;
  /** Of a card: its column and its board. */
  place?: string;
}

/** What is private: the journal, Health and the locked canvases. */
export interface Doors { journal: number; cycle: number; canvas: number }

export interface Bento {
  /** Asks a route, as the page does. */
  ask(path: string, method?: string, body?: unknown): Promise<Response>;
  search(text: string, kinds: Found['kind'][], from: string, to: string): Promise<Found[]>;
  /** The date and the time zone of the person (null: not known, the clock of the server counts). */
  today: string;
  zone: string | null;
  /** The person lets agents read this plugin, and it is on. */
  may(plugin: string): boolean;
  /** The plugins agents may also change something of. */
  changes: string[];
  /** Agents may change things at all. */
  mayChange: boolean;
  /** The plugin is on (whatever agents may do with it). */
  on(plugin: string): boolean;
  /** What the person opened for a while (worker/index.ts, "agentDoors"): until when (ms); 0: closed. */
  open: Doors;
  writer: Writer;
  /** To see a canvas (canvasView.ts); none: this server cannot. */
  camera?: Camera;
  /** Opens a one-time address for pictures (upload.ts) and gives what comes before the number of each
   *  one; none: this server has no such address. */
  upload?: (goal: Goal) => Promise<string>;
  /** The kinds of files it takes, in words. */
  pictures: string;
  /** The person has the light look. */
  light: boolean;
}

export interface Tag { id: string; name: string; parentId: string | null }
export interface Item { id: string; day: string; text: string; state: TaskState; parentId: string | null; sort: number; tagId: string | null; seriesId: string | null; copyOf?: string | null }
export interface Event extends Occurs { id: string; end: number | null; location: string; tagId: string | null; role?: string | null; uid?: string; calendar?: string }
export interface Note { id: string; kind?: string; day: string; title: string; body: string; tagId: string | null; eventId: string | null; start: number | null }
export interface Boot { tags: Tag[]; hints?: { text: string; tagId: string }[]; calendars: { id: string; name: string; tagId: string | null }[]; eventTags: Record<string, string>; eventRoles: Record<string, string> }
// ---------- small things ----------

export const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
/** "Monday 21 December", with the year when it is not the one of `near`. */
export const sayDay = (day: string, near?: string) => `${DAY_NAMES[weekdayOf(day)]} ${fromIso(day).getDate()} ${monthName(day)}${near && near.slice(0, 4) === day.slice(0, 4) ? '' : ` ${day.slice(0, 4)}`}`;
export const line = (text: unknown, most = 300) => {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > most ? `${s.slice(0, most)}…` : s;
};
export const many = (n: number, word: string, more = `${word}s`) => `${n} ${n === 1 ? word : more}`;
export const say = (lines: string[]): Content[] => [{ type: 'text', text: lines.join('\n') }];

export function dayArg(args: Record<string, unknown>, name: string, other: string): string {
  const v = args[name];
  if (v === undefined) return other;
  if (!isDay(v)) throw new ToolError(`"${name}" must be a date such as 2026-06-03.`);
  return v;
}
export function span(args: Record<string, unknown>, from: string, to: string, most: number): [string, string] {
  const b = dayArg(args, 'to', args.from !== undefined && args.to === undefined && (args.from as string) > to ? String(args.from) : to);
  const a = dayArg(args, 'from', from < b ? from : b);
  if (a > b) throw new ToolError('"from" must not be after "to".');
  if (daysBetween(a, b) >= most) throw new ToolError(`At most ${most} days in one answer: from ${a} that is up to ${addDays(a, most - 1)}.`);
  return [a, b];
}

export async function get<T>(bento: Bento, path: string): Promise<T> {
  const res = await bento.ask(path);
  if (!res.ok) throw new Error(`${path.split('?')[0]} answered ${res.status}`);
  return (await res.json()) as T;
}

// ---------- tags ----------

export interface Tree {
  /** Each with the names above it: "Home › Garden". */
  path: Map<string, string>;
  /** As the person ordered them. */
  order: string[];
  tags: Tag[];
}

export function treeOf(tags: Tag[]): Tree {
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
export const boot = (bento: Bento) => get<Boot>(bento, '/api/boot');
export const tagsOf = (bento: Bento, b: Boot): Tree => treeOf(bento.may('tags') ? b.tags : []);
export const tagged = (tree: Tree, id: string | null | undefined) => (id && tree.path.has(id) ? ` — ${tree.path.get(id)}` : '');

/** The tag an agent means, with all the tags under it. */
export function tagArg(tree: Tree, said: unknown): Set<string> | null {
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

// ---------- events ----------

export const ROLES: Record<string, string> = { host: 'hosting', active: 'taking part', passive: 'only listening', ignore: 'need not be there' };

/** The own events and the ones of the linked Google calendars on these days, and what went wrong. */
export async function eventsOf(bento: Bento, b: Boot, from: string, to: string): Promise<{ events: Event[]; wrong: string[] }> {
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

// ---------- names ----------

/** The words of a name, without signs and accents: "Café – plan!" is "cafe plan". */
const bare = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .match(/[\p{L}\d]+/gu) ?? [];

/** How many letters are wrong, missing or too many; more than `most`: it does not matter. */
function wrongLetters(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length];
}

/** What a name means that was said from memory: the same name; a part of it; its words in another
 *  order or with other signs; nearly the same letters. The first of these that something fits.
 *  Only for what is read: what is changed is named exactly. */
export function meant<T>(list: T[], said: string, name: (t: T) => string): T[] {
  const low = said.trim().toLowerCase();
  const words = bare(said);
  if (!low) return [];
  const near = (w: string, of: string[]) => of.some((o) => wrongLetters(w, o, 2) <= (w.length >= 8 ? 2 : w.length >= 4 ? 1 : 0));
  const tests = [
    (n: string) => n.trim().toLowerCase() === low,
    (n: string) => !!words.length && bare(n).join(' ') === words.join(' '),
    (n: string) => n.toLowerCase().includes(low),
    (n: string) => !!words.length && words.every((w) => bare(n).some((o) => o.startsWith(w))),
    (n: string) => !!words.length && words.every((w) => near(w, bare(n))),
  ];
  for (const test of tests) {
    const hit = list.filter((t) => test(name(t)));
    if (hit.length) return hit;
  }
  return [];
}
