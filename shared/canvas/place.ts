/* Where things go on a canvas when nobody drags them there: an agent says "in this frame" or "right
 * of that note" (worker/agentCanvas.ts), and here it gets its place. Pure: boxes in, places out. */

import type { Point, Rect } from './geometry';

export interface Size {
  w: number;
  h: number;
}
export type Side = 'right' | 'left' | 'below' | 'above';

/** Two boxes lie on each other, or are nearer than `gap`. */
export const meets = (a: Rect, b: Rect, gap = 0): boolean => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/** As one reads: row by row. What begins in the upper half of the first one of a row is in it. */
export function asRead<T extends { x: number; y: number; h: number }>(list: readonly T[]): T[] {
  const rows: T[][] = [];
  for (const t of [...list].sort((a, b) => a.y - b.y)) {
    const row = rows.at(-1);
    if (row && t.y < row[0].y + row[0].h / 2) row.push(t);
    else rows.push([t]);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x));
}

/** (Boxes next to each other share a side to the last bit: nothing is taken for a hair.) */
const HAIR = 0.01;

/** The first free place as one reads. The area has a width and goes down as far as it must. */
export function freePlace(taken: readonly Rect[], size: Size, area: { x: number; y: number; w: number }, gap: number): Point {
  const right = area.x + Math.max(area.w, size.w);
  const near = taken.filter((b) => b.x < right + gap && b.x + b.w + gap > area.x && b.y + b.h + gap > area.y).sort((a, b) => a.x - b.x);
  const tops = [...new Set([area.y, ...near.map((b) => b.y + b.h + gap)])].filter((y) => y >= area.y).sort((a, b) => a - b);
  for (const y of tops) {
    let x = area.x;
    for (const b of near) {
      if (b.y - gap >= y + size.h - HAIR || b.y + b.h + gap <= y + HAIR) continue;
      if (b.x - gap >= x + size.w - HAIR) break;
      x = Math.max(x, b.x + b.w + gap);
    }
    if (x + size.w <= right + HAIR) return { x, y };
  }
  return { x: area.x, y: tops.at(-1) ?? area.y };
}

/** Beside a box: next to it, or further the same way when something is there. */
export function besidePlace(taken: readonly Rect[], size: Size, at: Rect, side: Side, gap: number): Point {
  const p =
    side === 'right' ? { x: at.x + at.w + gap, y: at.y }
    : side === 'left' ? { x: at.x - gap - size.w, y: at.y }
    : side === 'below' ? { x: at.x, y: at.y + at.h + gap }
    : { x: at.x, y: at.y - gap - size.h };
  for (let i = 0; i <= taken.length; i++) {
    const on = taken.find((b) => meets({ ...p, ...size }, b, gap - HAIR));
    if (!on) break;
    if (side === 'right') p.x = on.x + on.w + gap;
    else if (side === 'left') p.x = on.x - gap - size.w;
    else if (side === 'below') p.y = on.y + on.h + gap;
    else p.y = on.y - gap - size.h;
  }
  return p;
}

/** Boxes in rows, in their order, from (0, 0); and the size of all of them together. */
export function inRows(sizes: readonly Size[], width: number, gap: number): { at: Point[]; w: number; h: number } {
  let [x, y, high, wide] = [0, 0, 0, 0];
  const at = sizes.map((s) => {
    if (x > 0 && x + s.w > width + HAIR) [x, y, high] = [0, y + high + gap, 0];
    const p = { x, y };
    x += s.w + gap;
    high = Math.max(high, s.h);
    wide = Math.max(wide, x - gap);
    return p;
  });
  return { at, w: wide, h: y + high };
}

/** The width of rows that together are a little wider than high: as wide as so many of the first
 *  ones next to each other. */
export function rowsWidth(sizes: readonly Size[], gap: number): number {
  let best = { width: 0, off: Infinity };
  let width = -gap;
  for (const s of sizes.slice(0, 40)) {
    width += s.w + gap;
    const all = inRows(sizes, width, gap);
    const off = Math.abs(Math.log(all.w / Math.max(1, all.h) / 1.5));
    if (off < best.off) best = { width: all.w, off };
  }
  return best.width;
}

/** Pushes down what stood below a box that reaches further down now (`from` to `to`), and what stands
 *  below that in turn, no further than needed: what was apart keeps that distance, up to `gap`. */
function pushDown(boxes: Map<string, Rect>, from: Rect, to: Rect, gap: number): void {
  // (From the top: what is above a box has its place already.)
  const done: { was: Rect; is: Rect }[] = [{ was: from, is: to }];
  for (const [id, box] of [...boxes].sort((a, b) => a[1].y - b[1].y)) {
    let y = box.y;
    for (const { was, is } of done) {
      const apart = box.y - (was.y + was.h);
      if (apart < -HAIR || is.x >= box.x + box.w - HAIR || box.x >= is.x + is.w - HAIR) continue;
      y = Math.max(y, is.y + is.h + Math.min(gap, Math.max(0, apart)));
    }
    const is = { ...box, y };
    done.push({ was: box, is });
    boxes.set(id, is);
  }
}

/** A box grew (`from` to `to`): what it would lie on now gives way, the same way it grew. `boxes` do
 *  not lie on each other; one that lay on it already stays. Gives how far each one moves. */
export function makeRoom(boxes: ReadonlyMap<string, Rect>, from: Rect, to: Rect, gap: number): Map<string, { dx: number; dy: number }> {
  let now = new Map([...boxes].filter(([, b]) => !meets(from, b)));
  /** The same for each side: the canvas is turned or mirrored so that it is "down". */
  const pass = (turn: (r: Rect) => Rect, back: (r: Rect) => Rect, a: Rect, b: Rect) => {
    const t = new Map([...now].map(([id, r]) => [id, turn(r)]));
    pushDown(t, turn(a), turn(b), gap);
    now = new Map([...t].map(([id, r]) => [id, back(r)]));
  };
  const same = (r: Rect) => r;
  const mirror = (r: Rect) => ({ ...r, y: -r.y - r.h });
  const swap = (r: Rect) => ({ x: r.y, y: r.x, w: r.h, h: r.w });
  const swapMirror = (r: Rect) => mirror(swap(r));
  const swapBack = (r: Rect) => swap(mirror(r));
  // First up and down, for all of its new width; then to the sides.
  if (to.y + to.h > from.y + from.h + HAIR) pass(same, same, from, to);
  if (to.y < from.y - HAIR) pass(mirror, mirror, from, to);
  const tall = { ...from, y: to.y, h: to.h };
  if (to.x + to.w > from.x + from.w + HAIR) pass(swap, swap, tall, to);
  if (to.x < from.x - HAIR) pass(swapMirror, swapBack, tall, to);
  const out = new Map<string, { dx: number; dy: number }>();
  for (const [id, is] of now) {
    const was = boxes.get(id)!;
    if (Math.abs(is.x - was.x) > HAIR || Math.abs(is.y - was.y) > HAIR) out.set(id, { dx: is.x - was.x, dy: is.y - was.y });
  }
  return out;
}

/** Boxes that belong together, also by way of others: what looks like one thing moves as one. */
export function heaps<T extends Rect>(list: readonly T[], together: (a: T, b: T) => boolean): T[][] {
  const rest = new Set(list);
  const out: T[][] = [];
  for (const first of list) {
    if (!rest.delete(first)) continue;
    const heap = [first];
    for (const a of heap) for (const b of rest) if (together(a, b) && rest.delete(b)) heap.push(b);
    out.push(heap);
  }
  return out;
}
