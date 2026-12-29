/* The boards of the plugin Board: what they are made of, and where a thing stands among the others.
 * The page, the server and the tools of the agents share this file. */

export interface Board {
  id: string;
  name: string;
  sort: number;
}
export interface Column {
  id: string;
  boardId: string;
  name: string;
  sort: number;
}
export interface Label {
  id: string;
  boardId: string;
  name: string;
  /** A colour of Bento (src/lib/colors.ts). */
  color: string;
  sort: number;
}
export interface Step {
  id: string;
  text: string;
  done: boolean;
}
export interface Card {
  id: string;
  /** Its board is the one of its column. */
  columnId: string;
  title: string;
  text: string;
  steps: Step[];
  labelId: string | null;
  /** The column it was in before it was ticked: there it goes back to. */
  was: string | null;
  sort: number;
}
export interface Boards {
  boards: Board[];
  columns: Column[];
  labels: Label[];
  cards: Card[];
}
export const NO_BOARDS: Boards = { boards: [], columns: [], labels: [], cards: [] };

/** How long things can be, and how many sub-tasks a card can have. */
export const MOST = { name: 80, title: 500, text: 100_000, step: 1000, steps: 200 } as const;

/** What a new board starts with. */
export const FIRST_COLUMNS = ['To do', 'Doing', 'Done'];

type Placed = { id: string; sort: number };
export const inOrder = <T extends Placed>(list: readonly T[]): T[] => [...list].sort((a, b) => a.sort - b.sort || (a.id < b.id ? -1 : 1));

export const columnsOf = (d: Boards, boardId: string): Column[] => inOrder(d.columns.filter((c) => c.boardId === boardId));
export const labelsOf = (d: Boards, boardId: string): Label[] => inOrder(d.labels.filter((l) => l.boardId === boardId));
export const cardsOf = (d: Boards, columnId: string): Card[] => inOrder(d.cards.filter((c) => c.columnId === columnId));

/** The column for what is done: the last one (a board with one column has none). */
export const doneOf = (columns: readonly Column[]): Column | null => (columns.length > 1 ? columns[columns.length - 1] : null);

/** The numbers for `n` things that come in before the place `at` of a list. Only they are saved then;
 *  null: there is no room between the two numbers any more, and the whole list is numbered again. */
export function sortsAt(list: readonly { sort: number }[], at: number, n = 1): number[] | null {
  const before = list[at - 1]?.sort;
  const after = list[at]?.sort;
  if (after === undefined) return Array.from({ length: n }, (_, i) => (before ?? 0) + i + 1);
  if (before === undefined) return Array.from({ length: n }, (_, i) => after - n + i);
  const gap = (after - before) / (n + 1);
  return gap < 1e-6 ? null : Array.from({ length: n }, (_, i) => before + gap * (i + 1));
}

/** The same with an answer always. `others`: the things of the list that got another number for it. */
export function placeAt<T extends Placed>(list: readonly T[], at: number, n = 1): { sorts: number[]; others: T[] } {
  const sorts = sortsAt(list, at, n);
  if (sorts) return { sorts, others: [] };
  const all = list.map((x, i) => ({ ...x, sort: i < at ? i + 1 : i + 1 + n }));
  return { sorts: Array.from({ length: n }, (_, i) => at + 1 + i), others: all.filter((x, i) => x.sort !== list[i].sort) };
}
