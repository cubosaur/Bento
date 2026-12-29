/* The boards of the plugin Board for agents: to read them, to change them and to delete from them
 * (agentRead.ts and agentChange.ts have the other tools). In the code of the agents a "board" is a
 * canvas, so these are called kanban. */

import { cardsOf, columnsOf, doneOf, FIRST_COLUMNS, inOrder, labelsOf, MOST as LONGEST, placeAt, type Board, type Boards, type Card, type Column, type Label, type Step } from '../shared/kanban';
import { get, line, many, say, type Bento } from './agentKit';
import { COLOURS, done, each, has, listOf, none, oneOf, partsOf, pick, quote, replaced, words, type Args } from './agentSay';
import type { Kind, Part } from './agentWrite';
import { type Content, type Tool, ToolError } from './mcp';

const fresh = () => crypto.randomUUID();
const oneLine = (text: string | undefined) => text?.replace(/\s+/g, ' ').trim();
const names = (list: { name: string }[]) => list.map((x) => quote(x.name)).join(', ');

/** The boards as they are, and as a call changes them: a thing that changes is another object. */
class Kanban {
  private was: Boards;
  private constructor(public now: Boards) {
    this.was = { ...now };
  }
  static async read(bento: Bento): Promise<Kanban> {
    return new Kanban(await get<Boards>(bento, '/api/kanban'));
  }

  put<P extends keyof Boards>(part: P, thing: Boards[P][number]): void {
    const list = this.now[part] as { id: string }[];
    const there = list.some((x) => x.id === thing.id);
    this.now = { ...this.now, [part]: there ? list.map((x) => (x.id === thing.id ? thing : x)) : [...list, thing] };
  }
  drop(part: keyof Boards, id: string): void {
    this.now = { ...this.now, [part]: (this.now[part] as { id: string }[]).filter((x) => x.id !== id) };
  }
  /** The number for a thing that comes before the place `at` of a list. */
  sort<P extends 'columns' | 'cards'>(part: P, list: Boards[P][number][], at: number): number {
    const { sorts, others } = placeAt<{ id: string; sort: number }>(list, at);
    for (const x of others) this.put(part, x as Boards[P][number]);
    return sorts[0];
  }

  // ---------- what is meant ----------

  board(said: string | undefined): Board {
    const all = inOrder(this.now.boards);
    if (!all.length) throw new ToolError('There is no board.');
    if (said === undefined && all.length > 1) throw new ToolError(`Which "board"? There are: ${names(all)}.`);
    const hit = said === undefined ? all[0] : pick(all, said, (b) => b.name, (b) => b.id, (b) => quote(b.name));
    if (!hit) throw new ToolError(`There is no board ${quote(said!)}. There are: ${names(all)}.`);
    return hit;
  }
  column(board: Board, said: string): Column {
    const all = columnsOf(this.now, board.id);
    const hit = pick(all, said, (c) => c.name, (c) => c.id, (c) => quote(c.name));
    if (!hit) throw new ToolError(`The board ${quote(board.name)} has no column ${quote(said)}. ${all.length ? `It has: ${names(all)}.` : 'It has none.'}`);
    return hit;
  }
  label(board: Board, said: string): Label {
    const all = labelsOf(this.now, board.id);
    const hit = pick(all, said, (l) => l.name, (l) => l.id, (l) => quote(l.name));
    if (!hit) throw new ToolError(`The board ${quote(board.name)} has no label ${quote(said)}. ${all.length ? `It has: ${names(all)}.` : 'It has none: change_boards adds one.'}`);
    return hit;
  }
  /** Without a board: on any of them. */
  card(said: string, on: string | undefined): { card: Card; column: Column; board: Board } {
    const boards = on === undefined ? this.now.boards : [this.board(on)];
    const all = boards.flatMap((board) => columnsOf(this.now, board.id).flatMap((column) => cardsOf(this.now, column.id).map((card) => ({ card, column, board }))));
    const hit = pick(all, said, (x) => x.card.title, (x) => x.card.id, (x) => `${quote(x.card.title)} in ${line(x.column.name, 80)}, ${line(x.board.name, 80)}`);
    if (!hit) throw new ToolError(`There is no card ${quote(said)}${on === undefined ? '' : ` on the board ${quote(boards[0].name)}`}: read_board has them.`);
    return hit;
  }

  /** What the call changed: a board before its columns and labels, and these before the cards. */
  parts(): Part[] {
    const of = <T extends { id: string }>(kind: Kind, was: T[], now: T[], name: (t: T) => string) =>
      partsOf(kind, new Map(was.map((t) => [t.id, t])), new Map<string, T | null>([...was.map((t) => [t.id, null] as const), ...now.map((t) => [t.id, t] as const)]), name);
    const { was, now } = this;
    return [
      ...of('kanban', was.boards, now.boards, (b: Board) => quote(b.name)),
      ...of('column', was.columns, now.columns, (c: Column) => quote(c.name)),
      ...of('label', was.labels, now.labels, (l: Label) => quote(l.name)),
      ...of('card', was.cards, now.cards, (c: Card) => quote(c.title)),
    ];
  }
}

// ---------- to read ----------

/** The most letters of the text of a card, when it is one of many. */
const SHORT = 600;
/** A board whose answer is longer than this is told by its titles (in letters). */
const LONG = 60_000;

const rowOf = (d: Boards, b: Board) => `- ${quote(b.name)}: ${columnsOf(d, b.id).map((c) => `${line(c.name, 80)} ${cardsOf(d, c.id).length}`).join(', ') || 'no columns'}`;

function cardRows(d: Boards, card: Card, most: number): string[] {
  const label = d.labels.find((l) => l.id === card.labelId);
  const cut = card.text.length > most;
  const text = card.text.trim() ? `${card.text.slice(0, most).trim()}${cut ? `… (${card.text.length} letters: ask for this "card" alone)` : ''}`.split(/\r?\n/).map((l) => `  ${l}`) : [];
  return [`- ${line(card.title, 500)}${label ? ` — ${line(label.name, 80)}` : ''}`, ...(most ? text : []), ...(most ? card.steps.map((s) => `  - ${s.done ? '[x]' : '[ ]'} ${line(s.text)}`) : [])];
}

/** The boards, for the overview: each with its columns and how many cards they have. */
export async function boardRows(bento: Bento): Promise<string[]> {
  const d = await get<Boards>(bento, '/api/kanban');
  return inOrder(d.boards).map((b) => rowOf(d, b));
}

export function readBoard(bento: Bento): Tool | null {
  if (!bento.may('kanban')) return null;
  return {
    name: 'read_board',
    title: 'A board',
    description: 'A board: its columns, and the cards in them with their label, text and sub-tasks. The last column is for what is done. Without any name: which boards there are.',
    input: {
      type: 'object',
      properties: {
        board: { type: 'string', description: 'Its name.' },
        column: { type: 'string', description: 'Only this column.' },
        card: { type: 'string', description: 'Only this card, with all of its text: its title.' },
      },
      additionalProperties: false,
    },
    reads: true,
    run: async (args) => {
      const k = await Kanban.read(bento);
      const d = k.now;
      const [on, only, said] = [words(args, 'board', 200), words(args, 'column', 200), words(args, 'card', 500)];
      if (!d.boards.length) return say(['There are no boards.']);
      if (said !== undefined) {
        const { card, column, board } = k.card(said, on);
        return say([`# A card in ${quote(column.name)}, board ${quote(board.name)}`, ...cardRows(d, card, LONGEST.text)]);
      }
      if (on === undefined && only === undefined && d.boards.length > 1) return say(['# Boards, and how many cards are in each column', ...inOrder(d.boards).map((b) => rowOf(d, b))]);
      const board = k.board(on);
      const all = columnsOf(d, board.id);
      const last = doneOf(all);
      const labels = labelsOf(d, board.id);
      const shown = only === undefined ? all : [k.column(board, only)];
      const told = (most: number) => [
        `# Board ${quote(board.name)}`,
        `Labels: ${labels.map((l) => `${line(l.name, 80)} (${l.color})`).join(', ') || 'none'}.`,
        ...(most ? [] : ['It has a lot on it, so these are only the titles: ask for one "column" or one "card" to read the rest.']),
        ...shown.flatMap((c) => {
          const cards = cardsOf(d, c.id);
          return ['', `## ${line(c.name, 80)}${c.id === last?.id ? ' (what is done)' : ''}: ${many(cards.length, 'card')}`, ...cards.flatMap((x) => cardRows(d, x, most))];
        }),
      ];
      const full = told(SHORT);
      return say(full.join('\n').length > LONG ? told(0) : full);
    },
  };
}

// ---------- to change ----------

const TEXT = (description: string) => ({ type: 'string', description });

export const CARD: Record<string, object> = {
  card: TEXT('The card to change: its title, or a part that only it has. Leave it out for a new one.'),
  board: TEXT('The board it is on (none: the only one, or the one that has this card).'),
  title: TEXT('Its new title; for a new card, its title.'),
  column: TEXT('The column it goes into; a new card without one goes into the first. The last column is for what is done.'),
  place: { type: 'string', enum: ['top', 'end'], description: 'Where in the column (none: at its end, in the last column at its top).' },
  label: TEXT('One of the labels of its board; "none": no label.'),
  text: TEXT('Its text, all of it: plain text. Empty: none.'),
  replace: { type: 'array', description: 'Changes words of its text: each "old" must be there exactly once.', items: { type: 'object', properties: { old: { type: 'string' }, new: { type: 'string' } }, required: ['old', 'new'], additionalProperties: false } },
  sub_tasks: {
    type: 'array',
    maxItems: LONGEST.steps,
    description: 'Its sub-tasks, all of them in their order: what is not in the list goes.',
    items: { type: 'object', properties: { text: { type: 'string' }, done: { type: 'boolean', description: 'none: as it was; a new one is open.' } }, required: ['text'], additionalProperties: false },
  },
};

/** The sub-tasks a change asks for. One with the text of one that was there is that one. */
function stepsOf(said: unknown, was: Step[]): Step[] {
  if (!Array.isArray(said)) throw new ToolError('"sub_tasks" is a list of { text, done }.');
  if (said.length > LONGEST.steps) throw new ToolError(`A card has at most ${LONGEST.steps} sub-tasks.`);
  const left = [...was];
  return said.map((s: unknown) => {
    const a = (s && typeof s === 'object' ? s : {}) as Args;
    const text = oneLine(words(a, 'text', LONGEST.step));
    if (!text || (a.done !== undefined && typeof a.done !== 'boolean')) throw new ToolError('"sub_tasks" is a list of { text, done }: "done" is true or false.');
    const at = left.findIndex((x) => x.text.trim().toLowerCase() === text.toLowerCase());
    const old = at < 0 ? null : left.splice(at, 1)[0];
    return { id: old?.id ?? fresh(), text, done: (a.done as boolean | undefined) ?? old?.done ?? false };
  });
}

async function changeCards(bento: Bento, args: Args): Promise<Content[]> {
  const list = listOf(args, 'changes', CARD);
  const k = await Kanban.read(bento);
  const what: string[] = [];
  await each(list, (c) => {
    const title = oneLine(words(c, 'title', LONGEST.title));
    const text = words(c, 'text', LONGEST.text, true)?.replace(/\r\n?/g, '\n').trim();
    const on = words(c, 'board', 200);
    const place = oneOf(c, 'place', ['top', 'end'] as const);
    const isNew = !has(c, 'card');
    if (isNew && !title) throw new ToolError('A new card needs its "title"; to change one, say which with "card".');
    if (isNew && has(c, 'replace')) throw new ToolError('"replace" is for a card that is there.');
    const found = isNew ? null : k.card(words(c, 'card', 500)!, on);
    const board = found?.board ?? k.board(on);
    const columns = columnsOf(k.now, board.id);
    if (!columns.length) throw new ToolError(`The board ${quote(board.name)} has no columns.`);
    const to = has(c, 'column') ? k.column(board, words(c, 'column', 200)!) : (found?.column ?? columns[0]);
    const last = doneOf(columns);
    const label = !has(c, 'label') ? undefined : none(c.label) ? null : k.label(board, words(c, 'label', 200)!);

    const old: Card = found?.card ?? { id: fresh(), columnId: to.id, title: title!, text: '', steps: [], labelId: null, was: null, sort: 0 };
    const next: Card = { ...old, title: title ?? old.title, text: text ?? old.text, labelId: label === undefined ? old.labelId : (label?.id ?? null) };
    if (has(c, 'replace')) next.text = replaced(next.text, c.replace, `the text of ${quote(old.title)}`);
    if (next.text.length > LONGEST.text) throw new ToolError('The text would be too long.');
    if (has(c, 'sub_tasks')) next.steps = stepsOf(c.sub_tasks, old.steps);
    if (isNew || to.id !== old.columnId || place) {
      const rest = cardsOf(k.now, to.id).filter((x) => x.id !== old.id);
      const top = (place ?? (to.id === last?.id ? 'top' : 'end')) === 'top';
      next.sort = k.sort('cards', rest, top ? 0 : rest.length);
      // (Where it came from: there it goes when its circle is clicked again.)
      if (!isNew && to.id !== old.columnId) Object.assign(next, { columnId: to.id, was: to.id === last?.id ? old.columnId : null });
    }
    k.put('cards', next);

    const steps = next.steps.length ? `${many(next.steps.length, 'sub-task')}, ${next.steps.filter((s) => s.done).length} done` : 'no sub-tasks';
    if (isNew) {
      what.push(`New card ${quote(next.title)} in ${quote(to.name)}, board ${quote(board.name)}${label ? ` — ${line(label.name, 80)}` : ''}${next.steps.length ? ` (${steps})` : ''}`);
      return;
    }
    const said = [
      next.title !== old.title && `now ${quote(next.title)}`,
      next.columnId !== old.columnId ? `in ${quote(to.name)}` : next.sort !== old.sort && `at the ${place} of its column`,
      next.labelId !== old.labelId && (label ? `label ${quote(label.name)}` : 'no label'),
      next.text !== old.text && (next.text ? 'new text' : 'no text'),
      JSON.stringify(next.steps) !== JSON.stringify(old.steps) && steps,
    ].filter(Boolean);
    if (said.length) what.push(`Card ${quote(old.title)} (${line(board.name, 80)}): ${said.join('; ')}`);
  });
  return done(bento, k.parts(), what);
}

export const BOARD: Record<string, object> = {
  board: TEXT('The board to change. Leave it out for a new one.'),
  name: TEXT('The new name of the board, or of the column or label that is given; for a new one, its name.'),
  columns: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 20, description: `Of a new board: the names of its columns, from left to right; the last one is for what is done (none: ${FIRST_COLUMNS.join(', ')}).` },
  add: { type: 'string', enum: ['column', 'label'], description: 'Adds one with this "name" to the board.' },
  column: TEXT('The column to change.'),
  before: TEXT('The column that the given or new one stands before; "none": it is the last one. (None given: a new one stands before the last.)'),
  label: TEXT('The label to change.'),
  colour: { type: 'string', enum: [...COLOURS], description: 'Of a label.' },
};

async function changeBoards(bento: Bento, args: Args): Promise<Content[]> {
  const list = listOf(args, 'changes', BOARD);
  const k = await Kanban.read(bento);
  const what: string[] = [];
  await each(list, (c) => {
    const name = oneLine(words(c, 'name', LONGEST.name));
    const add = oneOf(c, 'add', ['column', 'label'] as const);
    const colour = oneOf(c, 'colour', COLOURS);
    if ([has(c, 'column'), has(c, 'label'), !!add].filter(Boolean).length > 1) throw new ToolError('One thing in each change: "column", "label" or "add".');
    const ofColumn = add === 'column' || has(c, 'column');
    const ofLabel = add === 'label' || has(c, 'label');
    if (has(c, 'before') && !ofColumn) throw new ToolError('"before" is for a column.');
    if (colour && !ofLabel) throw new ToolError('"colour" is for a label.');
    if (add && !name) throw new ToolError(`A new ${add} needs its "name".`);

    if (!has(c, 'board') && !ofColumn && !ofLabel) {
      if (!name) throw new ToolError('A new board needs its "name"; to change one, say which with "board".');
      if (k.now.boards.some((b) => b.name.toLowerCase() === name.toLowerCase())) throw new ToolError(`There is a board ${quote(name)} already.`);
      const titles = has(c, 'columns') ? (c.columns as unknown[]) : FIRST_COLUMNS;
      if (!Array.isArray(titles) || !titles.length || titles.length > 20 || !titles.every((t) => typeof t === 'string' && t.trim() && t.length <= LONGEST.name)) throw new ToolError(`"columns" is a list of 1 to 20 names, each with at most ${LONGEST.name} letters.`);
      const board: Board = { id: fresh(), name, sort: Math.max(0, ...k.now.boards.map((b) => b.sort)) + 1 };
      k.put('boards', board);
      titles.forEach((t, i) => k.put('columns', { id: fresh(), boardId: board.id, name: oneLine(t as string)!, sort: i + 1 }));
      what.push(`New board ${quote(name)} with ${titles.map((t) => quote(t as string)).join(', ')}`);
      return;
    }
    if (has(c, 'columns')) throw new ToolError('"columns" is for a new board: "add" a column to one that is there.');
    const board = k.board(words(c, 'board', 200));
    const said: string[] = [];

    if (ofColumn) {
      const old = add ? null : k.column(board, words(c, 'column', 200)!);
      const rest = columnsOf(k.now, board.id).filter((x) => x.id !== old?.id);
      const next: Column = { ...(old ?? { id: fresh(), boardId: board.id, sort: 0, name: name! }), ...(name ? { name } : {}) };
      const before = !has(c, 'before') ? null : none(c.before) ? rest.length : rest.indexOf(k.column(board, words(c, 'before', 200)!));
      if (before !== null && before < 0) throw new ToolError('It cannot stand before itself.');
      if (add || before !== null) next.sort = k.sort('columns', rest, before ?? Math.max(0, rest.length > 1 ? rest.length - 1 : rest.length));
      k.put('columns', next);
      if (add) return void what.push(`New column ${quote(next.name)} on the board ${quote(board.name)}`);
      if (next.name !== old!.name) said.push(`now ${quote(next.name)}`);
      if (next.sort !== old!.sort) said.push(before === rest.length ? 'the last one' : `before ${quote(rest[before!].name)}`);
      if (said.length) what.push(`Column ${quote(old!.name)} (${line(board.name, 80)}): ${said.join('; ')}`);
      return;
    }
    if (ofLabel) {
      const all = labelsOf(k.now, board.id);
      const old = add ? null : k.label(board, words(c, 'label', 200)!);
      if (add && all.some((l) => l.name.toLowerCase() === name!.toLowerCase())) throw new ToolError(`The board ${quote(board.name)} has a label ${quote(name!)} already.`);
      const next: Label = { ...(old ?? { id: fresh(), boardId: board.id, name: name!, color: COLOURS.find((x) => !all.some((l) => l.color === x)) ?? 'grey', sort: (all.at(-1)?.sort ?? 0) + 1 }), ...(name ? { name } : {}), ...(colour ? { color: colour } : {}) };
      k.put('labels', next);
      if (add) return void what.push(`New label ${quote(next.name)} (${next.color}) on the board ${quote(board.name)}`);
      if (next.name !== old!.name) said.push(`now ${quote(next.name)}`);
      if (next.color !== old!.color) said.push(next.color);
      if (said.length) what.push(`Label ${quote(old!.name)} (${line(board.name, 80)}): ${said.join('; ')}`);
      return;
    }
    if (!name) throw new ToolError('Say what changes: a new "name", a "column", a "label", or what to "add".');
    if (name === board.name) return;
    k.put('boards', { ...board, name });
    what.push(`Board ${quote(board.name)}: now ${quote(name)}`);
  });
  return done(bento, k.parts(), what);
}

const listSchema = (properties: Record<string, object>): Tool['input'] => ({ type: 'object', properties: { changes: { type: 'array', minItems: 1, maxItems: 30, items: { type: 'object', properties, additionalProperties: false } } }, required: ['changes'], additionalProperties: false });

export const kanbanTools = (bento: Bento): Tool[] => [
  {
    name: 'change_cards',
    title: 'Change cards',
    description: 'Adds cards to a board, and changes, moves or labels them. A card has no day. Put all changes that belong together into one call.',
    input: listSchema(CARD),
    reads: false,
    run: (a) => changeCards(bento, a),
  },
  {
    name: 'change_boards',
    title: 'Change boards',
    description: 'Makes a new board, renames one, and adds, renames or moves its columns and its labels. (Labels belong to one board: they are no tags.)',
    input: listSchema(BOARD),
    reads: false,
    run: (a) => changeBoards(bento, a),
  },
];

// ---------- to delete ----------

export const KANBAN_KINDS = ['card', 'label', 'column', 'board'] as const;

/** What a call deletes of the boards. */
export class KanbanDeletes {
  private k: Kanban | null = null;
  constructor(private bento: Bento) {}

  async gone(kind: (typeof KANBAN_KINDS)[number], name: string, on: string | undefined): Promise<string> {
    const k = (this.k ??= await Kanban.read(this.bento));
    if (kind === 'card') {
      const { card, column, board } = k.card(name, on);
      k.drop('cards', card.id);
      return `Deleted card ${quote(card.title)} (${line(column.name, 80)}, ${line(board.name, 80)})`;
    }
    const cardsIn = (columns: Column[]) => many(columns.reduce((n, c) => n + cardsOf(k.now, c.id).length, 0), 'card');
    if (kind === 'board') {
      const board = k.board(name);
      const all = cardsIn(columnsOf(k.now, board.id));
      k.drop('boards', board.id);
      return `Deleted board ${quote(board.name)} with its ${all}`;
    }
    const board = k.board(on);
    if (kind === 'column') {
      const column = k.column(board, name);
      const all = cardsIn([column]);
      k.drop('columns', column.id);
      return `Deleted column ${quote(column.name)} of the board ${quote(board.name)} with its ${all}`;
    }
    const label = k.label(board, name);
    k.drop('labels', label.id);
    return `Deleted label ${quote(label.name)} of the board ${quote(board.name)}: ${many(k.now.cards.filter((c) => c.labelId === label.id).length, 'card')} had it`;
  }

  parts = (): Part[] => this.k?.parts() ?? [];
}
