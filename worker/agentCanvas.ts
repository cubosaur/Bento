/* What an agent can change on a canvas (agentChange.ts: the other things). It says where a thing goes
 * in words ("in this frame", "right of that note") or in numbers, and shared/canvas/place.ts finds the
 * place: nothing lands on something else, and what is in the way of a frame that grows gives way. */

import { generateKeyBetween } from 'fractional-indexing';
import { baseOf, fitFrames, frameAt, framePad } from '../shared/canvas/frames';
import { arrowEnds, backToFront, bounds, contains, layered, movedProps, union, type Point, type Rect } from '../shared/canvas/geometry';
import { LINK_H, LINK_W, nameOfUrl, type CanvasElement, type FrameElement, type ImageElement } from '../shared/canvas/model';
import { INK_KEYS, STICKY_KEYS } from '../shared/canvas/palette';
import { asRead, besidePlace, freePlace, heaps, inRows, makeRoom, meets, rowsWidth, type Side, type Size } from '../shared/canvas/place';
import { boot, get, line, many, tagsOf, type Bento } from './agentKit';
import { again, done, each, has, listOf, none, oneOf, pick, quote, tagOf, words, type Args } from './agentSay';
import type { Part } from './agentWrite';
import { thingsPart } from './canvasParts';
import { type Content, type Tool, ToolError } from './mcp';
import { UPLOAD_MINUTES, type Goal, type Sent } from './upload';

export interface Board { id: string; name: string; groupId: string | null; tagId: string | null; locked: boolean }
export interface TrayThing { id: string; kind: string; device: string; asset?: string; w?: number; h?: number; text?: string; url?: string; title?: string }
interface Canvases { boards: Board[]; groups: { id: string; name: string }[]; tray: TrayThing[] }

const newId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 20);
const SIDES = { right_of: 'right', left_of: 'left', below: 'below', above: 'above' } as const satisfies Record<string, Side>;
type SideArg = keyof typeof SIDES;
/** The most letters of a text on a canvas. */
const TEXT_MOST = 5000;

/** The canvas that is meant, letter by letter: something is changed on it. */
export function boardOf(bento: Bento, boards: Board[], said: string): Board {
  const b = pick(boards, said, (x) => x.name, (x) => x.id, (x) => quote(x.name));
  if (!b) throw new ToolError(`There is no canvas ${quote(said)}. ${boards.length ? `There are: ${boards.slice(0, 40).map((x) => quote(x.name)).join(', ')}.` : 'There are no canvases yet.'}`);
  if (b.locked && !bento.open.canvas) throw new ToolError(`The canvas ${quote(b.name)} is locked with a PIN. The person can open the locked canvases to agents for an hour: Bento, Settings, Agents, "Private". Tell them; never ask for the PIN.`);
  return b;
}
/** What is on a canvas, and the number of its last save. */
const readCanvas = (bento: Bento, board: string) => get<{ items: CanvasElement[]; rev: number }>(bento, `/api/canvas/boards/${board}`);
export const thingsOn = async (bento: Bento, board: string) => (await readCanvas(bento, board)).items;

/** Something that moves as one: a frame with what it holds, a group, else a thing alone. */
interface Unit extends Rect { ids: string[] }

/** What a thing is called: what it says. */
const nameOf = (el: CanvasElement): string => (el.type === 'frame' ? el.name : el.type === 'link' ? el.title || el.url : 'text' in el ? (el.text ?? '') : '');
const KIND: Record<CanvasElement['type'], string> = { image: 'picture', text: 'text', sticky: 'note', shape: 'box', pen: 'line drawn by hand', arrow: 'arrow', frame: 'frame', link: 'link' };
export const thingName = (el: CanvasElement): string => {
  const kind = el.type === 'shape' && el.kind === 'ellipse' ? 'ellipse' : KIND[el.type];
  return nameOf(el).trim() ? `${kind} ${quote(nameOf(el))}` : `${kind} ${el.id}`;
};

/** One canvas while a call changes it. */
export class Sheet {
  readonly was: Map<string, CanvasElement>;
  readonly now: Map<string, CanvasElement>;
  /** How large things are here: a new note is as large as the ones there are. 1: a note of 200. */
  readonly k: number;
  /** What made room for a frame that grew. */
  readonly gaveWay = new Set<string>();
  /** The names an agent gave things in this call. */
  readonly called = new Map<string, string>();

  constructor(items: CanvasElement[]) {
    this.was = new Map(items.map((el) => [el.id, el]));
    this.now = new Map(this.was);
    const middle = (list: number[]) => list.sort((a, b) => a - b)[Math.floor(list.length / 2)];
    const notes = middle(items.flatMap((el) => (el.type === 'sticky' ? [Math.min(el.w, el.h) / 200] : [])));
    const texts = middle(items.flatMap((el) => (el.type === 'text' ? [el.size / 22] : [])));
    const pictures = middle(items.flatMap((el) => (el.type === 'image' ? [Math.max(el.w, el.h) / 420] : [])));
    this.k = Math.min(20, Math.max(0.25, notes ?? pictures ?? texts ?? 1));
  }

  /** The letters of new notes and texts: as most of them here have. */
  font(type: 'sticky' | 'text'): string {
    const n = new Map<string, number>();
    for (const el of this.was.values()) if (el.type === type && el.font) n.set(el.font, (n.get(el.font) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'geist';
  }
  get gap(): number {
    return 24 * this.k;
  }
  all(): CanvasElement[] {
    return [...this.now.values()].sort(backToFront);
  }
  patch(id: string, props: object): void {
    const next = { ...this.now.get(id)!, ...props } as CanvasElement;
    for (const [key, v] of Object.entries(next)) if (v === undefined) delete (next as unknown as Record<string, unknown>)[key];
    this.now.set(id, next);
  }
  apply(patches: ReadonlyMap<string, object>): void {
    for (const [id, p] of patches) this.patch(id, p);
  }
  /** In front of everything. */
  top(): string {
    const last = this.keys().at(-1);
    if (!last) return generateKeyBetween(null, null);
    try {
      return generateKeyBetween(last, null);
    } catch {
      // (A key of another make: any longer one is after it.)
      return `${last}V`;
    }
  }
  bottom(): string {
    const [first] = this.keys();
    return generateKeyBetween(null, first ?? null);
  }
  /** The `z` of all things, from the lowest (things of two layers stand in another order: geometry.ts). */
  private keys(): string[] {
    return this.all().filter((el) => el.type !== 'frame').map((el) => el.z).sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  }
  frames(): FrameElement[] {
    return this.all().filter((el): el is FrameElement => el.type === 'frame');
  }

  // ---------- what is meant ----------

  find(said: string): CanvasElement {
    const by = this.called.get(said.trim().toLowerCase());
    if (by) return this.now.get(by)!;
    const about = (el: CanvasElement) => {
      const f = el.type !== 'frame' && el.frame ? this.now.get(el.frame) : undefined;
      return `${thingName(el)}${f ? ` in ${thingName(f)}` : ''}`;
    };
    const el = pick(this.all().filter((x) => nameOf(x).trim() || x.id === said.trim()), said, nameOf, (x) => x.id, about);
    if (!el) throw new ToolError(`There is nothing called ${quote(said)} on this canvas. read_canvas has what is there: a thing is called by its text, a picture by its id.`);
    return el;
  }
  frame(said: string): FrameElement {
    const by = this.called.get(said.trim().toLowerCase());
    const f = by ? this.now.get(by) : pick(this.frames(), said, (x) => x.name, (x) => x.id, thingName);
    if (f?.type === 'frame') return f;
    const names = this.frames().map((x) => quote(x.name));
    throw new ToolError(`There is no frame ${quote(said)} on this canvas. ${names.length ? `There are: ${names.join(', ')}.` : 'It has no frames.'}`);
  }
  free(el: CanvasElement): CanvasElement {
    if (el.locked) throw new ToolError(`The ${thingName(el)} is locked on the canvas: the person wants it to stay as it is.`);
    return el;
  }

  // ---------- places ----------

  /** What moves together with these. */
  units(ids: Iterable<string>): Unit[] {
    const seen = new Set<string>();
    const out: Unit[] = [];
    const isFrame = (id: string) => (this.now.get(id)?.type === 'frame' ? 0 : 1);
    for (const id of [...ids].sort((a, b) => isFrame(a) - isFrame(b))) {
      const el = this.now.get(id);
      if (!el || seen.has(id)) continue;
      const mates = el.group ? this.all().filter((x) => x.group === el.group) : [el];
      const with_ = [...new Set(mates.flatMap((m) => (m.type === 'frame' ? [m, ...this.held(m.id)] : [m])))];
      for (const m of with_) seen.add(m.id);
      const box = union((el.type === 'frame' && !el.group ? [el] : with_).map(bounds))!;
      out.push({ ids: with_.map((m) => m.id), ...box });
    }
    return out;
  }
  /** The same, and what looks like one thing is one: the lines of a sketch, and what they are drawn
   *  on; a note on a picture. `sort`: things that only lie partly on each other are to be parted. */
  heaped(ids: Iterable<string>, sort = false): Unit[] {
    const pen = (u: Unit) => u.ids.every((id) => this.now.get(id)!.type === 'pen');
    const together = (a: Unit, b: Unit) => {
      if (pen(a) && pen(b)) return meets(a, b, this.gap / 2);
      return meets(a, b, -0.5) && (!sort || pen(a) || pen(b) || contains(a, b) || contains(b, a));
    };
    let units = this.units(ids);
    for (let n = -1; n !== units.length; ) {
      n = units.length;
      units = heaps(units, together).map((heap) => (heap.length === 1 ? heap[0] : { ids: heap.flatMap((u) => u.ids), ...union(heap)! }));
    }
    return units;
  }
  held(frame: string): CanvasElement[] {
    return this.all().filter((el) => el.type !== 'frame' && el.frame === frame);
  }
  move(u: Unit, to: Point): void {
    const [dx, dy] = [to.x - u.x, to.y - u.y];
    if (!dx && !dy) return;
    for (const id of u.ids) this.patch(id, movedProps(this.now.get(id)!, dx, dy));
    Object.assign(u, to);
  }
  /** The boxes that are taken. In a frame: by what it holds and what lies on it (what is next to it
   *  gives way when it grows). Outside of the frames a whole frame is one box, with its name over
   *  it. */
  taken(not: ReadonlySet<string>, f: FrameElement | null): Rect[] {
    return this.all().flatMap((el) => {
      if (not.has(el.id) || el.type === 'arrow') return [];
      if (f) return el.type !== 'frame' && (el.frame === f.id || (!(el.frame && this.now.has(el.frame)) && meets(bounds(el), f))) ? [bounds(el)] : [];
      return el.type === 'frame' ? [{ x: el.x, y: el.y - this.gap, w: el.w, h: el.h + this.gap }] : [bounds(el)];
    });
  }
  /** A place in a frame: the first free one. */
  into(f: FrameElement, size: Size, not: ReadonlySet<string>): Point {
    const pad = Math.max(framePad(baseOf(f)), Math.min(this.gap, f.w * 0.06));
    return freePlace(this.taken(not, f), size, { x: f.x + pad, y: f.y + pad, w: f.w - 2 * pad }, Math.min(this.gap, f.w * 0.06));
  }
  /** A place right of everything (`row`: how wide the rows there are). */
  outside(size: Size, not: ReadonlySet<string>, row = 0): Point {
    const taken = this.taken(not, null);
    const all = union(this.all().filter((el) => !not.has(el.id) && el.type !== 'arrow').map(bounds));
    if (!all) return { x: 0, y: 0 };
    return freePlace(taken, size, { x: all.x + all.w + this.gap * 3, y: all.y, w: row }, this.gap);
  }

  /** These things are in this frame now (none: in no frame). The frames they were in and the one
   *  they are in fit again, and what a grown one lies on gives way. */
  hold(ids: Iterable<string>, frame: string | undefined): void {
    const list = [...ids].filter((id) => this.now.get(id)!.type !== 'frame');
    const fit = new Set<string>();
    for (const id of list) {
      const old = this.now.get(id)!.frame;
      if (old && this.now.has(old)) fit.add(old);
      if (old !== frame) this.patch(id, { frame });
    }
    if (frame) fit.add(frame);
    this.refit(fit);
  }
  refit(ids: Iterable<string>): void {
    for (const id of ids) {
      const old = this.now.get(id);
      if (old?.type !== 'frame') continue;
      this.apply(fitFrames(this.all(), [id]));
      const is = this.now.get(id)!;
      if (is.x < old.x || is.y < old.y || is.x + is.w > old.x + old.w || is.y + is.h > old.y + old.h) this.push(id, old, is);
    }
  }
  private push(id: string, from: Rect, to: Rect): void {
    const mine = new Set([id, ...this.held(id).map((el) => el.id)]);
    const loose = this.all().filter((el) => !mine.has(el.id) && el.type !== 'arrow' && (el.type === 'frame' || !el.frame || !this.now.has(el.frame)));
    // (What is locked stays where it is.)
    const units = this.heaped(loose.map((el) => el.id)).filter((u) => !u.ids.some((x) => mine.has(x) || this.now.get(x)!.locked));
    const moves = makeRoom(new Map(units.map((u) => [u.ids[0], u as Rect])), from, to, this.gap * 2);
    for (const u of units) {
      const m = moves.get(u.ids[0]);
      if (!m) continue;
      this.move(u, { x: u.x + m.dx, y: u.y + m.dy });
      const frame = u.ids.find((x) => this.now.get(x)!.type === 'frame');
      for (const x of frame ? [frame] : u.ids) this.gaveWay.add(x);
    }
  }

  /** An arrow that was tied to it keeps its end where it shows now, and its frame fits again. */
  remove(el: CanvasElement): void {
    const all = new Map(this.now);
    this.now.delete(el.id);
    for (const a of this.all()) {
      if (a.type !== 'arrow' || (a.a.bind !== el.id && a.b.bind !== el.id)) continue;
      const ends = arrowEnds(a, (id) => all.get(id));
      this.patch(a.id, { ...(a.a.bind === el.id && { a: ends.a }), ...(a.b.bind === el.id && { b: ends.b }) });
    }
    if (el.type !== 'frame' && el.frame) this.refit([el.frame]);
  }

  /** The things of a frame in rows. */
  tidy(f: FrameElement): void {
    const units = asRead(this.heaped(this.held(f.id).filter((el) => el.type !== 'arrow').map((el) => el.id), true));
    for (const u of units) for (const id of u.ids) this.free(this.now.get(id)!);
    const base = baseOf(f);
    const pad = Math.max(framePad(base), Math.min(this.gap, base.w * 0.06));
    const { at } = inRows(units, Math.max(base.w - 2 * pad, Math.max(0, ...units.map((u) => u.w))), Math.min(this.gap, base.w * 0.06));
    units.forEach((u, i) => this.move(u, { x: base.x + pad + at[i].x, y: base.y + pad + at[i].y }));
    this.refit([f.id]);
  }
}

// ---------- sizes ----------

/** About how large a text is: the page measures it once it shows. */
function textSize(text: string, size: number, width?: number): { w: number; h: number; autoW: boolean } {
  const em = 0.54 * size;
  const lines = text.split('\n');
  const longest = Math.max(...lines.map((l) => l.length));
  if (width === undefined && longest <= 70) return { w: Math.max(size, Math.ceil(longest * em)), h: Math.ceil(lines.length * size * 1.25), autoW: true };
  const w = width ?? size * 24;
  return { w, h: Math.ceil(lines.reduce((n, l) => n + Math.max(1, Math.ceil((l.length * em) / w)), 0) * size * 1.25), autoW: false };
}
const noteSide = (text: string, k: number) => Math.round((text.length <= 140 ? 200 : text.length <= 320 ? 260 : 340) * k);
/** The text in a box is 18 px, whatever the size of the box. */
function boxSize(text: string): Size {
  const w = Math.max(200, Math.min(420, Math.ceil(Math.max(0, ...text.split('\n').map((l) => l.length)) * 9.6) + 32));
  return { w, h: Math.max(90, textSize(text, 18, w - 24).h + 36) };
}

function number(a: Args, name: string, from: number, to: number): number | undefined {
  if (!has(a, name)) return undefined;
  const v = a[name];
  if (typeof v !== 'number' || !Number.isFinite(v) || v < from || v > to) throw new ToolError(`"${name}" is a number from ${from} to ${to}.`);
  return v;
}
function colorOf(c: Args, type: CanvasElement['type']): string | undefined {
  if (type === 'image' || type === 'link') {
    if (has(c, 'color')) throw new ToolError(`A ${KIND[type]} has no colour.`);
    return undefined;
  }
  return oneOf(c, 'color', type === 'sticky' ? STICKY_KEYS : INK_KEYS);
}
function urlOf(c: Args): string | undefined {
  const url = words(c, 'url', 2000)?.trim();
  if (url && !/^https?:\/\/\S+$/i.test(url)) throw new ToolError('"url" is a web address: https://…');
  return url;
}
function namesOf(c: Args): string[] {
  if (!has(c, 'things')) return [];
  const list = typeof c.things === 'string' ? [c.things] : c.things;
  if (!Array.isArray(list) || !list.length || list.length > 300 || !list.every((x) => typeof x === 'string' && x.trim())) throw new ToolError('"things" is a list of names or ids, at most 300.');
  return list as string[];
}

/** Where the change wants its thing: null: it does not say. */
interface Where { at?: Partial<Point>; side?: { side: Side; of: CanvasElement }; frame?: FrameElement | null }
function whereOf(c: Args, s: Sheet): Where | null {
  const sides = (Object.keys(SIDES) as SideArg[]).filter((k) => has(c, k));
  const x = number(c, 'x', -1e6, 1e6);
  const y = number(c, 'y', -1e6, 1e6);
  if (sides.length > 1) throw new ToolError(`Only one of ${sides.map((k) => `"${k}"`).join(' and ')}.`);
  if (sides.length && (x !== undefined || y !== undefined)) throw new ToolError(`Either "${sides[0]}" or "x" and "y".`);
  const out: Where = {};
  if (has(c, 'in')) out.frame = none(c.in) ? null : s.frame(words(c, 'in', 200)!);
  if (x !== undefined || y !== undefined) out.at = { x, y };
  if (sides.length) out.side = { side: SIDES[sides[0]], of: s.find(words(c, sides[0], TEXT_MOST)!) };
  return Object.keys(out).length ? out : null;
}

/** Puts units where they go, and says where that is. `row`: how wide rows of several are. */
export function put(s: Sheet, units: Unit[], where: Where | null): string {
  const ids = units.flatMap((u) => u.ids);
  const moving = new Set(ids);
  const loose = units.filter((u) => !u.ids.some((id) => s.now.get(id)!.type === 'frame'));
  const isFrame = loose.length < units.length;
  if (isFrame && where?.frame) throw new ToolError('A frame cannot be put into a frame.');
  const said = (f: FrameElement | undefined | null) => (f ? ` in the frame ${quote(f.name)}` : '');

  if (where?.at) {
    const box = union(units)!;
    const to = { x: where.at.x ?? box.x, y: where.at.y ?? box.y };
    for (const u of units) s.move(u, { x: u.x + to.x - box.x, y: u.y + to.y - box.y });
    for (const u of loose) {
      const mid = { x: u.x + u.w / 2, y: u.y + u.h / 2 };
      const was = s.now.get(s.now.get(u.ids[0])!.frame ?? '');
      // (It stays in its frame while its middle is there; else it is in the one it stands in.)
      const inIt = was?.type === 'frame' && meets({ ...mid, w: 0, h: 0 }, was) ? was : frameAt(s.all(), mid);
      s.hold(u.ids, where.frame === undefined ? inIt?.id : where.frame?.id);
    }
    return ` at ${Math.round(to.x)}, ${Math.round(to.y)}${said(where.frame)}`;
  }
  if (where?.side) {
    const { side, of } = where.side;
    if (moving.has(of.id)) throw new ToolError('A thing cannot stand beside itself.');
    const f = where.frame !== undefined ? where.frame : isFrame || of.type === 'frame' ? null : ((of.frame && s.now.get(of.frame)) as FrameElement | undefined) ?? null;
    const gap = isFrame || of.type === 'frame' ? s.gap * 2 : s.gap;
    // Several stand together, in rows.
    const { at, w, h } = inRows(units, rowsWidth(units, s.gap), s.gap);
    const p = besidePlace(s.taken(new Set([...moving, ...(of.type === 'frame' ? s.held(of.id).map((el) => el.id) : [])]), f), { w, h }, bounds(of), side, gap);
    units.forEach((u, i) => s.move(u, { x: p.x + at[i].x, y: p.y + at[i].y }));
    s.hold(loose.flatMap((u) => u.ids), f?.id);
    return ` ${side === 'right' ? 'right of' : side === 'left' ? 'left of' : side} the ${thingName(of)}${said(f)}`;
  }
  if (where?.frame) {
    // (One after the other: the next one sees where the last one went.)
    const waits = new Set(ids);
    const fit = new Set<string>();
    for (const u of asRead(units)) {
      s.move(u, s.into(s.now.get(where.frame.id) as FrameElement, u, waits));
      for (const id of u.ids) {
        waits.delete(id);
        const old = s.now.get(id)!.frame;
        if (old) fit.add(old);
        s.patch(id, { frame: where.frame.id });
      }
    }
    s.refit([...fit, where.frame.id]);
    return said(where.frame);
  }
  const row = rowsWidth(units, s.gap);
  const { at, w, h } = inRows(units, row, s.gap);
  const p = s.outside({ w, h }, moving);
  units.forEach((u, i) => s.move(u, { x: p.x + at[i].x, y: p.y + at[i].y }));
  s.hold(loose.flatMap((u) => u.ids), undefined);
  return where ? ' outside of the frames' : '';
}

/** How large a new picture shows: as the others in its frame or on the canvas. */
export function pictureSize(s: Sheet, w: number, h: number, frame?: FrameElement | null): Size {
  const longest = (list: CanvasElement[]) => list.flatMap((el) => (el.type === 'image' ? [Math.max(el.w, el.h)] : [])).sort((a, b) => a - b);
  const mates = frame ? longest(s.held(frame.id)) : [];
  const all = longest(s.all());
  const side = mates[mates.length >> 1] ?? (frame ? Math.min(frame.w * 0.4, all[all.length >> 1] ?? Infinity) : (all[all.length >> 1] ?? 420 * s.k));
  const k = side / Math.max(w, h);
  return { w: Math.round(w * k), h: Math.round(h * k) };
}

// ---------- the tool ----------

const ADDS = ['note', 'text', 'box', 'ellipse', 'arrow', 'frame', 'link', 'picture'] as const;
const S = (description: string) => ({ type: 'string', description });
const N = (description: string) => ({ type: 'number', description });
const CHANGE: Record<string, object> = {
  add: { type: 'string', enum: ADDS, description: 'A new thing. None: "things" are changed.' },
  things: { type: 'array', items: { type: 'string' }, description: 'What is changed: by its text, a frame by its name, a picture by its id. With add "frame": what goes into the new frame, in rows; it stands where they are, or right of everything.' },
  text: S('The text; of a frame its name, of a link its title.'),
  color: S(`Of a note: ${STICKY_KEYS.join(', ')}. Of a text, box, ellipse, arrow or frame: ${INK_KEYS.join(', ')}.`),
  in: S('The frame it goes into, at the first free place; "none": outside of the frames.'),
  right_of: S('Next to this thing.'),
  left_of: S('Next to this thing.'),
  below: S('Under this thing.'),
  above: S('Over this thing.'),
  x: N('Its left edge, where no word does. read_canvas with "places" has the numbers.'),
  y: N('Its upper edge.'),
  width: N('In px of the canvas. A picture keeps its shape.'),
  height: N('In px of the canvas.'),
  size: N('The size of the letters of a text (22 is usual, 40 a heading).'),
  url: S('Of a link.'),
  from: S('Of an arrow: the thing it starts at.'),
  to: S('Of an arrow: the thing it points to.'),
  head: { type: 'string', enum: ['end', 'both', 'none'], description: 'Of an arrow (none given: end).' },
  picture: S('With add "picture": the id of a picture that is in Bento already.'),
  of: S('Where that picture is: "tray" (it leaves the tray) or the name of another canvas (none given: tray).'),
  layer: { type: 'string', enum: ['front', 'back'] },
  group: { type: 'boolean', description: 'true: "things" move together from now on. false: not any more.' },
  tidy: { type: 'boolean', description: 'true: puts what is in these frames into rows. (The size of a frame: "width" and "height"; it is never smaller than its things.)' },
  as: S('A short name for the new thing, to speak of it later in this call.'),
};

async function changeCanvas(bento: Bento, args: Args): Promise<Content[]> {
  const { boards, groups, tray } = await get<Canvases>(bento, '/api/canvas');
  const said = words(args, 'canvas', 120);
  if (!said) throw new ToolError('Which canvas? Give its name.');
  const parts: Part[] = [];
  const what: string[] = [];
  const tree = has(args, 'tag') ? tagsOf(bento, await boot(bento)) : null;
  const meta = (b: Board) => ({ name: words(args, 'name', 120)?.trim() ?? b.name, tagId: tree ? tagOf(tree, args)! : b.tagId, groupId: b.groupId });
  const groupOf = (b: Board): string | null => {
    if (!has(args, 'group')) return b.groupId;
    if (none(args.group)) return null;
    const g = pick(groups, words(args, 'group', 60)!, (x) => x.name, (x) => x.id, (x) => quote(x.name));
    if (!g) throw new ToolError(`There is no group ${quote(String(args.group))}. ${groups.length ? `There are: ${groups.map((x) => quote(x.name)).join(', ')}.` : 'There are no groups.'}`);
    return g.id;
  };
  let board: Board;
  if (args.create === true) {
    if (boards.some((b) => b.name.trim().toLowerCase() === said.trim().toLowerCase())) throw new ToolError(`There is a canvas ${quote(said)} already.`);
    board = { id: newId(), name: words(args, 'name', 120)?.trim() ?? said.trim(), groupId: null, tagId: null, locked: false };
    parts.push({ kind: 'board', id: board.id, name: `the canvas ${quote(board.name)}`, before: null, after: { ...meta(board), groupId: groupOf(board) } });
    what.push(`New canvas ${quote(board.name)}`);
  } else {
    board = boardOf(bento, boards, said);
    const before = { name: board.name, tagId: board.tagId, groupId: board.groupId };
    const after = { ...meta(board), groupId: groupOf(board) };
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      parts.push({ kind: 'board', id: board.id, name: `the canvas ${quote(board.name)}`, before, after });
      what.push(`Canvas ${quote(board.name)}: ${[after.name !== before.name && `called ${quote(after.name)} now`, after.tagId !== before.tagId && (after.tagId ? `tag ${tree!.path.get(after.tagId)}` : 'no tag'), after.groupId !== before.groupId && (after.groupId ? `in the group ${quote(groups.find((g) => g.id === after.groupId)!.name)}` : 'in no group')].filter(Boolean).join(', ')}`);
    }
  }
  const on = args.create === true ? null : await readCanvas(bento, board.id);
  const s = new Sheet(on?.items ?? []);
  const others = new Map<string, CanvasElement[]>();
  const lines: string[] = [];
  if (has(args, 'changes')) {
    await each(listOf(args, 'changes', CHANGE), async (c) => {
      const add = oneOf(c, 'add', ADDS);
      if (add) lines.push(await adds(add, c));
      else lines.push(...changes(c));
    });
  }

  /** A picture that is in Bento: of the tray, or of another canvas. */
  async function picture(c: Args, frame: FrameElement | null | undefined): Promise<{ el: ImageElement; from: string }> {
    const id = words(c, 'picture', 80)?.trim();
    if (!id) throw new ToolError('Which "picture"? Give its id (read_pictures). For a file of this computer: add_pictures.');
    const of = words(c, 'of', 120)?.trim() ?? 'tray';
    const make = (p: Pick<ImageElement, 'asset' | 'nw' | 'nh'> & Partial<ImageElement>, w: number, h: number): ImageElement => {
      const { crop, flipX, flipY, gray, asset, nw, nh } = p;
      const size = has(c, 'width') || has(c, 'height') ? { w, h } : pictureSize(s, w, h, frame);
      return { id: newId(), type: 'image', x: 0, y: 0, ...size, z: s.top(), asset, nw, nh, ...(crop && { crop }), ...(flipX && { flipX }), ...(flipY && { flipY }), ...(gray && { gray }) };
    };
    if (of.toLowerCase() === 'tray') {
      const t = tray.find((x) => x.id === id && x.kind === 'image' && x.asset);
      if (!t || parts.some((p) => p.kind === 'tray' && p.id === id)) throw new ToolError(`There is no picture ${line(id, 60)} in the tray: read_pictures with from "tray" has them.`);
      parts.push({ kind: 'tray', id: t.id, name: 'a picture of the tray', before: { kind: t.kind, body: { asset: t.asset, w: t.w, h: t.h }, device: t.device }, after: null });
      return { el: make({ asset: t.asset!, nw: t.w!, nh: t.h! }, t.w!, t.h!), from: ' from the tray' };
    }
    const b = boardOf(bento, boards, of);
    // (There it would still be seen when the hour is over.)
    if (b.locked && !board.locked) throw new ToolError(`The canvas ${quote(b.name)} is locked with a PIN and ${quote(board.name)} is not: its pictures stay behind that lock.`);
    if (!others.has(b.id)) others.set(b.id, b.id === board.id ? [...s.now.values()] : await thingsOn(bento, b.id));
    const p = others.get(b.id)!.find((x): x is ImageElement => x.type === 'image' && x.id === id);
    if (!p) throw new ToolError(`There is no picture ${line(id, 60)} on the canvas ${quote(b.name)}.`);
    return { el: make(p, p.w, p.h), from: ` of the canvas ${quote(b.name)}` };
  }

  async function adds(add: (typeof ADDS)[number], c: Args): Promise<string> {
    const { k } = s;
    const id = newId();
    const as = words(c, 'as', 60)?.trim().toLowerCase();
    if (as && s.called.has(as)) throw new ToolError(`"as" ${quote(as)} is there twice.`);
    const text = words(c, 'text', TEXT_MOST)?.trim();
    const need = (v: string | undefined, name: string) => {
      if (!v) throw new ToolError(`A new ${add} needs "${name}".`);
      return v;
    };
    if (has(c, 'things') && add !== 'frame') throw new ToolError(`"things" goes with a change, or with a new frame, not with a new ${add}.`);
    const w = number(c, 'width', 4, 40_000);
    const h = number(c, 'height', 4, 40_000);
    const where = whereOf(c, s);
    let el: CanvasElement;
    let more = '';
    if (add === 'arrow') {
      const [a, b] = [s.find(need(words(c, 'from', TEXT_MOST), 'from')), s.find(need(words(c, 'to', TEXT_MOST), 'to'))];
      if (a.id === b.id) throw new ToolError('An arrow goes from one thing to another one.');
      if (a.type === 'arrow' || b.type === 'arrow') throw new ToolError('An arrow cannot start or end at an arrow.');
      const mid = (el: CanvasElement) => ({ x: el.x + el.w / 2, y: el.y + el.h / 2, bind: el.id });
      const [p, q] = [mid(a), mid(b)];
      el = { id, type: 'arrow', x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(p.x - q.x), h: Math.abs(p.y - q.y), z: s.top(), a: p, b: q, color: colorOf(c, 'arrow') ?? 'grey', stroke: Math.max(1, 3 * k), head: oneOf(c, 'head', ['end', 'both', 'none']) ?? 'end' };
      // (The box of an arrow is the one of the ends that show. Inside of one frame it is a thing of it.)
      const ends = arrowEnds(el, (x) => s.now.get(x));
      const both = a.type !== 'frame' && b.type !== 'frame' && a.frame && a.frame === b.frame ? a.frame : undefined;
      Object.assign(el, { x: Math.min(ends.a.x, ends.b.x), y: Math.min(ends.a.y, ends.b.y), w: Math.abs(ends.a.x - ends.b.x), h: Math.abs(ends.a.y - ends.b.y) }, both && { frame: both });
      s.now.set(id, el);
      if (as) s.called.set(as, id);
      return `New arrow from the ${thingName(a)} to the ${thingName(b)}`;
    }
    if (add === 'frame') {
      const name = need(text, 'text');
      const units = asRead(s.units(namesOf(c).map((n) => s.free(s.find(n)).id)));
      for (const u of units) for (const x of u.ids) s.free(s.now.get(x)!);
      if (units.some((u) => u.ids.some((x) => s.now.get(x)!.type === 'frame'))) throw new ToolError('A frame cannot be put into a frame.');
      const { at, ...inner } = inRows(units, w ?? rowsWidth(units, s.gap), s.gap);
      const pad = s.gap;
      const frames = s.frames().map((f) => baseOf(f)).sort((a, b) => a.w - b.w);
      const usual = frames[frames.length >> 1] ?? { w: 800 * k, h: 560 * k };
      // (The room a frame keeps around its things grows with the frame.)
      const fit = (n: number) => Math.ceil(n + 2 * Math.max(pad, n * 0.033));
      const size = { w: Math.max(w ?? 0, units.length ? fit(inner.w) : (w ?? usual.w)), h: Math.max(h ?? 0, units.length ? fit(inner.h) : (h ?? usual.h)) };
      el = { id, type: 'frame', x: 0, y: 0, ...size, z: 'a0', name, color: colorOf(c, 'frame') ?? 'grey' };
      if (where?.frame) throw new ToolError('A frame cannot be put into a frame.');
      s.now.set(id, el);
      // (What goes into it is in the way of nobody.)
      const inside = units.flatMap((u) => u.ids);
      const kept = inside.map((x) => s.now.get(x)!);
      for (const x of inside) s.now.delete(x);
      const from = units.length ? union(units)! : null;
      const here = from && { x: from.x - (size.w - inner.w) / 2, y: from.y - (size.h - inner.h) / 2 };
      const stays = !where && here && !s.taken(new Set([id]), null).some((b) => meets(b, { ...here, ...size }));
      const place = stays ? (s.move(s.units([id])[0], here), '') : put(s, s.units([id]), where) || (units.length ? ' right of everything' : '');
      for (const x of kept) s.now.set(x.id, x);
      const f = s.now.get(id) as FrameElement;
      const [px, py] = [(f.w - inner.w) / 2, (f.h - inner.h) / 2];
      units.forEach((u, i) => s.move(u, { x: f.x + (w ? pad : px) + at[i].x, y: f.y + (h ? pad : py) + at[i].y }));
      s.hold(inside, id);
      if (as) s.called.set(as, id);
      return `New frame ${quote(name)}${place}${units.length ? `, ${many(inside.length, 'thing')} moved into it, in rows` : ''}`;
    }
    if (add === 'note') {
      const t = need(text, 'text');
      const side = noteSide(t, k);
      const [nw, nh] = [w ?? h ?? side, h ?? w ?? side];
      el = { id, type: 'sticky', x: 0, y: 0, w: nw, h: nh, z: s.top(), text: t, color: colorOf(c, 'sticky') ?? 'yellow', size: Math.round(nw / 12), font: s.font('sticky') };
    } else if (add === 'text') {
      const t = need(text, 'text');
      const size = number(c, 'size', 4, 2000) ?? Math.round(22 * k);
      el = { id, type: 'text', x: 0, y: 0, ...textSize(t, size, w), z: s.top(), text: t, size, color: colorOf(c, 'text') ?? 'white', font: s.font('text'), ...(size >= 36 * k && { bold: true }) };
    } else if (add === 'box' || add === 'ellipse') {
      const usual = text ? boxSize(text) : { w: 220 * k, h: 130 * k };
      const kind = add === 'box' ? 'rect' : 'ellipse';
      const round = add === 'ellipse' && text ? 1.35 : 1;
      el = { id, type: 'shape', kind, x: 0, y: 0, w: w ?? usual.w * round, h: h ?? usual.h * round, z: s.top(), color: colorOf(c, 'shape') ?? 'blue', fill: text ? 'tint' : 'none', stroke: Math.max(1, Math.round(3 * (text ? 1 : k))), ...(text && { text }) };
    } else if (add === 'link') {
      const url = need(urlOf(c), 'url');
      const lk = w ? w / LINK_W : k;
      el = { id, type: 'link', x: 0, y: 0, w: LINK_W * lk, h: LINK_H * lk, z: s.top(), url, title: (text ?? nameOfUrl(url)).slice(0, 300) };
    } else {
      const side = where?.side?.of;
      const got = await picture(c, where?.frame ?? (side && side.type !== 'frame' && side.frame ? (s.now.get(side.frame) as FrameElement | undefined) : null));
      el = got.el;
      const by = w ? w / el.w : h ? h / el.h : 1;
      Object.assign(el, { w: el.w * by, h: el.h * by });
      more = got.from;
    }
    if (add !== 'note' && add !== 'text' && add !== 'box' && add !== 'ellipse') colorOf(c, el.type);
    // (In the way of nobody until it has its place.)
    s.now.set(el.id, el);
    if (as) s.called.set(as, el.id);
    const place = put(s, [{ ids: [el.id], ...bounds(el) }], where);
    return `New ${thingName(el)}${more}${place}`;
  }

  function changes(c: Args): string[] {
    const names = namesOf(c);
    if (!names.length) throw new ToolError('Say what to "add", or which "things" to change.');
    const els = [...new Map(names.map((n) => s.free(s.find(n))).map((el) => [el.id, el])).values()];
    const one = els[0];
    const single = (name: string) => {
      if (els.length > 1) throw new ToolError(`"${name}" is for one thing at a time.`);
    };
    const did: string[] = [];
    const text = words(c, 'text', TEXT_MOST)?.trim();
    const [w, h, size] = [number(c, 'width', 4, 40_000), number(c, 'height', 4, 40_000), number(c, 'size', 4, 2000)];
    const url = urlOf(c);
    if (text !== undefined) {
      single('text');
      if (one.type === 'frame') s.patch(one.id, { name: text });
      else if (one.type === 'link') s.patch(one.id, { title: text.slice(0, 300) });
      else if (one.type === 'text') s.patch(one.id, { text, ...textSize(text, one.size, one.autoW === false ? one.w : undefined) });
      else if (one.type === 'sticky' || one.type === 'shape') s.patch(one.id, { text });
      else throw new ToolError(`A ${KIND[one.type]} has no text.`);
      did.push(`${one.type === 'frame' ? 'called' : 'text'} ${quote(text)}`);
    }
    const refit = () => s.refit(new Set(els.flatMap((el) => (el.type === 'text' && el.frame ? [el.frame] : []))));
    if (text !== undefined) refit();
    if (url) {
      single('url');
      if (one.type !== 'link') throw new ToolError('Only a link has a "url".');
      s.patch(one.id, { url });
      did.push(url);
    }
    if (has(c, 'color')) {
      for (const el of els) s.patch(el.id, { color: colorOf(c, el.type) });
      did.push(String(c.color));
    }
    if (size !== undefined) {
      for (const { id } of els) {
        const el = s.now.get(id)!;
        if (el.type !== 'text') throw new ToolError('"size" is of the letters of a text. For other things: "width" and "height".');
        s.patch(id, { size, ...textSize(el.text, size, el.autoW === false ? el.w : undefined) });
      }
      refit();
      did.push(`letters of ${size}`);
    }
    if (w !== undefined || h !== undefined) {
      const fit = new Set<string>();
      for (const { id } of els) {
        const el = s.now.get(id)!;
        if (el.type === 'pen' || el.type === 'arrow') throw new ToolError(`A ${KIND[el.type]} takes no "width" or "height".`);
        if (el.type === 'image' || el.type === 'link') {
          const by = w ? w / el.w : h! / el.h;
          s.patch(id, { w: el.w * by, h: el.h * by });
        } else if (el.type === 'text') s.patch(id, textSize(el.text, el.size, w ?? el.w));
        else if (el.type === 'frame') {
          const base = baseOf(el);
          s.patch(id, { x: base.x, y: base.y, w: w ?? base.w, h: h ?? base.h, base: undefined });
        } else s.patch(id, { w: w ?? el.w, h: h ?? el.h });
        const f = el.type === 'frame' ? id : el.frame;
        if (f) fit.add(f);
      }
      s.refit(fit);
      const is = s.now.get(one.id)!;
      did.push(els.length === 1 ? `${Math.round(is.w)} × ${Math.round(is.h)} now` : [w && `${w} wide`, h && `${h} high`].filter(Boolean).join(', '));
    }
    const layer = oneOf(c, 'layer', ['front', 'back']);
    if (layer) {
      const list = els.filter((el) => el.type !== 'frame').sort(backToFront);
      for (const el of layer === 'front' ? list : list.reverse()) s.patch(el.id, { z: layer === 'front' ? s.top() : s.bottom(), ...layered(el, layer === 'front' ? 'over' : 'under') });
      did.push(layer === 'front' ? 'in front of everything' : 'behind everything');
    }
    if (has(c, 'group')) {
      if (typeof c.group !== 'boolean') throw new ToolError('"group" is true or false.');
      if (els.some((el) => el.type === 'frame')) throw new ToolError('A frame holds its things already: it is not grouped.');
      if (c.group && els.length < 2) throw new ToolError('A group has two things at least.');
      const g = c.group ? newId() : undefined;
      for (const el of els) s.patch(el.id, { group: g });
      did.push(c.group ? 'grouped' : 'not grouped any more');
    }
    const where = whereOf(c, s);
    if (where) {
      const units = s.units(els.map((el) => el.id));
      for (const u of units) for (const id of u.ids) s.free(s.now.get(id)!);
      const only = Object.keys(where).length === 1 && where.frame;
      // (What is in that frame already keeps its place.)
      const go = only ? units.filter((u) => u.ids.some((id) => s.now.get(id)!.frame !== only.id)) : units;
      if (go.length) did.push(`moved${put(s, go, where).replace(/^ in the/, ' into the').replace(/^ at /, ' to ')}`);
    }
    if (c.tidy === true) {
      for (const el of els) {
        const f = s.now.get(el.id)!;
        if (f.type !== 'frame') throw new ToolError('"tidy" is for frames.');
        s.tidy(f);
      }
      did.push('put into rows');
    }
    if (!did.length && !where) throw new ToolError(`What is to change of the ${thingName(one)}?`);
    if (!did.length) return [];
    return [`${els.length === 1 ? `${thingName(one)[0].toUpperCase()}${thingName(one).slice(1)}` : `${els.length} things (${els.slice(0, 4).map(thingName).join(', ')}${els.length > 4 ? ' …' : ''})`}: ${did.join(', ')}`];
  }

  const part = thingsPart(board.id, `something on the canvas ${quote(board.name)}`, s.was, s.now, on?.rev);
  if (part) {
    parts.push(part);
    const room = [...s.gaveWay].filter((id) => s.now.has(id)).map((id) => thingName(s.now.get(id)!));
    if (room.length) lines.push(`Moved to make room: ${room.slice(0, 6).join(', ')}${room.length > 6 ? ` and ${room.length - 6} more` : ''}`);
    what.push(...lines.map((l) => `${l} — canvas ${quote(board.name)}`));
  }
  return done(bento, parts, what);
}

/** What delete_things takes away of canvases. */
export class CanvasDeletes {
  private sheets = new Map<string, { board: Board; sheet: Sheet; rev: number }>();
  private boards: Board[] | null = null;
  constructor(private bento: Bento) {}

  private async board(said: string): Promise<Board> {
    this.boards ??= (await get<Canvases>(this.bento, '/api/canvas')).boards;
    return boardOf(this.bento, this.boards, said);
  }
  async whole(said: string): Promise<[Part, string]> {
    const b = await this.board(said);
    const n = (await thingsOn(this.bento, b.id)).length;
    return [{ kind: 'board', id: b.id, name: `the canvas ${quote(b.name)}`, before: { name: b.name, tagId: b.tagId, groupId: b.groupId }, after: null }, `Deleted canvas ${quote(b.name)}${n ? ` with ${many(n, 'thing')} on it` : ''}`];
  }
  async thing(canvas: string, said: string): Promise<string> {
    const board = await this.board(canvas);
    let on = this.sheets.get(board.id);
    if (!on) {
      const { items, rev } = await readCanvas(this.bento, board.id);
      this.sheets.set(board.id, (on = { board, sheet: new Sheet(items), rev }));
    }
    const el = on.sheet.free(on.sheet.find(said));
    const holds = el.type === 'frame' ? on.sheet.held(el.id).length : 0;
    on.sheet.remove(el);
    return `Deleted ${thingName(el)}${holds ? ` (the ${many(holds, 'thing')} in it stay)` : ''} — canvas ${quote(board.name)}`;
  }
  parts(): Part[] {
    return [...this.sheets.values()].flatMap(({ board, sheet, rev }) => thingsPart(board.id, `something on the canvas ${quote(board.name)}`, sheet.was, sheet.now, rev) ?? []);
  }
}

// ---------- pictures of the computer of the agent ----------

const PICTURES_MOST = 20;
const PLACES = { in: CHANGE.in, right_of: CHANGE.right_of, left_of: CHANGE.left_of, below: CHANGE.below, above: CHANGE.above };

async function addPictures(bento: Bento, args: Args): Promise<Content[]> {
  const said = words(args, 'canvas', 120)!;
  const count = number(args, 'count', 1, PICTURES_MOST) ?? 1;
  if (!Number.isInteger(count)) throw new ToolError('"count" is a whole number.');
  const goal: Goal = { board: null, count };
  if (said.trim().toLowerCase() === 'tray') {
    if (Object.keys(PLACES).some((k) => has(args, k))) throw new ToolError('The tray has no places.');
  } else {
    const board = boardOf(bento, (await get<Canvases>(bento, '/api/canvas')).boards, said);
    goal.board = board.id;
    const where = whereOf(args, new Sheet(await thingsOn(bento, board.id)));
    if (where?.frame) goal.frame = where.frame.id;
    if (where?.frame === null) goal.out = true;
    if (where?.side) Object.assign(goal, { side: where.side.side, of: where.side.of.id });
  }
  const at = await bento.upload!(goal);
  return [
    {
      type: 'text',
      text: [
        `One-time address${count === 1 ? '' : 'es'} for ${many(count, 'picture')}, good for ${UPLOAD_MINUTES} minutes. Send each file once, from a shell of the computer the files are on${count === 1 ? '' : ', in the order they should stand'}:`,
        '',
        ...Array.from({ length: count }, (_, i) => `curl -sS --fail-with-body -T "<file${count === 1 ? '' : ` ${i + 1}`}>" ${at}/${i + 1}`),
        '',
        `(In Windows PowerShell: curl.exe.) ${bento.pictures}, at most 20 MB each. ${count === 1 ? 'The answer says' : 'They go to their place together, when the last one is there; the answer to it says'} so. Whoever has an address can send a picture there: use it, do not show it.`,
      ].join('\n'),
    },
  ];
}

/** Puts pictures that came to a one-time address where they were meant to go. */
export const placePictures = (bento: Bento, goal: Goal, sent: Sent[]): Promise<void> => again(() => place(bento, goal, sent));
async function place(bento: Bento, goal: Goal, sent: Sent[]): Promise<void> {
  if (!bento.changes.includes('canvas')) throw new ToolError('The person does not let agents change canvases any more.');
  if (!goal.board) {
    const parts = sent.map((p): Part => ({ kind: 'tray', id: newId(), name: 'a picture of the tray', before: null, after: { kind: 'image', body: { asset: p.asset, w: p.w, h: p.h }, device: 'agent' } }));
    return void (await done(bento, parts, [`${many(sent.length, 'new picture')} in the tray of Canvas`]));
  }
  const board = boardOf(bento, (await get<Canvases>(bento, '/api/canvas')).boards, goal.board);
  const on = await readCanvas(bento, board.id);
  const s = new Sheet(on.items);
  const frame = goal.frame ? s.now.get(goal.frame) : undefined;
  const of = goal.of ? s.now.get(goal.of) : undefined;
  const where: Where | null = of && goal.side ? { side: { side: goal.side, of }, ...(frame?.type === 'frame' && { frame }), ...(goal.out && { frame: null }) } : frame?.type === 'frame' ? { frame } : goal.out ? { frame: null } : null;
  const mates = frame?.type === 'frame' ? frame : of && of.type !== 'frame' && of.frame ? (s.now.get(of.frame) as FrameElement | undefined) : null;
  // (As large as the ones that were there before, not as each other.)
  const sizes = sent.map((p) => pictureSize(s, p.w, p.h, mates));
  const units = sent.map((p, i): Unit => {
    const el: ImageElement = { id: newId(), type: 'image', x: 0, y: 0, ...sizes[i], z: s.top(), asset: p.asset, nw: p.w, nh: p.h };
    s.now.set(el.id, el);
    return { ids: [el.id], x: 0, y: 0, ...sizes[i] };
  });
  const at = put(s, units, where);
  const part = thingsPart(board.id, `something on the canvas ${quote(board.name)}`, s.was, s.now, on.rev)!;
  await done(bento, [part], [`${many(sent.length, 'new picture')}${at} — canvas ${quote(board.name)}`]);
}

export function canvasTools(bento: Bento): Tool[] {
  return [
    ...(bento.upload
      ? [
          {
            name: 'add_pictures',
            title: 'Add pictures',
            description: 'Puts picture files of this computer on a canvas, or into its tray. It answers with a one-time address for each file, to which you send it with curl. (A picture that is in Bento already: change_canvas with add "picture".)',
            input: {
              type: 'object' as const,
              properties: { canvas: S('The name of the canvas, or "tray".'), count: { type: 'integer', minimum: 1, maximum: PICTURES_MOST, description: 'How many files (none given: 1).' }, ...PLACES },
              required: ['canvas'],
              additionalProperties: false as const,
            },
            reads: false,
            run: (a: Args) => addPictures(bento, a),
          },
        ]
      : []),
    {
      name: 'change_canvas',
      title: 'Change a canvas',
      description: 'Adds notes, texts, boxes, arrows, links, frames and pictures to a canvas, and changes, moves, sorts and tidies what is there. Say where with "in", "right_of", "below" …: it finds a free place. Put what belongs together into one call. To see how it came out: read_canvas_view.',
      input: {
        type: 'object',
        properties: {
          canvas: S('Its name.'),
          create: { type: 'boolean', description: 'true: makes a new canvas of this name.' },
          name: S('A new name for the canvas.'),
          tag: S('The tag of the canvas, by its path; "none" for no tag.'),
          group: S('The group the canvas is in; "none" for no group.'),
          changes: { type: 'array', maxItems: 30, items: { type: 'object', properties: CHANGE, additionalProperties: false }, description: 'One after the other. Each is something new ("add") or a change of "things".' },
        },
        required: ['canvas'],
        additionalProperties: false,
      },
      reads: false,
      run: (a) => again(() => changeCanvas(bento, a)),
    },
  ];
}
