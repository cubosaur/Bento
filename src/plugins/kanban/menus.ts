import { TOUCH_DEVICE } from '../../lib/app';
import type { Choice } from '../../components/ItemMenus';
import { Signal } from '../../lib/signal';
import { TAG_COLORS } from '../../lib/tags';
import { undoChoice } from '../../lib/undo';
import { addBoard, cardsOf, changeCards, columnsOf, data, deleteBoard, deleteCards, deleteColumn, doneOf, inOrder, labelsOf, moveCards, moveColumn, type Board, type Column } from './store';
import { fold, makeLarge, setView, type Look } from './prefs';

/* The menus of the boards, and what a menu of the head of the page asks the page for. */

/** The name of the board opens as a field; the field for a new column; the labels of the board. `cards`:
 *  the ones that get the new label. */
export type Asked = { board: string; what: 'name' | 'column' } | { board: string; what: 'labels' | 'label'; cards?: string[] };
export const asked = new Signal<Asked | null>(null);
export const ask = (what: Asked | null): void => asked.set(what);

const TICK = '✓';

export function newBoard(): void {
  ask({ board: addBoard().id, what: 'name' });
}

export function boardChoices(board: Board): (Choice | false)[] {
  return [
    // (The other boards are in it, too: one that was deleted comes back from here.)
    undoChoice(`board:${board.id}`, 'boards:all'),
    'sep',
    ...inOrder(data.value.boards).map((b): Choice => ({ icon: 'kanban', label: b.name, key: b.id === board.id ? TICK : undefined, onPick: () => setView({ open: b.id }) })),
    { icon: 'plus', label: 'New board', onPick: newBoard },
    'sep',
    { icon: 'pen', label: 'Rename', onPick: () => ask({ board: board.id, what: 'name' }) },
    { icon: 'plus', label: 'New column', onPick: () => ask({ board: board.id, what: 'column' }) },
    { icon: 'tag', label: 'Labels', onPick: () => ask({ board: board.id, what: 'labels' }) },
    'sep',
    { icon: 'trash', label: 'Delete', danger: true, onPick: () => deleteBoard(board.id) },
  ];
}

/** The labels of the board, for these cards. */
export function labelChoices(boardId: string, ids: string[]): Choice[] {
  const cards = data.value.cards.filter((c) => ids.includes(c.id));
  const labels = labelsOf(data.value, boardId);
  const all = (id: string | null) => cards.every((c) => (labels.some((l) => l.id === c.labelId) ? c.labelId : null) === id);
  return [
    ...labels.map((l): Choice => ({ icon: 'tag', dot: TAG_COLORS[l.color] ?? null, label: l.name, key: all(l.id) ? TICK : undefined, onPick: () => changeCards(ids, { labelId: l.id }, 'label') })),
    ...(labels.length ? [{ icon: 'tag', dot: null, label: 'No label', key: all(null) ? TICK : undefined, onPick: () => changeCards(ids, { labelId: null }, 'label') } satisfies Choice, 'sep' as const] : []),
    { icon: 'plus', label: 'New label', onPick: () => ask({ board: boardId, what: 'label', cards: ids }) },
    ...(labels.length ? [{ icon: 'pen', label: 'Edit labels', onPick: () => ask({ board: boardId, what: 'labels' }) } satisfies Choice] : []),
  ];
}

/** The columns of the board: these cards go to the end of the one that is picked (to the top of the last
 *  one, where the newest that is done stands). */
export function columnChoices(boardId: string, ids: string[]): Choice[] {
  const columns = columnsOf(data.value, boardId);
  const cards = data.value.cards.filter((c) => ids.includes(c.id));
  const done = doneOf(columns);
  return columns.map((column): Choice => {
    const here = cards.every((c) => c.columnId === column.id);
    return { icon: column === done ? 'check' : 'next', label: column.name, key: here ? TICK : undefined, disabled: here, onPick: () => moveCards(ids, column.id, column === done ? 0 : cardsOf(data.value, column.id).filter((c) => !ids.includes(c.id)).length) };
  });
}

export function cardChoices(board: Board, ids: string[], onOpen: () => void): (Choice | false)[] {
  const one = ids.length === 1;
  return [
    undoChoice(...ids.map((id) => `card:${id}`)),
    'sep',
    one && { icon: 'expand', label: 'Open', onPick: onOpen },
    { icon: 'tag', label: 'Label', sub: labelChoices(board.id, ids) },
    { icon: 'next', label: 'Move to', sub: columnChoices(board.id, ids) },
    'sep',
    { icon: 'trash', label: 'Delete', key: one || TOUCH_DEVICE ? undefined : 'Del', danger: true, onPick: () => deleteCards(ids) },
  ];
}

export function headingChoices(column: Column, how: { look: Look; mobile: boolean; folded: boolean; large: boolean; onRename: () => void }): (Choice | false)[] {
  const columns = columnsOf(data.value, column.boardId);
  const at = columns.findIndex((c) => c.id === column.id);
  const down = how.look === 'rows' || (how.look === 'box' && how.mobile);
  return [
    undoChoice(`column:${column.id}`),
    'sep',
    { icon: 'pen', label: 'Rename', onPick: how.onRename },
    how.look === 'box'
      ? !how.large && { icon: 'expand', label: 'Make it large', onPick: () => makeLarge(column.boardId, column.id) }
      : { icon: how.folded ? 'expand' : 'fold', label: how.folded ? 'Unfold' : 'Fold', onPick: () => fold(column.id, !how.folded) },
    { icon: down ? 'up' : 'left', label: down ? 'Move up' : 'Move left', disabled: at <= 0, onPick: () => moveColumn(column.id, -1) },
    { icon: down ? 'down' : 'right', label: down ? 'Move down' : 'Move right', disabled: at >= columns.length - 1, onPick: () => moveColumn(column.id, 1) },
    'sep',
    { icon: 'trash', label: 'Delete', danger: true, disabled: columns.length < 2, onPick: () => deleteColumn(column.id) },
  ];
}
