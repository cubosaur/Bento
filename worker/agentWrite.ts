/* What agents change (agentChange.ts says what): the saves, the list of them, and their Undo.
 *
 * One call of a tool is one change: all of it in one trip to the database (a request has only so
 * many questions there), with a row in `agent_changes` that has each thing as it was and as it is.
 * A save touches only the fields that changed and says when (table `edits`, merge.ts), so what a
 * device changed on the same thing meanwhile stays.
 *
 * Undo puts back only what is still as the agent left it. What the person changed since is theirs. */

import type { CanvasElement } from '../shared/canvas/model';
import { canvasSave, saveOf, thingsBack, type ThingsPart } from './canvasParts';
import type { D1, D1Stmt } from './db';

type Row = Record<string, unknown>;

export type Kind = 'item' | 'event' | 'note' | 'tag' | 'routine' | 'board' | 'kanban' | 'column' | 'label' | 'card';

/** One thing before and after. Null: not there. */
export type Part =
  | { kind: Kind; id: string; name: string; before: Row | null; after: Row | null }
  /** The text and the tag of a repeating task, for its open tasks after this day. */
  | { kind: 'spread'; id: string; name: string; day: string; before: Row; after: Row }
  /** How a task repeats (null: not). \`id\` is the one of the repeat. */
  | { kind: 'repeat'; id: string; name: string; item: string; day: string; before: Row | null; after: Row | null }
  /** A routine on a day: 0 nothing, 1 done, 2 a rest day. */
  | { kind: 'mark'; id: string; name: string; day: string; before: number; after: number }
  /** The notes of a week, as they are saved. (Kept for Undo: only the cards that differ, `touched`.) */
  | { kind: 'week'; id: string; name: string; before: string; after: string }
  /** The tag or the participation of an event of a Google calendar. */
  | { kind: 'eventTag' | 'eventRole'; id: string; name: string; before: string | null; after: string | null }
  /** Things on a canvas. */
  | ThingsPart
  /** A thing of the tray of Canvas: { kind, body, device }. */
  | { kind: 'tray'; id: string; name: string; before: Row | null; after: Row | null }
  /** A text at the end of a day of the journal. It is not kept here, only how it can be known again
   *  (`length`, `hash`), so the list of changes never has a word of the journal. */
  | { kind: 'journal'; id: string; name: string; text?: string; length?: number; hash?: string }
  /** A tag that was deleted: what had it has the tag above it now. */
  | { kind: 'tagGone'; id: string; name: string; before: Row; had: Record<string, string[]> };

export interface Change {
  id: string;
  at: string;
  agent: string;
  what: string;
  /** The plugins it was about. */
  plugins: string[];
  undone: boolean;
}

/** The plugin a part belongs to. */
function pluginOf(p: Part): string {
  if (p.kind === 'event' || p.kind === 'eventTag' || p.kind === 'eventRole') return 'calendar';
  if (p.kind === 'note') return (p.after ?? p.before)?.kind === 'achievement' ? 'achievements' : 'meetings';
  if (p.kind === 'tag' || p.kind === 'tagGone') return 'tags';
  if (p.kind === 'journal') return 'journal';
  if (p.kind === 'board' || p.kind === 'things' || p.kind === 'tray') return 'canvas';
  if (p.kind === 'kanban' || p.kind === 'column' || p.kind === 'label' || p.kind === 'card') return 'kanban';
  return p.kind === 'routine' || p.kind === 'mark' ? 'consistency' : 'notes';
}

export interface Writer {
  /** Gives the id of the change, and what of it did not work. */
  write(parts: Part[], what: string[]): Promise<{ id: string; failed: string[] }>;
  list(most: number): Promise<Change[]>;
  /** Null: there is no such change (no id: the last one that stands). A change that is not `undone`
   *  then is about a canvas that is locked now. `only`: an agent asks, and may
   *  change something of these plugins alone. */
  undo(id?: string, only?: string[]): Promise<{ change: Change; left: string[] } | null>;
}

/** What the agent read was changed meanwhile: nothing was saved. */
export class Moved extends Error {}
/** More at once than can be kept for Undo: nothing was saved. */
export class TooMuch extends Error {}

type Call = (path: string, method?: string, body?: unknown) => Promise<Response>;

/** The fields of a thing and their columns. */
const TABLES: Record<Kind, { table: string; cols: Record<string, string> }> = {
  item: { table: 'items', cols: { day: 'day', text: 'text', state: 'state', parentId: 'parent_id', sort: 'sort', tagId: 'tag_id', copyOf: 'copy_of' } },
  event: { table: 'events', cols: { day: 'day', start: 'start_min', end: 'end_min', title: 'title', location: 'location', tagId: 'tag_id', repeat: 'repeat', until: 'until', role: 'role', endDay: 'end_day', origin: 'origin', skip: 'skip' } },
  note: { table: 'notes', cols: { kind: 'kind', day: 'day', title: 'title', body: 'body', tagId: 'tag_id', eventId: 'event_id', start: 'start_min' } },
  tag: { table: 'tags', cols: { name: 'name', parentId: 'parent_id', color: 'color', sort: 'sort' } },
  // (Without a mark for deleted: a routine that goes has a last day, `until`.)
  routine: { table: 'routines', cols: { name: 'name', cadence: 'cadence', times: 'times', sort: 'sort', first: 'first_day', until: 'until' } },
  /** A canvas: its name, group and tag. What is on it: `things`. */
  board: { table: 'canvases', cols: { name: 'name', groupId: 'group_id', tagId: 'tag_id' } },
  /** The boards of the plugin Board. What is in one that was deleted stays as it is, and shows again with it. */
  kanban: { table: 'kanban_boards', cols: { name: 'name', sort: 'sort' } },
  column: { table: 'kanban_columns', cols: { boardId: 'board_id', name: 'name', sort: 'sort' } },
  label: { table: 'kanban_labels', cols: { boardId: 'board_id', name: 'name', color: 'color', sort: 'sort' } },
  card: { table: 'kanban_cards', cols: { columnId: 'column_id', title: 'title', text: 'text', steps: 'steps', labelId: 'label_id', was: 'was', sort: 'sort' } },
};
const DEVICE = 'agent';
/** How long what an agent changed is kept. */
export const CHANGES_KEPT_DAYS = 400;

const sha256 = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const list = (v: unknown) => (Array.isArray(v) && v.length ? v : null);
/** A field as its column has it. (The days left out of an event are a list; none is no list. The
 *  sub-tasks of a card are always one.) */
const toColumn = (field: string, v: unknown) => (field === 'steps' ? JSON.stringify(v ?? []) : field === 'skip' ? (list(v) ? JSON.stringify(v) : null) : (v ?? null));
const fromColumn = (field: string, v: unknown) => (field === 'steps' ? JSON.parse(String(v)) : field === 'skip' && typeof v === 'string' ? list(JSON.parse(v)) : (v ?? null));
const fieldOf = (field: string, v: unknown) => (field === 'steps' ? (v ?? []) : field === 'skip' ? list(v) : (v ?? null));

function changed(kind: Kind, from: Row | null, to: Row): string[] {
  return Object.keys(TABLES[kind].cols).filter((f) => f in to && (!from || !same(fieldOf(f, from[f]), fieldOf(f, to[f]))));
}

/** A change (`c`) of a canvas that is locked now: its words are not told, and not exported. */
export const ON_LOCKED = `(c.plugins LIKE '%"canvas"%' AND EXISTS (SELECT 1 FROM json_each(c.parts) AS p JOIN canvases AS b ON b.id = json_extract(p.value, '$.id') WHERE b.locked = 1))`;

/** `open`: what is behind the PIN of Canvas, or of the journal, may be told and changed (the person gave
 *  the PIN, or opened it to agents). */
export function writer(db: D1, call: Call, agent: string, { canvas: open, journal }: { canvas: boolean; journal: boolean }): Writer {
  /** When these fields were changed, for the devices that change them too (merge.ts). */
  const edited = (kind: string, id: string, fields: string[], now: string): D1Stmt =>
    db
      .prepare('INSERT INTO edits (kind, id, times, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (kind, id) DO UPDATE SET times = json_patch(times, excluded.times), updated_at = excluded.updated_at')
      .bind(kind, id, JSON.stringify(Object.fromEntries(fields.map((f) => [f, [Date.parse(now), DEVICE]]))), now);

  /** The save of one thing: `from` as it is there now (null: not there, or deleted). */
  function save(kind: Kind, id: string, from: Row | null, to: Row | null, now: string): D1Stmt[] {
    const { table, cols } = TABLES[kind];
    if (!to) return [db.prepare(`UPDATE ${table} SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL`).bind(now, id)];
    const fields = changed(kind, from, to);
    if (!fields.length) return [];
    const back = kind === 'routine' ? '' : ', deleted_at = NULL';
    const values = fields.map((f) => toColumn(f, to[f]));
    const set = fields.map((f, i) => `${cols[f]} = ?${i + 3}`).join(', ');
    // (When what is on a canvas changed last: a new one has that too.)
    const [at, now1] = kind === 'board' ? ['created_at, updated_at, changed_at', '?1, ?1, ?1'] : ['created_at, updated_at', '?1, ?1'];
    const stmt = from
      ? db.prepare(`UPDATE ${table} SET ${set}, updated_at = ?1${back} WHERE id = ?2`).bind(now, id, ...values)
      : db
          .prepare(`INSERT INTO ${table} (${at}, id, ${fields.map((f) => cols[f]).join(', ')}) VALUES (${now1}, ?2, ${fields.map((_, i) => `?${i + 3}`).join(', ')}) ON CONFLICT (id) DO UPDATE SET ${set}, updated_at = ?1${back}`)
          .bind(now, id, ...values);
    return kind === 'board' ? [stmt] : [stmt, edited(kind, id, fields, now)];
  }

  /** A thing goes into the tray, or out of it. */
  const tray = (id: string, to: Row | null, now: string): D1Stmt =>
    to
      ? db.prepare('INSERT INTO canvas_tray (id, kind, body, device, created_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (id) DO UPDATE SET deleted_at = NULL').bind(id, to.kind, JSON.stringify(to.body), to.device ?? DEVICE, now)
      : db.prepare('UPDATE canvas_tray SET deleted_at = ?1 WHERE id = ?2 AND deleted_at IS NULL').bind(now, id);

  /** The same as putItem does for a repeating task (`spread`). */
  const spread = (id: string, day: string, from: Row, to: Row, now: string): D1Stmt[] => [
    db.prepare('UPDATE series SET text = ?1, tag_id = ?2, updated_at = ?3 WHERE id = ?4 AND deleted_at IS NULL AND text = ?5').bind(to.text, to.tagId ?? null, now, id, from.text),
    db.prepare("UPDATE items SET text = ?1, tag_id = ?2, updated_at = ?3 WHERE series_id = ?4 AND day > ?5 AND state = 'open' AND deleted_at IS NULL AND text = ?6 AND tag_id IS ?7").bind(to.text, to.tagId ?? null, now, id, day, from.text, from.tagId ?? null),
  ];

  const mark = (id: string, day: string, state: number, now: string): D1Stmt[] => [
    state
      ? db.prepare('INSERT INTO routine_marks (routine_id, day, state, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (routine_id, day) DO UPDATE SET state = ?3, updated_at = ?4').bind(id, day, state, now)
      : db.prepare('DELETE FROM routine_marks WHERE routine_id = ?1 AND day = ?2').bind(id, day),
    edited('mark', `${id}:${day}`, ['state'], now),
  ];

  async function ok(res: Response): Promise<Response> {
    if (res.ok) return res;
    throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `answered ${res.status}`);
  }

  /** What has a route of its own that does more than one row. */
  async function byRoute(p: Part, to: 'before' | 'after'): Promise<void> {
    if (p.kind === 'repeat') {
      const rule = p[to];
      await ok(rule ? await call(`/api/series/${p.id}`, 'PUT', { itemId: p.item, ...rule }) : await call(`/api/series/${p.id}?from=${p.day}`, 'DELETE'));
    } else if (p.kind === 'eventTag' || p.kind === 'eventRole') {
      const [path, name] = p.kind === 'eventTag' ? ['/api/event-tags', 'tags'] : ['/api/event-roles', 'roles'];
      const value = p[to];
      const other = p[to === 'after' ? 'before' : 'after'];
      // (Only this one: the server puts what differs from `_base` into what it has.)
      await ok(await call(path, 'PUT', { [name]: value ? { [p.id]: value } : {}, _base: { [name]: other ? { [p.id]: other } : {} } }));
    } else if (p.kind === 'tagGone') await ok(await call(`/api/tags/${p.id}`, 'DELETE'));
  }

  async function write(parts: Part[], what: string[]): Promise<{ id: string; failed: string[] }> {
    // (A row of the database has at most 2 MB.)
    const marks = new Map<Part, object>();
    for (const p of parts) if (p.kind === 'journal') marks.set(p, { kind: p.kind, id: p.id, name: p.name, length: p.text!.length, hash: await sha256(p.text!) });
    const kept = JSON.stringify(parts.map((p) => marks.get(p) ?? ( (p.kind === 'week' ? { ...p, ...touched(p.before, p.after) } : p.kind === 'things' ? { ...p, save: undefined, rev: undefined } : p))));
    if (kept.length > 1_500_000 || parts.some((p) => p.kind === 'things' && JSON.stringify(p.save!.set).length > 1_800_000)) throw new TooMuch();
    const now = new Date().toISOString();
    const id = [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const stmts: D1Stmt[] = [];
    for (const p of parts) {
      if (p.kind in TABLES) {
        const t = p as Extract<Part, { kind: Kind }>;
        stmts.push(...save(t.kind, t.id, t.before, t.after, now));
      } else if (p.kind === 'spread') stmts.push(...spread(p.id, p.day, p.before, p.after, now));
      else if (p.kind === 'mark') stmts.push(...mark(p.id, p.day, p.after, now));
      else if (p.kind === 'things') stmts.push(...canvasSave(db, p.id, p.save!, now));
      else if (p.kind === 'tray') stmts.push(tray(p.id, p.after, now));
      else if (p.kind === 'journal') {
        stmts.push(
          db
            .prepare("INSERT INTO journal (day, body, created_at, updated_at) VALUES (?1, ?2, ?3, ?3) ON CONFLICT (day) DO UPDATE SET body = iif(trim(body, ' ' || char(10)) = '', ?2, rtrim(body, ' ' || char(10)) || char(10) || char(10) || ?2), updated_at = ?3")
            .bind(p.id, p.text, now),
          edited('journal', p.id, ['body'], now),
        );
      }
    }
    // (The notes of a week have a number of their save: another device may be ahead.)
    const savedWeeks: Extract<Part, { kind: 'week' }>[] = [];
    for (const p of parts) {
      if (p.kind !== 'week') continue;
      if (await saveWeek(p.id, p.before, p.after)) savedWeeks.push(p);
      else {
        for (const s of savedWeeks) await saveWeek(s.id, s.after, s.before);
        throw new Moved();
      }
    }
    // (A canvas that was changed or locked since the agent read it: not over that.)
    for (const p of parts) {
      if (p.kind !== 'things' || p.rev === undefined) continue;
      if (!(await db.prepare('UPDATE canvases SET rev = rev + 1 WHERE id = ?1 AND rev = ?2 AND (locked = 0 OR ?3) AND deleted_at IS NULL RETURNING id').bind(p.id, p.rev, open ? 1 : 0).first())) {
        for (const s of savedWeeks) await saveWeek(s.id, s.after, s.before);
        throw new Moved();
      }
    }
    stmts.push(db.prepare('INSERT INTO agent_changes (id, at, agent, what, parts, plugins, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?2)').bind(id, now, agent, what.join('\n'), kept, JSON.stringify([...new Set(parts.map(pluginOf))])));
    await db.batch(stmts);
    const failed: string[] = [];
    for (const p of parts) {
      try {
        await byRoute(p, 'after');
      } catch (err) {
        failed.push(`${p.name}: ${err instanceof Error ? err.message : 'it did not work'}`);
      }
    }
    return { id, failed };
  }

  async function saveWeek(week: string, from: string, to: string): Promise<boolean> {
    const page = await db.prepare('SELECT body, revision FROM week_pages WHERE week = ?').bind(week).first<{ body: string; revision: number }>();
    if ((page?.body ?? '') !== from) return false;
    await ok(await call(`/api/pages/${week}`, 'PUT', { body: to, baseRevision: page?.revision ?? 0 }));
    return true;
  }

  // ---------- the list, and Undo ----------

  interface Kept { id: string; at: string; agent: string; what: string; plugins: string; parts: string; undone_at: string | null; shut?: number }
  const out = (r: Kept): Change => ({ id: r.id, at: r.at, agent: r.agent, what: r.shut && !open ? 'Something on a canvas that is locked now' : r.what, plugins: JSON.parse(r.plugins) as string[], undone: !!r.undone_at });

  async function changes(most: number): Promise<Change[]> {
    return (await db.prepare(`SELECT id, at, agent, what, plugins, '' AS parts, undone_at, ${ON_LOCKED} AS shut FROM agent_changes AS c ORDER BY at DESC LIMIT ?`).bind(most).all<Kept>()).results.map(out);
  }

  /** These things as they are now; the ones that are not there (or deleted) are missing. */
  async function thingsNow(kind: Kind, ids: string[]): Promise<Map<string, Row>> {
    const { table, cols } = TABLES[kind];
    const rows = (await db.prepare(`SELECT * FROM ${table} WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all<Row>()).results;
    return new Map(rows.filter((r) => !r.deleted_at).map((r) => [String(r.id), Object.fromEntries(Object.entries(cols).map(([f, c]) => [f, fromColumn(f, r[c])]))]));
  }

  /** The boards and columns an agent made that hold something of somebody else since: a card or a column
   *  that is new there, or one of its own that was changed after `at`. A board that stays keeps its columns. */
  async function kanbanHeld(parts: Part[], at: string): Promise<string[]> {
    const made = (kind: Kind) => JSON.stringify(parts.filter((p) => p.kind === kind && !('before' in p && p.before)).map((p) => p.id));
    const [boards, columns] = [made('kanban'), made('column')];
    if (boards === '[]' && columns === '[]') return [];
    const inside = (list: string) => `IN (SELECT value FROM json_each(${list}))`;
    const theirs = JSON.stringify(parts.filter((p) => p.kind === 'card' || p.kind === 'column').map((p) => p.id));
    const rows = (
      await db
        .prepare(
          `SELECT c.board_id AS board, c.id AS col FROM kanban_columns AS c JOIN kanban_cards AS k ON k.column_id = c.id AND k.deleted_at IS NULL
            WHERE c.deleted_at IS NULL AND (c.id ${inside('?2')} OR c.board_id ${inside('?1')}) AND (k.id NOT ${inside('?3')} OR k.updated_at > ?4)
           UNION SELECT board_id, NULL FROM kanban_columns WHERE deleted_at IS NULL AND board_id ${inside('?1')} AND (id NOT ${inside('?3')} OR updated_at > ?4)`,
        )
        .bind(boards, columns, theirs, at)
        .all<{ board: string; col: string | null }>()
    ).results;
    const held = new Set(rows.flatMap((r) => (boards.includes(`"${r.board}"`) ? [r.board, r.col] : [r.col])).filter((x): x is string => !!x));
    for (const p of parts) if (p.kind === 'column' && p.after && held.has(String(p.after.boardId))) held.add(p.id);
    return [...held];
  }

  async function undo(id?: string, only?: string[]): Promise<{ change: Change; left: string[] } | null> {
    if (!id || only) {
      const may = (c: Change) => !only || c.plugins.every((p) => only.includes(p));
      id = (await changes(200)).find((c) => (id ? c.id === id : !c.undone) && may(c))?.id;
      if (!id) return null;
    }
    const row = await db.prepare(`SELECT c.*, ${ON_LOCKED} AS shut FROM agent_changes AS c WHERE id = ?`).bind(id).first<Kept>();
    if (!row) return null;
    if (row.undone_at) return { change: out(row), left: [] };
    // What was done to a canvas that was locked since stays as it is: it is behind the PIN.
    if (row.shut && !open) return { change: out(row), left: ['a canvas that is locked'] };
    if (!journal && (JSON.parse(row.plugins) as string[]).includes('journal')) return { change: out(row), left: ['the journal, which is locked'] };
    const parts = (JSON.parse(row.parts) as Part[]).reverse();
    const now = new Date().toISOString();
    const left: string[] = [];
    const stmts: D1Stmt[] = [];
    // First how a task repeats: that makes and removes tasks.
    for (const p of parts) {
      if (p.kind !== 'repeat' && p.kind !== 'eventTag' && p.kind !== 'eventRole') continue;
      try {
        await byRoute(p, 'before');
      } catch {
        left.push(p.name);
      }
    }
    const tagsBack: Extract<Part, { kind: 'tagGone' }>[] = [];
    const tagsOut: string[] = [];
    const here = new Map<Kind, Map<string, Row>>();
    for (const kind of Object.keys(TABLES) as Kind[]) {
      const ids = parts.filter((p) => p.kind === kind).map((p) => p.id);
      if (ids.length) here.set(kind, await thingsNow(kind, ids));
    }
    // A task the agent made that has sub-tasks of somebody else now stays.
    const mine = new Set(parts.filter((p) => p.kind === 'item').map((p) => p.id));
    const kids = mine.size ? (await db.prepare('SELECT id, parent_id FROM items WHERE deleted_at IS NULL AND parent_id IN (SELECT value FROM json_each(?))').bind(JSON.stringify([...mine])).all<{ id: string; parent_id: string }>()).results : [];
    const holds = new Set(kids.filter((k) => !mine.has(k.id)).map((k) => k.parent_id));
    // A canvas the agent made stays while something is on it that this Undo does not take.
    for (const p of parts) {
      if (p.kind !== 'board' || p.before || parts.some((x) => x.kind === 'things' && x.id === p.id)) continue;
      if (await db.prepare('SELECT 1 FROM canvas_items WHERE canvas_id = ? AND deleted = 0 LIMIT 1').bind(p.id).first()) holds.add(p.id);
    }
    for (const id of await kanbanHeld(parts, row.at)) holds.add(id);
    for (const p of parts) {
      if (p.kind in TABLES) {
        const t = p as Extract<Part, { kind: Kind }>;
        const is = here.get(t.kind)!.get(t.id) ?? null;
        if (!t.after) {
          // The agent deleted it: it comes back, unless somebody brought it back already.
          if (!is) stmts.push(...save(t.kind, t.id, null, t.before, now));
          continue;
        }
        if (!is) {
          if (t.before) left.push(t.name);
          continue;
        }
        const touched = changed(t.kind, t.before, t.after);
        const still = touched.filter((f) => same(fieldOf(f, is[f]), fieldOf(f, t.after![f])));
        if (!t.before) {
          // The agent made it: it goes, unless it was changed since.
          if (still.length < touched.length || holds.has(t.id)) {
            left.push(t.name);
            // (The sub-tasks come first here: one that stays keeps its task.)
            if (t.kind === 'item' && is.parentId) holds.add(String(is.parentId));
          }
          // (What has the tag now gets the one above it.)
          else if (t.kind === 'tag') tagsOut.push(t.id);
          else stmts.push(...(t.kind === 'routine' ? save('routine', t.id, is, { ...is, until: is.first }, now) : save(t.kind, t.id, is, null, now)));
          continue;
        }
        if (still.length < touched.length) left.push(t.name);
        stmts.push(...save(t.kind, t.id, is, { ...is, ...Object.fromEntries(still.map((f) => [f, t.before![f] ?? null])) }, now));
      } else if (p.kind === 'spread') stmts.push(...spread(p.id, p.day, p.after, p.before, now));
      else if (p.kind === 'mark') {
        const is = (await db.prepare('SELECT state FROM routine_marks WHERE routine_id = ?1 AND day = ?2').bind(p.id, p.day).first<{ state: number }>())?.state ?? 0;
        if (is === p.after) stmts.push(...mark(p.id, p.day, p.before, now));
        else left.push(p.name);
      } else if (p.kind === 'things') {
        const rows = (await db.prepare('SELECT body FROM canvas_items WHERE canvas_id = ? AND deleted = 0').bind(p.id).all<{ body: string }>()).results;
        const was = new Map(rows.map((r) => JSON.parse(r.body) as CanvasElement).map((el) => [el.id, el]));
        const back = thingsBack(p, was);
        if (back.left) left.push(p.name);
        const way = saveOf(was, back.now);
        if (way.set.length || way.del.length) stmts.push(...canvasSave(db, p.id, way, now));
        // (A canvas the agent made stays while something of the person is on it.)
        if (back.now.size) holds.add(p.id);
      } else if (p.kind === 'tray') stmts.push(tray(p.id, p.before, now));
      else if (p.kind === 'journal') {
        const n = p.length!;
        const body = (await db.prepare('SELECT body FROM journal WHERE day = ?').bind(p.id).first<{ body: string }>())?.body ?? '';
        // (Only while it still stands at the end, letter by letter.)
        const before = body.slice(0, -n);
        const stands = body.length >= n && /(^|\n\n)$/.test(before) && (await sha256(body.slice(-n))) === p.hash;
        const rest = before.replace(/\s+$/, '');
        // (And only if nobody saved it since it was read here.)
        const gone = stands && (await (rest ? db.prepare('UPDATE journal SET body = ?2, updated_at = ?3 WHERE day = ?1 AND body = ?4 RETURNING day').bind(p.id, rest, now, body) : db.prepare('DELETE FROM journal WHERE day = ?1 AND body = ?2 RETURNING day').bind(p.id, body)).first());
        if (gone) stmts.push(edited('journal', p.id, ['body'], now));
        else left.push(p.name);
      }
      else if (p.kind === 'week') {
        const page = await db.prepare('SELECT body FROM week_pages WHERE week = ?').bind(p.id).first<{ body: string }>();
        const is = page?.body ?? '';
        const back = cardsBack(p.before, p.after, is);
        if (back.left) left.push(p.name);
        if (back.body !== is) await saveWeek(p.id, is, back.body);
      } else if (p.kind === 'tagGone') {
        const to = p.before.parentId ?? null;
        stmts.push(...save('tag', p.id, null, p.before, now));
        const COLUMN: Record<string, string> = { tags: 'parent_id', items: 'tag_id', series: 'tag_id', events: 'tag_id', notes: 'tag_id', canvases: 'tag_id' };
        for (const [table, ids] of Object.entries(p.had)) {
          if (!COLUMN[table] || !ids.length) continue;
          stmts.push(db.prepare(`UPDATE ${table} SET ${COLUMN[table]} = ?1, updated_at = ?2 WHERE ${COLUMN[table]} IS ?3 AND id IN (SELECT value FROM json_each(?4))`).bind(p.id, now, to, JSON.stringify(ids)));
        }
        // The calendars of Google and their events are no rows: after the tag is there again.
        tagsBack.push(p);
      }
    }
    stmts.push(db.prepare('UPDATE agent_changes SET undone_at = ?1, updated_at = ?1 WHERE id = ?2').bind(now, row.id));
    await db.batch(stmts);
    for (const id of tagsOut) await ok(await call(`/api/tags/${id}`, 'DELETE'));
    for (const p of tagsBack) {
      const to = (p.before.parentId ?? null) as string | null;
      const boot = (await (await ok(await call('/api/boot'))).json()) as { calendars: { id: string; tagId: string | null }[]; eventTags: Record<string, string> };
      for (const c of boot.calendars) if (p.had.calendars?.includes(c.id) && c.tagId === to) await ok(await call(`/api/calendars/${c.id}`, 'PUT', { tagId: p.id }));
      const uids = (p.had.eventTags ?? []).filter((uid) => (boot.eventTags[uid] ?? null) === to);
      if (uids.length) await ok(await call('/api/event-tags', 'PUT', { tags: Object.fromEntries(uids.map((u) => [u, p.id])), _base: { tags: to ? Object.fromEntries(uids.map((u) => [u, to])) : {} } }));
    }
    return { change: { ...out(row), undone: true }, left: [...new Set(left)] };
  }

  return { write, list: changes, undo };
}

const cardsIn = (body: string): Row[] => {
  try {
    const c = (JSON.parse(body) as { cards?: unknown }).cards;
    return Array.isArray(c) ? (c as Row[]) : [];
  } catch {
    return [];
  }
};
const byId = (l: Row[]) => new Map(l.map((c) => [c.id, c]));

/** Of the notes of a week before and after a change: only the cards that are not the same, and
 *  where the ones before stood. */
export function touched(before: string, after: string): { before: string; after: string } {
  const [was, did] = [cardsIn(before), cardsIn(after)];
  const [wasBy, didBy] = [byId(was), byId(did)];
  return {
    before: JSON.stringify({ cards: was.flatMap((c, at) => (same(c, didBy.get(c.id)) ? [] : [{ at, card: c }])) }),
    after: JSON.stringify({ cards: did.filter((c) => !same(c, wasBy.get(c.id))) }),
  };
}

/** The notes of a week without what an agent changed (`touched`): card by card, and only the cards
 *  that are still as it left them. `left`: one was not. */
export function cardsBack(before: string, after: string, now: string): { body: string; left: boolean } {
  const was = cardsIn(before) as unknown as { at: number; card: Row }[];
  const [wasBy, didBy] = [byId(was.map((w) => w.card)), byId(cardsIn(after))];
  let left = false;
  const next = cardsIn(now).flatMap((c) => {
    const did = didBy.get(c.id);
    if (!did) return [c];
    if (!same(c, did)) {
      left = true;
      return [c];
    }
    const old = wasBy.get(c.id);
    return old ? [old] : [];
  });
  // What it deleted comes back at its place.
  for (const { at, card } of was) if (!didBy.has(card.id) && !next.some((c) => c.id === card.id)) next.splice(Math.min(at, next.length), 0, card);
  return { body: next.length ? JSON.stringify({ v: 3, cards: next }) : '', left };
}
