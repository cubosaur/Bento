// Frames that hold their elements. An element is in a frame when its `frame`
// prop has the id of the frame: it moves with the frame, and the frame grows around it. When
// elements go out of the frame (deleted, dragged away), it gets smaller again, but never smaller
// than its base: the box that the person gave it. While a person drags elements over the border of
// a frame, the frame stretches with them, however fast; dragged well out of it, it lets them go, and
// it has them again when they come back (Carry). A frame that is drawn or resized takes in what its
// border touches (takenBy). The frame moves to its new box on a spring (elements.tsx).
//
// Pure functions on a list of elements: they return patches (id -> props), the editor writes
// them in the same undo step as the change that caused them.

import type { CanvasElement, FrameElement } from './model';
import { bounds, center, contains, union, type Point, type Rect } from './geometry';

export type Patches = Map<string, Partial<CanvasElement>>;

/** A frame lets go of dragged elements when their middle is out of it by more than this part of the
 *  frame (its width or height). */
const LET_GO = 0.3;
/** ... and never later than this many px on the screen, never earlier than LET_GO_MIN_PX. */
const LET_GO_MAX_PX = 320;
const LET_GO_MIN_PX = 100;
/** Elements that come from elsewhere are over a frame for so long (ms) before it stretches around
 *  them: on the way over it to another place, it stays as it is. */
const TAKE_MS = 130;

/** The box that the person gave the frame. */
export function baseOf(f: FrameElement): Rect {
  return f.base ? { ...f.base } : { x: f.x, y: f.y, w: f.w, h: f.h };
}

/** Space between the elements and the edge of a frame that grew around them (world px). */
export function framePad(base: Rect): number {
  return Math.min(80, Math.max(8, Math.max(base.w, base.h) * 0.03));
}

function grow(r: Rect, d: number): Rect {
  return { x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d };
}

function sameRect(a: Rect, b: Rect): boolean {
  const e = 1e-6 * Math.max(1, Math.abs(a.w), Math.abs(a.h));
  return Math.abs(a.x - b.x) < e && Math.abs(a.y - b.y) < e && Math.abs(a.w - b.w) < e && Math.abs(a.h - b.h) < e;
}

function inRect(p: Point, r: Rect): boolean {
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
}

/** The box of a frame: its base and the boxes of its elements, with a margin. */
export function fitBox(base: Rect, boxes: Rect[]): Rect {
  const pad = framePad(base);
  return union([base, ...boxes.map((b) => grow(b, pad))])!;
}

/** Props of a frame that shows `box` (base: only set when it is not the same box). */
export function boxProps(base: Rect, box: Rect): Partial<FrameElement> {
  return { x: box.x, y: box.y, w: box.w, h: box.h, base: sameRect(box, base) ? undefined : { x: base.x, y: base.y, w: base.w, h: base.h } };
}

/** The elements with the patches on them, without the ones in `gone` (plain objects). */
export function applied(all: CanvasElement[], patches: Patches, gone?: ReadonlySet<string>): CanvasElement[] {
  const out: CanvasElement[] = [];
  for (const e of all) {
    if (gone?.has(e.id)) continue;
    const p = patches.get(e.id);
    out.push(p ? ({ ...e, ...p } as CanvasElement) : e);
  }
  return out;
}

function framesById(all: CanvasElement[]): Map<string, FrameElement> {
  const m = new Map<string, FrameElement>();
  for (const e of all) if (e.type === 'frame') m.set(e.id, e);
  return m;
}

/** The frame that holds an element (none: in no frame, or its frame is gone). */
export function frameOf(el: CanvasElement, frames: Map<string, FrameElement>): FrameElement | undefined {
  return el.type !== 'frame' && el.frame ? frames.get(el.frame) : undefined;
}

/** The elements in a frame. */
export function membersOf(all: CanvasElement[], frameId: string): CanvasElement[] {
  return all.filter((e) => e.type !== 'frame' && e.frame === frameId);
}

/** The top frame whose box has the point (not the frames in `not`). `all`: bottom to top. */
export function frameAt(all: CanvasElement[], p: Point, not?: ReadonlySet<string>): FrameElement | undefined {
  for (let i = all.length - 1; i >= 0; i--) {
    const f = all[i]!;
    if (f.type === 'frame' && !not?.has(f.id) && inRect(p, f)) return f;
  }
  return undefined;
}

/** Patches that fit frames around the elements in them again. */
export function fitFrames(all: CanvasElement[], frameIds: Iterable<string>): Patches {
  const want = new Set(frameIds);
  const out: Patches = new Map();
  if (!want.size) return out;
  const boxes = new Map<string, Rect[]>();
  for (const el of all) {
    if (el.type === 'frame' || !el.frame || !want.has(el.frame)) continue;
    const list = boxes.get(el.frame) ?? [];
    list.push(bounds(el));
    boxes.set(el.frame, list);
  }
  for (const f of all) {
    if (f.type !== 'frame' || !want.has(f.id)) continue;
    const base = baseOf(f);
    const box = fitBox(base, boxes.get(f.id) ?? []);
    const p = boxProps(base, box);
    const sameBase = p.base ? !!f.base && sameRect(p.base, f.base) : !f.base;
    if (!sameRect(box, f) || !sameBase) out.set(f.id, p);
  }
  return out;
}

/** After a change of the elements `ids` (new, moved, resized): an element in no frame (or in
 *  `leave`: it let go of its frame in a drag) goes into the frame under its centre, and the
 *  frames of all of them fit their elements again. `into`: the frame that has an element now, at the
 *  end of a drag. `refit`: more frames to fit (for example the frames of deleted elements, with
 *  `gone`). */
export function settle(all: CanvasElement[], ids: Iterable<string>, opts: { leave?: ReadonlySet<string>; into?: ReadonlyMap<string, string>; refit?: Iterable<string>; gone?: ReadonlySet<string> } = {}): Patches {
  const list = opts.gone?.size ? all.filter((e) => !opts.gone!.has(e.id)) : all;
  const frames = framesById(list);
  const byId = new Map(list.map((e) => [e.id, e]));
  const patches: Patches = new Map();
  const touched = new Set(opts.refit ?? []);
  for (const id of ids) {
    const el = byId.get(id);
    if (!el || el.type === 'frame') continue;
    const cur = frameOf(el, frames);
    if (cur) touched.add(cur.id);
    const has = opts.into?.get(id);
    if (has && frames.has(has)) {
      touched.add(has);
      if (has !== el.frame) patches.set(id, { frame: has });
      continue;
    }
    if (cur && !opts.leave?.has(id)) continue;
    const to = frameAt(list, center(bounds(el)));
    if (to) touched.add(to.id);
    if (to?.id !== el.frame) patches.set(id, { frame: to?.id });
  }
  for (const [id, p] of fitFrames(applied(list, patches), touched)) patches.set(id, p);
  return patches;
}

/** What is in a frame when the person gives it the box `base`: what it has its middle in, and what
 *  its border touches (by more than `touch`), so no picture is cut by it. What then has its middle in
 *  the larger box is in it as well. Not the elements of other frames, not a picture that the whole
 *  frame lies on, and a line or an arrow only by its middle: they reach far. */
export function takenBy(all: CanvasElement[], frameId: string, base: Rect, touch: number): CanvasElement[] {
  const frames = framesById(all);
  const rest: { el: CanvasElement; b: Rect }[] = [];
  const out: CanvasElement[] = [];
  let box = base;
  const take = (el: CanvasElement, b: Rect) => {
    out.push(el);
    box = union([box, b])!;
  };
  for (const el of all) {
    if (el.type === 'frame') continue;
    const cur = frameOf(el, frames);
    if (cur && cur.id !== frameId) continue;
    const b = bounds(el);
    // (A locked one stays where it is: in the frame, or not.)
    if (el.locked) {
      if (cur) take(el, b);
      continue;
    }
    const over = Math.min(b.x + b.w, base.x + base.w) - Math.max(b.x, base.x) > touch && Math.min(b.y + b.h, base.y + base.h) - Math.max(b.y, base.y) > touch;
    if (inRect(center(b), base) || (over && el.type !== 'pen' && el.type !== 'arrow' && !contains(b, base))) take(el, b);
    else rest.push({ el, b });
  }
  for (let more = out.length > 0; more; ) {
    more = false;
    for (let i = rest.length - 1; i >= 0; i--) {
      const { el, b } = rest[i]!;
      if (!inRect(center(b), box) || contains(b, base)) continue;
      take(el, b);
      rest.splice(i, 1);
      more = true;
    }
  }
  return out;
}

/** After the person gave a frame a new box (drawn or resized; base not set): what it takes in now
 *  (takenBy) goes into it, and elements of it that are outside leave it. Then the frame fits its
 *  elements. */
export function rebase(all: CanvasElement[], frameId: string, touch = 0): Patches {
  const f = framesById(all).get(frameId);
  const patches: Patches = new Map();
  if (!f) return patches;
  const has = new Set(takenBy(all, frameId, baseOf(f), touch).map((el) => el.id));
  const touched = new Set([frameId]);
  const not = new Set([frameId]);
  for (const el of all) {
    if (el.type === 'frame') continue;
    if (el.frame === frameId && !has.has(el.id)) {
      const to = frameAt(all, center(bounds(el)), not);
      if (to) touched.add(to.id);
      patches.set(el.id, { frame: to?.id });
    } else if (has.has(el.id) && el.frame !== frameId) patches.set(el.id, { frame: frameId });
  }
  for (const [id, p] of fitFrames(applied(all, patches), touched)) patches.set(id, p);
  return patches;
}

// ---------------------------------------------------------------- drag

/** Dragged elements that go together: the ones of one frame, or the ones in no frame. */
interface Carried {
  ids: string[];
  /** Their boxes at the start of the drag, and the box of all of them. */
  boxes: Rect[];
  start: Rect;
  /** The frame they were in at the start. */
  home: string | null;
  /** The frame that has them now, and stretches with them. */
  at: string | null;
  /** The frame they came over from elsewhere, and since when: it has them in a moment. */
  over: { id: string; since: number } | null;
}

/** The frames during a drag of elements. */
export interface Carry {
  groups: Carried[];
  /** The frames that do not move, the top one first: the box the person gave each, and its box with
   *  only the elements that stay. */
  frames: Map<string, { base: Rect; rest: Rect }>;
  /** The frames that had some of the elements in this drag. */
  touched: Set<string>;
}

const by = (r: Rect, dx: number, dy: number): Rect => ({ ...r, x: r.x + dx, y: r.y + dy });

/** Elements moved by (dx, dy) are over a box: the middle of all of them, and of half of them at least. */
const over = (g: Carried, r: Rect, dx: number, dy: number): boolean =>
  inRect(center(by(g.start, dx, dy)), r) && 2 * g.boxes.filter((b) => inRect(center(by(b, dx, dy)), r)).length >= g.boxes.length;

/** `dragged`: all elements of the drag, with the frames that move and their elements. */
export function carryOf(all: CanvasElement[], dragged: ReadonlySet<string>): Carry {
  const byId = framesById(all);
  const frames: Carry['frames'] = new Map();
  for (const f of [...byId.values()].reverse()) {
    if (dragged.has(f.id)) continue;
    const base = baseOf(f);
    frames.set(f.id, { base, rest: fitBox(base, membersOf(all, f.id).filter((e) => !dragged.has(e.id)).map(bounds)) });
  }
  const groups = new Map<string | null, Carried>();
  for (const el of all) {
    if (el.type === 'frame' || !dragged.has(el.id)) continue;
    const home = frameOf(el, byId)?.id ?? null;
    // (It moves with its frame.)
    if (home && dragged.has(home)) continue;
    const g = groups.get(home) ?? { ids: [], boxes: [], start: { x: 0, y: 0, w: 0, h: 0 }, home, at: home, over: null };
    g.ids.push(el.id);
    g.boxes.push(bounds(el));
    groups.set(home, g);
  }
  const touched = new Set<string>();
  for (const g of groups.values()) {
    g.start = union(g.boxes)!;
    // (A copy that is dragged out of its original lies in the frame of that one.)
    g.at ??= [...frames].find(([, f]) => over(g, f.rest, 0, 0))?.[0] ?? null;
    if (g.at) touched.add(g.at);
  }
  return { groups: [...groups.values()], frames, touched };
}

/** The dragged elements moved by (dx, dy): which frames have them now, and the boxes of those frames.
 *  `now`: ms. `wait`: ask again after so many ms, also when the pointer stays where it is. */
export function carry(c: Carry, dx: number, dy: number, z: number, now: number): { patches: Patches; wait: number | null } {
  let wait: number | null = null;
  const limit = (size: number) => Math.min(LET_GO_MAX_PX / z, Math.max(LET_GO_MIN_PX / z, size * LET_GO));
  for (const g of c.groups) {
    const mid = center(by(g.start, dx, dy));
    /** Where a frame has them. Their own one also where they were (they had stretched it). */
    const zone = (id: string): Rect => {
      const { rest } = c.frames.get(id)!;
      return id === g.home ? union([rest, { ...center(g.start), w: 0, h: 0 }])! : rest;
    };
    const inside = (id: string): boolean => (id === g.home ? inRect(mid, zone(id)) : over(g, zone(id), dx, dy));
    if (g.at && inside(g.at)) {
      g.over = null;
      continue;
    }
    const to = [...c.frames.keys()].find(inside);
    if (to) {
      if (g.over?.id !== to) g.over = { id: to, since: now };
      const left = to === g.home ? 0 : g.over.since + TAKE_MS - now;
      if (left <= 0) {
        g.at = to;
        g.over = null;
        c.touched.add(to);
        continue;
      }
      wait = Math.min(wait ?? Infinity, left);
    } else g.over = null;
    if (!g.at) continue;
    const r = zone(g.at);
    const outX = Math.max(r.x - mid.x, mid.x - r.x - r.w);
    const outY = Math.max(r.y - mid.y, mid.y - r.y - r.h);
    if (outX > limit(r.w) || outY > limit(r.h)) g.at = null;
  }
  const patches: Patches = new Map();
  for (const id of c.touched) {
    const f = c.frames.get(id)!;
    const boxes = c.groups.filter((g) => g.at === id).map((g) => grow(by(g.start, dx, dy), framePad(f.base)));
    patches.set(id, boxProps(f.base, union([f.rest, ...boxes])!));
  }
  return { patches, wait };
}

/** The end of the drag, for `settle`: the frame that has each element, and the ones that left theirs. */
export function carried(c: Carry): { into: Map<string, string>; leave: Set<string> } {
  const into = new Map<string, string>();
  const leave = new Set<string>();
  for (const g of c.groups) {
    const to = g.over?.id ?? g.at;
    for (const id of g.ids) if (to) into.set(id, to);
    else leave.add(id);
  }
  return { into, leave };
}
