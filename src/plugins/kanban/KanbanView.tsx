import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { DraftField } from '../../components/DraftField';
import { Icon } from '../../components/Icon';
import { RowMenu } from '../../components/ItemMenus';
import { TOUCH_DEVICE, useMenuAt } from '../../lib/app';
import { usePicked } from '../../lib/marquee';
import type { PageProps } from '../../lib/plugins';
import { useSignal } from '../../lib/signal';
import { STILL_MOST, useStill } from '../../lib/still';
import { TAG_COLORS } from '../../lib/tags';
import { MOST } from '../../../shared/kanban';
import { CardDialog } from './CardDialog';
import { useCardDrag, useGlide } from './drag';
import { NameField } from './fields';
import { LabelsDialog } from './LabelsDialog';
import { ask, asked, cardChoices, headingChoices, newBoard } from './menus';
import { fold, makeLarge, prefs, view } from './prefs';
import { addCard, addColumn, cardsOf, changeColumn, columnsOf, data, deleteCards, doneOf, labelsOf, load, moveCards, shownBoard, state, tickCards, tickStep, type Board, type Boards, type Card, type Column, type Label } from './store';
import './kanban.css';

/* The page of Board: one board, in one of three looks (its setting).
 *  - Columns: open columns next to each other, no boxes; the folded ones wait at the right end.
 *  - Box: one column is large and shows all of its cards, the others stand small around it.
 *  - Rows: a row for each column, and each card has a circle that ticks it.
 * The last column is the one for what is done: its cards are dim. A card opens over the board. */

export function KanbanView({ mobile }: PageProps) {
  const d = useSignal(data);
  const now = useSignal(state);
  const { open } = useSignal(view);
  const still = useStill();
  useEffect(() => {
    void load();
    if (still) return;
    const back = () => document.visibilityState === 'visible' && void load();
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => {
      window.removeEventListener('focus', back);
      document.removeEventListener('visibilitychange', back);
    };
  }, [still]);

  if (now === 'loading') return <div className="kb" />;
  if (now === 'error')
    return (
      <div className="listv">
        <div className="listv-in">
          <div className="empty-state panel">
            <p>The boards could not be read: no connection.</p>
            <button className="btn" onClick={() => void load()}>
              Try again
            </button>
          </div>
        </div>
      </div>
    );
  const board = shownBoard(d, open);
  if (!board)
    return (
      <div className="kb kb-none" data-undo="boards:all">
        <button className="new-card" onClick={newBoard}>
          <Icon name="plus" size={16} />
          <span>New board</span>
        </button>
      </div>
    );
  return <BoardPage key={board.id} board={board} d={d} mobile={mobile} />;
}

/** How a card shows: its title and what is in it; only its title; all of it. */
type Face = 'plain' | 'title' | 'full';

const colorOf = (label: Label | undefined): CSSProperties | undefined => (label ? ({ '--c': TAG_COLORS[label.color] } as CSSProperties) : undefined);

function Tick({ on, label, onTick }: { on: boolean; label: string; onTick: () => void }) {
  return (
    <button
      className={`tick kb-tick${on ? ' y' : ''}`}
      role="checkbox"
      aria-checked={on}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onTick();
      }}
    >
      {on && <Icon name="check" size={11} />}
    </button>
  );
}

function Inside({ card, label, face, handle, tick }: { card: Card; label?: Label; face: Face; handle?: boolean; tick?: ReactNode }) {
  const done = card.steps.filter((s) => s.done).length;
  return (
    <>
      {!tick && <i className="kb-bar" title={label?.name} />}
      {handle && (
        <span className="grip" data-no-swipe>
          <Icon name="grip" size={14} />
        </span>
      )}
      {tick}
      <div className="kb-in">
        <div className="kb-t">{card.title}</div>
        {face === 'full' && card.text && <div className="kb-x">{card.text}</div>}
        {face === 'full' &&
          card.steps.map((s) => (
            <div key={s.id} className={`kb-s${s.done ? ' y' : ''}`}>
              <Tick on={s.done} label={s.text} onTick={() => tickStep(card.id, s.id)} />
              <span>{s.text}</span>
            </div>
          ))}
        {face === 'plain' && (card.text || card.steps.length > 0) && (
          <div className="kb-m">
            {card.steps.length > 8 ? (
              <span>
                {done}/{card.steps.length}
              </span>
            ) : (
              card.steps.length > 0 && (
                <span className="kb-pips" role="img" aria-label={`${done} of ${card.steps.length} sub-tasks done`}>
                  {card.steps.map((s) => (
                    <i key={s.id} className={s.done ? 'y' : ''} />
                  ))}
                </span>
              )
            )}
            {card.text && <Icon name="lines" size={13} />}
          </div>
        )}
      </div>
    </>
  );
}

/** What was typed into the Add line of a column and not added yet. */
const typed = new Map<string, string>();

/** The line at the end of a column: Enter adds the card, and the line stays for the next one. */
function AddLine({ column }: { column: Column }) {
  const [text, setText] = useState(() => typed.get(column.id) ?? '');
  const field = useRef<HTMLInputElement>(null);
  const write = (next: string) => {
    setText(next);
    typed.set(column.id, next);
  };
  return (
    <input
      ref={field}
      className="kb-add"
      placeholder="Add…"
      value={text}
      maxLength={MOST.title}
      aria-label={`Add a card to ${column.name}`}
      enterKeyHint="done"
      onChange={(e) => write(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          if (!text.trim()) return;
          addCard(column.id, text.trim());
          write('');
          // (Once the new card is there: the last one shows, and so does the line.)
          requestAnimationFrame(() => {
            const list = field.current?.closest('[data-drop]')?.querySelector('[data-cards]');
            if (list) list.scrollTop = list.scrollHeight;
            field.current?.scrollIntoView({ block: 'nearest' });
          });
        } else if (e.key === 'Escape') {
          e.stopPropagation();
          write('');
          e.currentTarget.blur();
        }
      }}
    />
  );
}

function BoardPage({ board, d, mobile }: { board: Board; d: Boards; mobile: boolean }) {
  const { view: look } = useSignal(prefs);
  const { folded, large } = useSignal(view);
  const want = useSignal(asked);
  const still = useStill();
  const root = useRef<HTMLDivElement>(null);
  const [openId, setOpen] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  /** The menu that is open (a right click, or a finger held), and what it is for. */
  const menu = useMenuAt();
  const menuFor = useRef<{ card?: string; column?: string }>({});

  const columns = columnsOf(d, board.id);
  const done = doneOf(columns);
  const labels = new Map(labelsOf(d, board.id).map((l) => [l.id, l]));
  const lists = new Map(columns.map((c) => [c.id, cardsOf(d, c.id)]));
  const all = columns.flatMap((c) => lists.get(c.id)!.map((k) => k.id));
  const bigId = columns.find((c) => c.id === large[board.id])?.id ?? (columns[1] ?? columns[0])?.id;

  const picked = usePicked({ rows: '.kb-card[data-card]', key: 'card', all, onDelete: deleteCards });
  /** The cards that something is for, in the order of the board. */
  const group = (id: string) => {
    const ids = picked.group(id);
    return ids.length > 1 ? [id, ...all.filter((x) => x !== id && ids.includes(x))] : ids;
  };
  const snap = useGlide(root);
  useEffect(() => (still ? undefined : data.subscribe(() => snap())), []); // eslint-disable-line react-hooks/exhaustive-deps
  const { drag, start, ghost, justDragged } = useCardDrag({
    root,
    group,
    columnOf: (id) => data.value.cards.find((c) => c.id === id)?.columnId ?? '',
    snap,
    // (They land in the order of the board.)
    onDrop: (ids, columnId, at) => moveCards(all.filter((id) => ids.includes(id)), columnId, at),
    onHeld: (id, x, y) => {
      menuFor.current = { card: id };
      menu.open(x, y);
    },
  });

  // The field for a new column that the menu of the board asked for: its place comes into view.
  const adding = want?.board === board.id && want.what === 'column';
  useEffect(() => {
    if (adding && !still) root.current?.querySelector('.kb-new')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [adding, still]);
  // (What was asked for goes with the page, but not what was asked for the next board.)
  useEffect(() => () => void (!still && asked.value?.board === board.id && ask(null)), [still, board.id]);

  const about = (what: { card?: string; column?: string }) => ({
    ...menu.bind,
    onContextMenu: (e: React.MouseEvent) => {
      menuFor.current = what;
      menu.bind.onContextMenu(e);
    },
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      menuFor.current = what;
      // (A finger held on a card lifts it first: drag.ts.)
      if (!what.card || e.pointerType !== 'touch') menu.bind.onPointerDown(e);
      if (what.card) start(e, what.card);
    },
  });

  // ---------- the parts of a column ----------

  const cardView = (card: Card, face: Face) => {
    const label = labels.get(card.labelId ?? '');
    const isDone = card.columnId === done?.id;
    return (
      <div
        key={card.id}
        className={`kb-card ${face}${isDone ? ' done' : ''}${drag?.ids.includes(card.id) ? ' src' : ''}${picked.has(card.id) ? ' picked' : ''}${openId === card.id ? ' on' : ''}`}
        data-card={card.id}
        role="button"
        tabIndex={0}
        style={colorOf(label)}
        {...about({ card: card.id })}
        onMouseDown={picked.hold}
        onClickCapture={(e) => {
          menu.bind.onClickCapture(e);
          if (!e.isPropagationStopped()) picked.click(e, card.id);
        }}
        onClick={() => !justDragged.current && setOpen(card.id)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
          e.preventDefault();
          setOpen(card.id);
        }}
      >
        <Inside card={card} label={label} face={face} handle={TOUCH_DEVICE} tick={look === 'rows' && done && <Tick on={isDone} label={isDone ? 'Not done' : 'Done'} onTick={() => tickCards(group(card.id))} />} />
      </div>
    );
  };

  /** The cards of a column, with the room for the ones that are dragged. */
  const cardList = (column: Column, face: Face, end?: ReactNode) => {
    const list = still ? lists.get(column.id)!.slice(0, STILL_MOST) : lists.get(column.id)!;
    const out = list.map((c) => cardView(c, face));
    if (drag?.over === column.id && drag.at >= 0) {
      // (Its place is counted without the cards that are dragged.)
      const rest = list.filter((c) => !drag.ids.includes(c.id));
      const next = rest[drag.at];
      out.splice(next ? list.indexOf(next) : list.length, 0, <div key="room" className="kb-room" style={{ height: drag.h }} />);
    }
    return (
      <div className="kb-cards" data-cards="">
        {out}
        {end}
      </div>
    );
  };

  const nameOf = (column: Column) =>
    renaming === column.id ? (
      <NameField
        value={column.name}
        label="Name of the column"
        max={MOST.name}
        onDone={(name) => {
          setRenaming(null);
          if (name) changeColumn(column.id, { name });
        }}
      />
    ) : (
      <h3 className="kb-cap">{column.name}</h3>
    );
  const count = (column: Column) => <span className="kb-n">{lists.get(column.id)!.length}</span>;
  /** The first line of a column: a click on its name changes it. */
  const heading = (column: Column, more?: ReactNode) => (
    <header className="kb-h" {...about({ column: column.id })} onClick={(e) => (e.target as HTMLElement).closest('.kb-cap') && setRenaming(column.id)}>
      {nameOf(column)}
      {count(column)}
      {more}
    </header>
  );
  const isOver = (column: Column) => (drag?.over === column.id ? ' over' : '');

  const newColumn = (words = true) =>
    adding ? (
      <div className="new-card kb-new open">
        <DraftField
          key={columns.length}
          placeholder="Name"
          label="Name of the new column"
          max={MOST.name}
          onAdd={(name) => {
            addColumn(board.id, name);
            return true;
          }}
          onClose={() => ask(null)}
        />
      </div>
    ) : (
      <button className="new-card kb-new" title={words ? undefined : 'New column'} onClick={() => ask({ board: board.id, what: 'column' })}>
        <Icon name="plus" size={15} />
        {words && <span>New column</span>}
      </button>
    );

  // ---------- the three looks ----------

  const inColumns = () => {
    const shut = columns.filter((c) => folded.includes(c.id));
    return (
      <div className="kb-cols" data-no-swipe>
        {columns
          .filter((c) => !shut.includes(c))
          .map((column, i) => (
            <section key={column.id} className="kb-col" data-drop={column.id} data-undo={`column:${column.id}`} aria-label={column.name} style={{ '--i': i } as CSSProperties}>
              {heading(column)}
              {cardList(column, 'plain')}
              <AddLine column={column} />
            </section>
          ))}
        <div className="kb-rail">
          {shut.map((column) => (
            <button key={column.id} className={`kb-shut${isOver(column)}`} data-drop={column.id} {...about({ column: column.id })} onClick={() => fold(column.id, false)}>
              <span className="kb-cap">{column.name}</span>
              {count(column)}
            </button>
          ))}
          {newColumn(false)}
        </div>
      </div>
    );
  };

  const inBox = () => {
    const part = (column: Column, i: number) => {
      const big = column.id === bigId;
      if (big || renaming === column.id)
        return (
          <section key={column.id} className={`kb-part ${big ? 'big' : 'small'}`} data-drop={column.id} data-undo={`column:${column.id}`} aria-label={column.name} style={{ '--i': i } as CSSProperties}>
            {heading(column)}
            {(big || !mobile) && cardList(column, big ? 'full' : 'title')}
            {(big || !mobile) && <AddLine column={column} />}
          </section>
        );
      return (
        <section key={column.id} className={`kb-part small${mobile ? isOver(column) : ''}`} data-drop={column.id} data-undo={`column:${column.id}`} aria-label={column.name} style={{ '--i': i } as CSSProperties}>
          <button className="kb-h" title={mobile ? undefined : 'Make it large'} {...about({ column: column.id })} onClick={() => makeLarge(board.id, column.id)}>
            <span className="kb-cap">{column.name}</span>
            {count(column)}
          </button>
          {!mobile && cardList(column, 'title')}
          {!mobile && <AddLine column={column} />}
        </section>
      );
    };
    if (mobile)
      return (
        <div className="kb-box">
          {columns.map(part)}
          {newColumn()}
        </div>
      );
    const at = columns.findIndex((c) => c.id === bigId);
    const last = at > 0 && at === columns.length - 1;
    return (
      <div className={`kb-box${last ? ' last' : at > 0 ? ' three' : ''}`}>
        {at > 0 && (
          <div className="kb-stack">
            {columns.slice(0, at).map(part)}
            {last && newColumn()}
          </div>
        )}
        <div className="kb-stack">{columns.slice(at, at + 1).map((c) => part(c, at))}</div>
        {!last && (
          <div className="kb-stack">
            {columns.slice(at + 1).map((c, i) => part(c, at + 1 + i))}
            {newColumn()}
          </div>
        )}
      </div>
    );
  };

  const inRows = () => (
    <div className="kb-rows">
      {columns.map((column, i) => {
        const shut = folded.includes(column.id);
        return (
          <section key={column.id} className={`kb-row${shut ? isOver(column) : ''}`} data-drop={column.id} data-undo={`column:${column.id}`} aria-label={column.name} style={{ '--i': i } as CSSProperties}>
            {heading(
              column,
              <button className="icon-btn quiet fold-btn" aria-expanded={!shut} aria-label={shut ? 'Unfold' : 'Fold'} onClick={() => fold(column.id, !shut)}>
                <Icon name="down" size={13} />
              </button>,
            )}
            {!shut && cardList(column, 'plain', <AddLine column={column} />)}
          </section>
        );
      })}
      {newColumn()}
    </div>
  );

  const openCard = openId ? d.cards.find((c) => c.id === openId && lists.has(c.columnId)) : undefined;
  const first = drag && d.cards.find((c) => c.id === drag.ids[0]);
  const { card: menuCard, column: menuColumn } = menuFor.current;
  const forColumn = columns.find((c) => c.id === menuColumn);
  const ids = menuCard ? group(menuCard) : [];

  const firstFace: Face = look !== 'box' ? 'plain' : first && first.columnId === bigId ? 'full' : 'title';

  // (The menus and dialogs are not in the page itself: a press in them is no press on the board.)
  return (
    <>
      <div ref={root} className={`kb ${look}`} data-undo={`board:${board.id} boards:all`} onPointerDown={still ? undefined : picked.frame}>
        {look === 'box' ? inBox() : look === 'rows' ? inRows() : inColumns()}
        {drag && first && (
          <div ref={ghost} className="kb-ghost" data-count={drag.ids.length > 1 ? drag.ids.length : undefined} style={{ width: drag.w, height: drag.h }}>
            <div className={`kb-card ${firstFace}`} style={colorOf(labels.get(first.labelId ?? ''))}>
              <Inside card={first} face={firstFace} handle={TOUCH_DEVICE} tick={look === 'rows' && done && <Tick on={first.columnId === done.id} label="" onTick={() => undefined} />} />
            </div>
          </div>
        )}
      </div>
      {menu.at && menuCard && ids.length > 0 && <RowMenu at={menu.at} width={236} title={ids.length > 1 ? `${ids.length} cards` : undefined} onClose={menu.close} choices={cardChoices(board, ids, () => setOpen(menuCard))} />}
      {menu.at && forColumn && <RowMenu at={menu.at} width={236} onClose={menu.close} choices={headingChoices(forColumn, { look, mobile, folded: folded.includes(forColumn.id), large: forColumn.id === bigId, onRename: () => rename(forColumn) })} />}
      {openCard && !still && <CardDialog card={openCard} board={board} label={labels.get(openCard.labelId ?? '')} column={columns.find((c) => c.id === openCard.columnId)!} onClose={() => setOpen(null)} />}
      {want?.board === board.id && (want.what === 'labels' || want.what === 'label') && !still && <LabelsDialog board={board} labels={[...labels.values()]} fresh={want.what === 'label'} forCards={want.cards} onClose={() => ask(null)} />}
    </>
  );

  function rename(column: Column): void {
    if (folded.includes(column.id) && look === 'columns') fold(column.id, false);
    setRenaming(column.id);
  }
}
