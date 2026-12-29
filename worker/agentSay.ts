/* What an agent says, taken apart for the tools that change something (agentChange.ts, agentCanvas.ts):
 * the fields of a change, the thing or the tag that is meant, and the save with its answer. */

import { nearest } from '../shared/names';
import { isDay, line, sayDay, type Bento, type Boot, type Tree } from './agentKit';
import { Moved, TooMuch, type Kind, type Part } from './agentWrite';
import { type Content, ToolError } from './mcp';

export type Args = Record<string, unknown>;
export const MOST = 30;

// ---------- what an agent says ----------

export const has = (a: Args, name: string) => a[name] !== undefined && a[name] !== null;
/** A text that is there; undefined: it was not given. */
export function words(a: Args, name: string, most: number, empty = false): string | undefined {
  if (!has(a, name)) return undefined;
  const v = a[name];
  if (typeof v !== 'string') throw new ToolError(`"${name}" is a text.`);
  if (v.length > most) throw new ToolError(`"${name}" has at most ${most} letters.`);
  if (!empty && !v.trim()) throw new ToolError(`"${name}" is empty.`);
  return v;
}
export function day(a: Args, name: string): string | undefined {
  if (!has(a, name)) return undefined;
  if (!isDay(a[name]) || (a[name] as string) < '2000-01-01' || (a[name] as string) > '2199-12-31') throw new ToolError(`"${name}" must be a date such as 2026-06-03.`);
  return a[name] as string;
}
export function oneOf<T extends string>(a: Args, name: string, list: readonly T[]): T | undefined {
  if (!has(a, name)) return undefined;
  if (!list.includes(a[name] as T)) throw new ToolError(`"${name}" is one of: ${list.join(', ')}.`);
  return a[name] as T;
}
export const none = (v: unknown) => typeof v === 'string' && v.trim().toLowerCase() === 'none';
/** The colours that something can have (src/lib/colors.ts). */
export const COLOURS = ['red', 'coral', 'orange', 'amber', 'yellow', 'lime', 'green', 'mint', 'teal', 'sky', 'blue', 'indigo', 'violet', 'purple', 'pink', 'rose', 'sand', 'grey'] as const;
export const quote = (text: string) => `"${line(text, 120)}"`;
export const when = (d: string, today: string) => sayDay(d, today);

/** The list of changes of a call, each with only the fields there are. */
export function listOf(args: Args, name: string, fields: Record<string, object>): Args[] {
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
export async function each(list: Args[], run: (c: Args) => Promise<void> | void): Promise<void> {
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
export function pick<T>(list: T[], said: string, name: (t: T) => string, id: (t: T) => string, about: (t: T) => string): T | null {
  const low = said.trim().toLowerCase();
  const hit = [(t: T) => id(t) === said.trim(), (t: T) => name(t).trim().toLowerCase() === low, (t: T) => name(t).toLowerCase().includes(low)].map((f) => list.filter(f)).find((l) => l.length) ?? [];
  if (hit.length > 1) throw new ToolError(`More than one fits ${quote(said)}: ${hit.slice(0, 8).map((t) => `${about(t)}, id ${id(t)}`).join('; ')}. Give the id in the place of the name.`);
  return hit[0] ?? null;
}

/** The tag of a change: its id, null for "none", undefined when it was not given. */
export function tagOf(tree: Tree, a: Args, name = 'tag'): string | null | undefined {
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
export function remembered(b: Boot, tree: Tree, name: string): string | null {
  return nearest(name, (b.hints ?? []).filter((h) => tree.path.has(h.tagId)).map((h) => ({ text: h.text, value: h.tagId })), false);
}

/** Exactly one place, as an editor replaces a text. */
export function replaced(text: string, list: unknown, where: string): string {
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

/** Something was saved in between: the same once more may do. */
class Again extends ToolError {}
export async function again<T>(run: () => Promise<T>): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await run();
    } catch (err) {
      if (!(err instanceof Again) || n === 2) throw err;
    }
  }
}

/** Saves, and says what was done. */
export async function done(bento: Bento, parts: Part[], what: string[]): Promise<Content[]> {
  if (!parts.length) return [{ type: 'text', text: 'Nothing changed: it is so already.' }];
  try {
    const { id, failed } = await bento.writer.write(parts, what);
    return [{ type: 'text', text: [...what, ...(failed.length ? ['', 'This did not work:', ...failed.map((f) => `- ${f}`)] : []), '', `(Change ${id}: undo_changes takes it back.)`].join('\n') }];
  } catch (err) {
    if (err instanceof Moved) throw new Again('Nothing was changed: this was changed by somebody else just now. Read it again first.');
    if (err instanceof TooMuch) throw new ToolError('Nothing was changed: that is too much text for one call. Do it in parts.');
    throw err;
  }
}

/** What of the things in a list differs from how they were. */
export function partsOf(kind: Kind, was: Map<string, object | null>, now: Map<string, object | null>, name: (t: never) => string): Part[] {
  const out: Part[] = [];
  for (const [id, after] of now) {
    const before = was.get(id) ?? null;
    if (JSON.stringify(before) !== JSON.stringify(after)) out.push({ kind, id, name: name((after ?? before) as never), before: before as Record<string, unknown> | null, after: after as Record<string, unknown> | null });
  }
  return out;
}
