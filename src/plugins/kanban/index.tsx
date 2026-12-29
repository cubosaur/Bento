import { useState } from 'react';
import { Icon } from '../../components/Icon';
import { RowMenu } from '../../components/ItemMenus';
import { useMenuAt } from '../../lib/app';
import { later } from '../../lib/later';
import type { PageProps, Plugin } from '../../lib/plugins';
import { useSignal } from '../../lib/signal';
import { MOST } from '../../../shared/kanban';
import { NameField } from './fields';
import { ask, asked, boardChoices } from './menus';
import { Picture } from './picture';
import { setView, view } from './prefs';
import { ViewCard } from './settings';
import { changeBoard, data, load, shownBoard, state } from './store';

const KanbanView = later(() => import('./KanbanView').then((m) => m.KanbanView));

function useBoard() {
  const { open } = useSignal(view);
  const d = useSignal(data);
  return useSignal(state) === 'ready' ? shownBoard(d, open) : undefined;
}

/** The board that shows: a button that opens its menu, with the other boards in it. */
function BoardName() {
  const board = useBoard();
  const want = useSignal(asked);
  const [at, setAt] = useState<HTMLElement | null>(null);
  const menu = useMenuAt();
  if (!board) return null;
  if (want?.what === 'name' && want.board === board.id)
    return (
      <NameField
        key={board.id}
        className="cv-name-field"
        value={board.name}
        label="Name of the board"
        max={MOST.name}
        onDone={(name) => {
          ask(null);
          if (name) changeBoard(board.id, { name });
        }}
      />
    );
  return (
    <>
      <button className={`cv-title${at ? ' open' : ''}`} aria-haspopup="menu" aria-expanded={!!at} onClick={(e) => setAt(at ? null : e.currentTarget)} {...menu.bind}>
        <span>{board.name}</span>
        <Icon name="down" size={13} />
      </button>
      {at && <RowMenu anchor={at} width={236} onClose={() => setAt(null)} choices={boardChoices(board)} />}
      {menu.at && <RowMenu at={menu.at} width={236} onClose={menu.close} choices={boardChoices(board)} />}
    </>
  );
}

/** After the name of the page: the board that shows. */
function BoardTitle({ inTab }: { inTab: boolean }) {
  const board = useBoard();
  return inTab ? board?.name : <BoardName />;
}

/** At the left of the first line of the page (on a phone it is in the title). */
const BoardLead = ({ bar }: PageProps) => (bar ? null : <BoardName />);

/* Board: cards in columns, on as many boards as you like. A card has no day and is no task of the week. */

const kanban: Plugin = {
  id: 'kanban',
  name: 'Board',
  icon: 'kanban',
  text: 'Cards in columns, from an idea to done.',
  author: 'Angelo Tsiflas',
  page: KanbanView,
  picture: Picture,
  place: { get: () => view.value.open, set: (id) => setView({ open: typeof id === 'string' ? id : view.value.open }) },
  title: BoardTitle,
  lead: BoardLead,
  settings: [ViewCard],
  // (So the boards are on this device when there is no connection.)
  start: () => void load(),
};

export default kanban;
