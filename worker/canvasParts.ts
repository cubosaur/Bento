/* What a change of an agent does to a canvas: the save, what is kept of it for Undo, and the way back
 * (agentWrite.ts). A thing on a canvas is one object that is saved whole; kept are only the fields
 * that changed, so what the person changed on the same thing since stays. */

import { coverOf, wordsOf } from '../shared/canvas/coverData';
import { baseOf, fitFrames } from '../shared/canvas/frames';
import { backToFront, type Rect } from '../shared/canvas/geometry';
import type { CanvasElement, FrameElement } from '../shared/canvas/model';
import type { D1, D1Stmt } from './db';

type Fields = Record<string, unknown>;

export interface Save {
  set: unknown[];
  del: string[];
  /** Null: as they are. */
  cover: string | null;
  words: string | null;
}

/** The things of a canvas that an agent changed; null: not there. A field that was not there is
 *  null. (`save` and `rev` are not kept.) */
export interface ThingsPart {
  kind: 'things';
  /** The canvas. */
  id: string;
  name: string;
  before: Record<string, Fields | null>;
  after: Record<string, Fields | null>;
  save?: Save;
  /** The number of the save the agent saw: another one meanwhile, and nothing is saved. */
  rev?: number;
}

/** The save of things on a canvas: the same few statements for any number of them. */
export function canvasSave(db: D1, id: string, { set, del, cover, words }: Save, now: string): D1Stmt[] {
  return [
    db.prepare('UPDATE canvases SET rev = rev + 1, cover = coalesce(?2, cover), words = coalesce(?3, words), changed_at = ?4, updated_at = ?4 WHERE id = ?1').bind(id, cover, words, now),
    db
      .prepare(
        `INSERT INTO canvas_items (canvas_id, id, body, rev, deleted, updated_at)
         SELECT ?1, json_extract(value, '$.id'), value, (SELECT rev FROM canvases WHERE id = ?1), 0, ?3 FROM json_each(?2) WHERE true
         ON CONFLICT (canvas_id, id) DO UPDATE SET body = excluded.body, rev = excluded.rev, deleted = 0, updated_at = excluded.updated_at`,
      )
      .bind(id, JSON.stringify(set), now),
    db
      .prepare(
        `UPDATE canvas_items SET deleted = 1, rev = (SELECT rev FROM canvases WHERE id = ?1), updated_at = ?3
         WHERE canvas_id = ?1 AND deleted = 0 AND id IN (SELECT value FROM json_each(?2))`,
      )
      .bind(id, JSON.stringify(del), now),
  ];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const near = (a: Rect, b: Rect) => (['x', 'y', 'w', 'h'] as const).every((k) => Math.abs(a[k] - b[k]) < 0.01);
/** What a page works out itself (the size of a text, the box of an arrow, how far a frame grew):
 *  no change of the person. */
const MEASURED: Partial<Record<CanvasElement['type'], string[]>> = { text: ['w', 'h'], arrow: ['x', 'y', 'w', 'h'], frame: ['x', 'y', 'w', 'h', 'base'] };
const isBase = (v: unknown): v is Rect => !!v && typeof v === 'object' && 'w' in v;

/** Where a thing is: one field, since half of it is no place. */
interface Spot { x: number; y: number; frame: string | null }
const isSpot = (v: unknown): v is Spot => !!v && typeof v === 'object' && 'frame' in v;
const sameField = (a: unknown, b: unknown): boolean =>
  isBase(a) && isBase(b) ? near(a, b) : isSpot(a) && isSpot(b) ? a.frame === b.frame && Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01 : same(a, b);

/** The fields of a thing that Undo looks at; of a frame its box is the one the person gave it. */
function fieldsOf(el: CanvasElement): Fields {
  const out: Fields = { ...el };
  if (el.type === 'frame') {
    for (const k of ['x', 'y', 'w', 'h']) delete out[k];
    out.base = baseOf(el);
  } else if (el.type !== 'arrow') {
    for (const k of ['x', 'y', 'frame']) delete out[k];
    out.spot = { x: el.x, y: el.y, frame: el.frame ?? null } satisfies Spot;
  }
  return out;
}

export function saveOf(was: ReadonlyMap<string, CanvasElement>, now: ReadonlyMap<string, CanvasElement>): Save {
  const all = [...now.values()].sort(backToFront);
  return {
    set: all.filter((el) => !same(was.get(el.id), el)),
    del: [...was.keys()].filter((id) => !now.has(id)),
    cover: JSON.stringify(coverOf(all)),
    words: wordsOf(all),
  };
}

export function thingsPart(id: string, name: string, was: ReadonlyMap<string, CanvasElement>, now: ReadonlyMap<string, CanvasElement>, rev?: number): ThingsPart | null {
  const save = saveOf(was, now);
  if (!save.set.length && !save.del.length) return null;
  const part: ThingsPart = { kind: 'things', id, name, before: {}, after: {}, save, rev };
  for (const el of save.set as CanvasElement[]) {
    const old = was.get(el.id);
    if (!old) {
      part.before[el.id] = null;
      part.after[el.id] = { ...el };
      continue;
    }
    const [a, b] = [fieldsOf(old), fieldsOf(el)];
    const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !sameField(a[k], b[k]));
    // (A frame that only grew around its things fits itself again.)
    if (!fields.length) continue;
    part.before[el.id] = Object.fromEntries(fields.map((k) => [k, a[k] ?? null]));
    part.after[el.id] = Object.fromEntries(fields.map((k) => [k, b[k] ?? null]));
  }
  for (const gone of save.del) {
    part.before[gone] = { ...was.get(gone)! };
    part.after[gone] = null;
  }
  return part;
}

/** The canvas without that change: only what is still as the agent left it goes back. `left`:
 *  something was not. */
export function thingsBack(part: ThingsPart, was: ReadonlyMap<string, CanvasElement>): { now: Map<string, CanvasElement>; left: boolean } {
  const now = new Map(was);
  const frames = new Set<string>();
  let left = false;
  const touch = (el: CanvasElement | undefined) => {
    if (el?.type === 'frame') frames.add(el.id);
    else if (el?.frame) frames.add(el.frame);
  };
  for (const [id, after] of Object.entries(part.after)) {
    const before = part.before[id];
    const is = now.get(id);
    touch(is);
    if (!after) {
      // The agent deleted it: it comes back, unless somebody brought it back already.
      if (!is) now.set(id, before as unknown as CanvasElement);
    } else if (!is) {
      if (before) left = true;
    } else if (!before) {
      const own = fieldsOf(is);
      const made = fieldsOf(after as unknown as CanvasElement);
      const skip = MEASURED[is.type] ?? [];
      const still = Object.keys(made).every((k) => (k !== 'base' && skip.includes(k)) || sameField(own[k], made[k]));
      if (still) now.delete(id);
      else left = true;
    } else {
      const own = fieldsOf(is);
      const next = { ...is } as unknown as Fields;
      for (const k of Object.keys(after)) {
        const spot = before[k];
        if (!sameField(own[k], after[k])) {
          if (!MEASURED[is.type]?.includes(k) || k === 'base') left = true;
        } else if (k === 'base' && is.type === 'frame') {
          Object.assign(next, before[k]);
          delete next.base;
        } else if (isSpot(spot)) {
          Object.assign(next, { x: spot.x, y: spot.y });
          if (spot.frame) next.frame = spot.frame;
          else delete next.frame;
        } else if (before[k] === null) delete next[k];
        else next[k] = before[k];
      }
      now.set(id, next as unknown as CanvasElement);
    }
    touch(now.get(id));
  }
  for (const [id, p] of fitFrames([...now.values()], frames)) {
    const f = { ...now.get(id)!, ...p } as FrameElement;
    if (!f.base) delete f.base;
    now.set(id, f);
  }
  return { now, left };
}
