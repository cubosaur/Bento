import { onAgentChange } from '../../lib/agents';
import { call, newId } from '../../lib/api';
import { equal, own, pendingOf, queue, ready, Shadow } from '../../lib/outbox';
import { Signal } from '../../lib/signal';
import { Changes, copyGet, copyPut } from '../../lib/store';
import { TAG_COLOR_NEXT } from '../../lib/tags';
import { remember, type About } from '../../lib/undo';
import { cardsOf, columnsOf, doneOf, FIRST_COLUMNS, inOrder, labelsOf, NO_BOARDS, placeAt, type Board, type Boards, type Card, type Column, type Label, type Step } from '../../../shared/kanban';
import { setView, view } from './prefs';

export { cardsOf, columnsOf, doneOf, inOrder, labelsOf, type Board, type Boards, type Card, type Column, type Label, type Step };

/* The boards (worker/index.ts: boards; tables `kanban_…`). All of them are in memory, with a copy on
 * the device (lib/store.ts): the copy shows at once, then what the server says, except what changed
 * here since. Each thing is saved alone and at once, and what the person does is one step of Undo.
 *
 * A deleted board or column keeps what is in it: that shows nowhere, and is there again when Undo
 * puts the board or the column back. */

interface Things {
  boards: Board;
  columns: Column;
  labels: Label;
  cards: Card;
}
type Part = keyof Things;
const PARTS: Part[] = ['boards', 'columns', 'labels', 'cards'];

export const data = new Signal<Boards>(NO_BOARDS);
/** 'loading' until the copy or the server gave the boards; 'error': neither did. */
export const state = new Signal<'loading' | 'ready' | 'error'>('loading');

const COPY = 'kanban';
const changes = new Changes();
const shadows = { boards: new Shadow<Board>(), columns: new Shadow<Column>(), labels: new Shadow<Label>(), cards: new Shadow<Card>() } as { [P in Part]: Shadow<Things[P]> };

let copyTimer = 0;
function set(next: Boards): void {
  data.set(next);
  window.clearTimeout(copyTimer);
  copyTimer = window.setTimeout(() => copyPut(COPY, data.value), 500);
}

const listIn = <P extends Part>(d: Boards, part: P) => d[part] as unknown as Things[P][];
const find = <P extends Part>(part: P, id: string): Things[P] | undefined => listIn(data.value, part).find((x) => x.id === id);

function withThing<P extends Part>(d: Boards, part: P, id: string, thing: Things[P] | null): Boards {
  const list = listIn(d, part);
  const next = !thing ? list.filter((x) => x.id !== id) : list.some((x) => x.id === id) ? list.map((x) => (x.id === id ? thing : x)) : [...list, thing];
  return { ...d, [part]: next };
}

// ---------- what waits here, and other windows ----------

const keyOf = (part: Part, id = '') => `kanban-${part}:${id}`;

/** What was read, with what this device changed and has not sent yet. */
function withWaiting(d: Boards): Boards {
  for (const part of PARTS) for (const [id, thing] of pendingOf(keyOf(part))) d = withThing(d, part, id, thing as Card | null);
  return d;
}
for (const part of PARTS)
  own(keyOf(part), {
    changes,
    as: (id) => `${part}:${id}`,
    apply: (id, thing) => {
      (shadows[part] as Shadow<Things[Part]>).set(id, thing as Card | null);
      set(withThing(data.value, part, id, thing as Card | null));
    },
  });

// ---------- reading ----------

let answered = false;
let reading = false;

const isBoards = (v: unknown): v is Boards => !!v && typeof v === 'object' && PARTS.every((p) => Array.isArray((v as Boards)[p]));

/** Read the boards: the copy on this device first (once), then the server. */
export async function load(): Promise<void> {
  if (reading) return;
  reading = true;
  const asked = performance.now();
  const saw = <P extends Part>(part: P, list: Things[P][]) => (shadows[part] as Shadow<Things[P]>).saw(list);
  if (!answered && state.value !== 'ready') {
    void Promise.all([copyGet<Boards>(COPY), ready]).then(([copy]) => {
      if (answered || state.value === 'ready' || !isBoards(copy)) return;
      for (const part of PARTS) saw(part, listIn(copy, part));
      data.set(withWaiting(copy));
      state.set('ready');
    });
  }
  try {
    const out = await call<Boards>('/api/kanban');
    answered = true;
    const here = data.value;
    const merged = <P extends Part>(part: P): Things[P][] => {
      const newer = (x: Things[P]) => changes.newer(`${part}:${x.id}`, asked);
      const read = listIn(out, part);
      const known = new Set(read.map((x) => x.id));
      const mine = new Map(listIn(here, part).map((x) => [x.id, x]));
      saw(part, read.filter((x) => !newer(x)));
      return [...read.flatMap((x) => (newer(x) ? (mine.get(x.id) ?? []) : x)), ...listIn(here, part).filter((x) => !known.has(x.id) && newer(x))];
    };
    set(withWaiting({ boards: merged('boards'), columns: merged('columns'), labels: merged('labels'), cards: merged('cards') }));
    state.set('ready');
  } catch {
    // With boards on the page a miss is quiet (the save dot says when the server is away).
    if (state.value === 'loading') state.set('error');
  } finally {
    reading = false;
  }
}

onAgentChange(() => void (state.value === 'ready' && load()));

// ---------- changes ----------

/** A thing as it is now (null: deleted), on the page and saved. */
function put<P extends Part>(part: P, id: string, thing: Things[P] | null): void {
  const back = !!thing && !find(part, id);
  set(withThing(data.value, part, id, thing));
  const shadow = shadows[part] as Shadow<Things[P]>;
  const path = `/api/kanban/${part}/${id}`;
  const done = changes.begin(`${part}:${id}`);
  if (!thing) {
    shadow.set(id, null);
    void queue(keyOf(part, id), { method: 'DELETE', path }, done);
    return;
  }
  const saved = queue(keyOf(part, id), { path, body: thing, before: shadow.next(thing), both: part === 'cards' ? ['title', 'text', 'steps'] : undefined }, done);
  // A board or a column that comes back has what was in it: the server knows, should this page not.
  if (back && (part === 'boards' || part === 'columns')) void saved.then((ok) => void (ok && load()));
}

/** One thing that changes: how it was and how it is (null: not there). */
interface Edit<P extends Part = Part> {
  part: P;
  before: Things[P] | null;
  after: Things[P] | null;
  /** Only its place in the list is numbered again, for another one. */
  numbered?: boolean;
}
const edit = <P extends Part>(part: P, before: Things[P] | null, after: Things[P] | null, numbered = false): Edit => ({ part, before, after, numbered }) as Edit;

/** What is in what: the menu of a column asks Undo about what came to it or left it, too. */
const boxOf = ({ part }: Edit, thing: Things[Part]): About => (part === 'cards' ? `column:${(thing as Card).columnId}` : part === 'boards' ? 'boards:all' : `board:${(thing as Column | Label).boardId}`);
const KIND: Record<Part, string> = { boards: 'board', columns: 'column', labels: 'label', cards: 'card' };
/** What a step of Undo is about (lib/undo.ts): the things that changed (of a card also the sub-tasks),
 *  and for one that came, went or moved what it is in, before and after. (A label has no menu of its
 *  own: any change of it is one of its board.) */
function aboutEdits(edits: Edit[]): About[] {
  return edits.flatMap((e): About[] => {
    if (e.numbered) return [];
    const { part, before, after } = e;
    const out: About[] = [`${KIND[part]}:${(after ?? before)!.id}`];
    if (part === 'labels' || !before || !after || before.sort !== after.sort || boxOf(e, before) !== boxOf(e, after)) for (const thing of [before, after]) if (thing) out.push(boxOf(e, thing));
    if (part !== 'cards') return out;
    const [was, now] = [before, after].map((c) => (c as Card | null)?.steps ?? []);
    for (const s of [...was, ...now]) if (!equal(was.find((x) => x.id === s.id), now.find((x) => x.id === s.id))) out.push(`step:${s.id}`);
    return out;
  });
}

/** Undo or Redo of it: only the fields it changed, so what was changed elsewhere since stays. */
function turn({ part, before, after }: Edit, back: boolean): void {
  const [to, from] = back ? [before, after] : [after, before];
  if (!to) return put(part, from!.id, null);
  if (!from) return put(part, to.id, to);
  const now = find(part, to.id);
  if (!now) return;
  const fields = Object.entries(to).filter(([f, v]) => !equal(v, (from as unknown as Record<string, unknown>)[f]));
  put(part, to.id, { ...now, ...Object.fromEntries(fields) } as Things[Part]);
}

const undoable = (label: string, edits: Edit[], alone = false, more: About[] = []) =>
  remember(
    label,
    [...aboutEdits(edits), ...more],
    () => [...edits].reverse().forEach((e) => turn(e, true)),
    () => edits.forEach((e) => turn(e, false)),
    alone,
  );

/** What the person does: on the page, saved, and one step of Undo. `alone`: a name or a text that was
 *  kept when its field was left (the click that left it is another action). */
function make(label: string, edits: Edit[], alone = false, more: About[] = []): void {
  const real = edits.filter((e) => !equal(e.before, e.after));
  if (!real.length) return;
  for (const e of real) put(e.part, (e.after ?? e.before)!.id, e.after);
  undoable(label, real, alone, more);
}

/** The place at the end of a list, or before the thing at `at`. No room there any more: the whole list
 *  is numbered again (`edits` gets the ones that change). */
function placed<P extends 'columns' | 'cards'>(part: P, list: Things[P][], at: number, n: number): { sorts: number[]; edits: Edit[] } {
  const { sorts, others } = placeAt<Things[P]>(list, at, n);
  return { sorts, edits: others.map((x) => edit(part, list.find((y) => y.id === x.id)!, x, true)) };
}

// ---------- boards ----------

/** The board that shows: the one that was opened last on this device, else the first. */
export const shownBoard = (d: Boards, open: string | null): Board | undefined => d.boards.find((b) => b.id === open) ?? inOrder(d.boards)[0];

export function addBoard(): Board {
  const board: Board = { id: newId(), name: 'New board', sort: Math.max(0, ...data.value.boards.map((b) => b.sort)) + 1 };
  make('new board', [edit('boards', null, board), ...FIRST_COLUMNS.map((name, i) => edit('columns', null, { id: newId(), boardId: board.id, name, sort: i + 1 }))]);
  showBoard(board.id, 'new board');
  return board;
}

export function changeBoard(id: string, change: Partial<Board>): void {
  const board = find('boards', id);
  if (board) make('rename', [edit('boards', board, { ...board, ...change })], true);
}

export function deleteBoard(id: string): void {
  const board = find('boards', id);
  if (!board) return;
  make('delete', [edit('boards', board, null)]);
  showBoard(null, 'delete');
}
/** Another board shows, and with Undo the one before it again. */
function showBoard(open: string | null, label: string): void {
  const was = view.value.open;
  setView({ open });
  remember(label, ['boards:all'], () => setView({ open: was }), () => setView({ open }));
}

// ---------- columns ----------

/** A new column comes before the last one: that stays the one for what is done. */
export function addColumn(boardId: string, name: string): void {
  const list = columnsOf(data.value, boardId);
  const { sorts, edits } = placed('columns', list, list.length > 1 ? list.length - 1 : list.length, 1);
  make('new column', [...edits, edit('columns', null, { id: newId(), boardId, name, sort: sorts[0] })]);
}

export function changeColumn(id: string, change: Partial<Column>): void {
  const column = find('columns', id);
  if (column) make('rename', [edit('columns', column, { ...column, ...change })], true);
}

/** One place to the left (-1) or to the right (1). */
export function moveColumn(id: string, by: -1 | 1): void {
  const column = find('columns', id);
  if (!column) return;
  const all = columnsOf(data.value, column.boardId);
  const rest = all.filter((c) => c.id !== id);
  const { sorts, edits } = placed('columns', rest, all.findIndex((c) => c.id === id) + by, 1);
  make('move', [...edits, edit('columns', column, { ...column, sort: sorts[0] })]);
}

export function deleteColumn(id: string): void {
  const column = find('columns', id);
  if (column) make('delete', [edit('columns', column, null)]);
}

// ---------- labels ----------

/** The colour of a new label: the first one that no other label of the board has. */
export function nextColor(boardId: string): string {
  const taken = new Set(labelsOf(data.value, boardId).map((l) => l.color));
  return TAG_COLOR_NEXT.find((c) => !taken.has(c)) ?? TAG_COLOR_NEXT[0];
}

/** `forCards`: a label that was made from the menu of cards is theirs at once. */
export function addLabel(boardId: string, name: string, forCards: string[] = []): void {
  const list = labelsOf(data.value, boardId);
  const label: Label = { id: newId(), boardId, name, color: nextColor(boardId), sort: (list.at(-1)?.sort ?? 0) + 1 };
  make('new label', [edit('labels', null, label), ...forCards.flatMap((id) => find('cards', id) ?? []).map((c) => edit('cards', c, { ...c, labelId: label.id }))]);
}

export function changeLabel(id: string, change: Partial<Label>): void {
  const label = find('labels', id);
  if (label) make(change.color ? 'colour' : 'rename', [edit('labels', label, { ...label, ...change })], !change.color);
}

export function deleteLabel(id: string): void {
  const label = find('labels', id);
  if (label) make('delete', [edit('labels', label, null)]);
}

// ---------- cards ----------

const theCards = (ids: string[]): Card[] => ids.flatMap((id) => find('cards', id) ?? []);

export function addCard(columnId: string, title: string): void {
  const last = cardsOf(data.value, columnId).at(-1);
  make('new card', [edit('cards', null, { id: newId(), columnId, title, text: '', steps: [], labelId: null, was: null, sort: (last?.sort ?? 0) + 1 })]);
}

export function changeCards(ids: string[], change: Partial<Card>, label: string): void {
  make(label, theCards(ids).map((c) => edit('cards', c, { ...c, ...change })));
}

export const deleteCards = (ids: string[]): void => make('delete', theCards(ids).map((c) => edit('cards', c, null)));

/** Cards that go into a column, before its card at `at` (of those that do not move). */
function moved(cards: Card[], columnId: string, at: number): Edit[] {
  const column = find('columns', columnId);
  if (!column || !cards.length) return [];
  const mine = new Set(cards.map((c) => c.id));
  const all = cardsOf(data.value, columnId);
  const rest = all.filter((c) => !mine.has(c.id));
  // (Put down where they were.)
  if (cards.every((c) => c.columnId === columnId) && equal([...rest.slice(0, at), ...cards, ...rest.slice(at)].map((c) => c.id), all.map((c) => c.id))) return [];
  const done = doneOf(columnsOf(data.value, column.boardId))?.id;
  const { sorts, edits } = placed('cards', rest, at, cards.length);
  return [...edits, ...cards.map((c, i) => edit('cards', c, { ...c, columnId, sort: sorts[i], was: columnId !== done ? null : c.columnId === done ? c.was : c.columnId }))];
}

export const moveCards = (ids: string[], columnId: string, at: number): void => make('move', moved(theCards(ids), columnId, at));

/** Done: to the top of the last column. Not done any more: back to the column it came from. When they
 *  are not all the same, all of them are done after it. */
export function tickCards(ids: string[]): void {
  const cards = theCards(ids);
  const column = cards[0] && find('columns', cards[0].columnId);
  if (!column) return;
  const columns = columnsOf(data.value, column.boardId);
  const done = doneOf(columns);
  if (!done) return;
  const open = cards.filter((c) => c.columnId !== done.id);
  if (open.length) return make('tick', moved(open, done.id, 0));
  const to = new Map<string, Card[]>();
  for (const c of cards) {
    const id = c.was && c.was !== done.id && columns.some((x) => x.id === c.was) ? c.was : columns[0].id;
    to.set(id, [...(to.get(id) ?? []), c]);
  }
  make('tick', [...to].flatMap(([id, list]) => moved(list, id, 0)));
}

/** The sub-tasks of a card after a change. `moved`: the one that has another place. */
export function changeSteps(id: string, label: string, change: (steps: Step[]) => Step[], alone = false, moved?: string): void {
  const card = find('cards', id);
  if (card) make(label, [edit('cards', card, { ...card, steps: change(card.steps) })], alone, moved ? [`step:${moved}`] : []);
}

export const tickStep = (id: string, stepId: string): void => changeSteps(id, 'tick', (list) => list.map((s) => (s.id === stepId ? { ...s, done: !s.done } : s)));

/** The sub-tasks with another text in one of them. */
export const withStep = (id: string, stepId: string, text: string): Partial<Card> => ({ steps: (find('cards', id)?.steps ?? []).map((s) => (s.id === stepId ? { ...s, text } : s)) });

/** A title or a text while it is typed: saved, but a step of Undo only when its field is left
 *  (`keepTyped`, with how it was when the typing began). */
export function typeCard(id: string, change: Partial<Card>): void {
  const card = find('cards', id);
  if (card && !equal(card, { ...card, ...change })) put('cards', id, { ...card, ...change });
}
export function keepTyped(id: string, was: Partial<Card>): void {
  const card = find('cards', id);
  if (card && !equal(card, { ...card, ...was })) undoable('text', [edit('cards', { ...card, ...was }, card)], true);
}
