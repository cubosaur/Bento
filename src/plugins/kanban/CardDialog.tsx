import { useRef, useState, type CSSProperties } from 'react';
import { Icon } from '../../components/Icon';
import { RowMenu, type Choice } from '../../components/ItemMenus';
import { Dialog } from '../../components/Panels';
import { newId } from '../../lib/api';
import { TOUCH_DEVICE, useMenuAt } from '../../lib/app';
import { TAG_COLORS } from '../../lib/tags';
import { undoChoice } from '../../lib/undo';
import { MOST } from '../../../shared/kanban';
import { CardText } from './fields';
import { columnChoices, labelChoices } from './menus';
import { changeSteps, deleteCards, keepTyped, tickStep, typeCard, withStep, type Board, type Card, type Column, type Label, type Step } from './store';

/** A card that is open: its title, its text, its sub-tasks, its label and its column. */
export function CardDialog({ card, board, label, column, onClose }: { card: Card; board: Board; label?: Label; column: Column; onClose: () => void }) {
  const [list, setList] = useState<{ what: 'label' | 'column'; at: HTMLElement } | null>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  const steps = useRef<HTMLDivElement>(null);
  const menu = useMenuAt();
  const [menuFor, setMenuFor] = useState<Step | null>(null);

  /** On with the next line: the field of the sub-task after this one, else the one for a new one. */
  const goTo = (at: number) => steps.current?.querySelectorAll<HTMLElement>('textarea, input')[at]?.focus();
  const moveStep = (step: Step, by: -1 | 1) =>
    changeSteps(
      card.id,
      'move',
      (all) => {
        const at = all.findIndex((s) => s.id === step.id);
        const rest = all.filter((s) => s.id !== step.id);
        return [...rest.slice(0, at + by), all[at], ...rest.slice(at + by)];
      },
      false,
      step.id,
    );
  const stepChoices = (step: Step): (Choice | false)[] => {
    const at = card.steps.findIndex((s) => s.id === step.id);
    return [
      undoChoice(`step:${step.id}`),
      'sep',
      { icon: 'up', label: 'Move up', disabled: at <= 0, onPick: () => moveStep(step, -1) },
      { icon: 'down', label: 'Move down', disabled: at >= card.steps.length - 1, onPick: () => moveStep(step, 1) },
      'sep',
      { icon: 'trash', label: 'Delete', danger: true, onPick: () => changeSteps(card.id, 'delete', (all) => all.filter((s) => s.id !== step.id)) },
    ];
  };

  return (
    <Dialog
      title={card.title}
      onClose={onClose}
      head={
        <CardText
          key={card.id}
          className="kb-field kb-title"
          value={card.title}
          label="Title"
          placeholder="Title"
          max={MOST.title}
          line
          onType={(title) => typeCard(card.id, { title })}
          onKeep={(title) => keepTyped(card.id, { title })}
          onEmpty={(title) => typeCard(card.id, { title })}
          onEnter={() => text.current?.focus()}
        />
      }
    >
      <i className="kb-side" style={label ? ({ '--c': TAG_COLORS[label.color] } as CSSProperties) : undefined} />
      <div className="dialog-scroll kb-ed" style={label ? ({ '--c': TAG_COLORS[label.color] } as CSSProperties) : undefined}>
        <CardText key={card.id} fieldRef={text} className="kb-field" value={card.text} label="Text" placeholder="Text" max={MOST.text} onType={(t) => typeCard(card.id, { text: t })} onKeep={(t) => keepTyped(card.id, { text: t })} />
        <div className="kb-steps" ref={steps}>
          {card.steps.map((step, i) => (
            <div
              key={step.id}
              className={`kb-step${step.done ? ' y' : ''}`}
              {...menu.bind}
              onContextMenu={(e) => {
                setMenuFor(step);
                menu.bind.onContextMenu(e);
              }}
              onPointerDown={(e) => {
                setMenuFor(step);
                menu.bind.onPointerDown(e);
              }}
            >
              <button className={`tick kb-tick${step.done ? ' y' : ''}`} role="checkbox" aria-checked={step.done} aria-label={step.text} onClick={() => tickStep(card.id, step.id)}>
                {step.done && <Icon name="check" size={11} />}
              </button>
              <CardText
                className="kb-field"
                value={step.text}
                label="Sub-task"
                max={MOST.step}
                line
                onType={(t) => typeCard(card.id, withStep(card.id, step.id, t))}
                onKeep={(was) => keepTyped(card.id, withStep(card.id, step.id, was))}
                onEmpty={(was) => {
                  typeCard(card.id, withStep(card.id, step.id, was));
                  changeSteps(card.id, 'delete', (all) => all.filter((s) => s.id !== step.id), true);
                }}
                onEnter={() => goTo(i + 1)}
              />
            </div>
          ))}
          {card.steps.length < MOST.steps && <NewStep onAdd={(t) => changeSteps(card.id, 'new sub-task', (all) => [...all, { id: newId(), text: t, done: false }])} />}
        </div>
      </div>
      <div className="kb-foot">
        <button className="btn" aria-haspopup="menu" onClick={(e) => setList({ what: 'label', at: e.currentTarget })}>
          {label ? <i className="tag-dot" style={{ '--c': TAG_COLORS[label.color] } as CSSProperties} /> : <Icon name="tag" size={14} />}
          <span>{label?.name ?? 'Label'}</span>
          <Icon name="down" size={13} />
        </button>
        <button className="btn" aria-haspopup="menu" title={TOUCH_DEVICE ? undefined : 'Column'} onClick={(e) => setList({ what: 'column', at: e.currentTarget })}>
          <span>{column.name}</span>
          <Icon name="down" size={13} />
        </button>
        <button
          className="icon-btn"
          aria-label="Delete"
          title="Delete"
          onClick={() => {
            onClose();
            deleteCards([card.id]);
          }}
        >
          <Icon name="trash" size={16} />
        </button>
      </div>
      {list && <RowMenu anchor={list.at} width={200} onClose={() => setList(null)} choices={list.what === 'label' ? labelChoices(board.id, [card.id]) : columnChoices(board.id, [card.id])} />}
      {menu.at && menuFor && <RowMenu at={menu.at} onClose={menu.close} choices={stepChoices(menuFor)} />}
    </Dialog>
  );
}

/** The line for the next sub-task: Enter adds it, and so does a click elsewhere. */
function NewStep({ onAdd }: { onAdd: (text: string) => void }) {
  const [text, setText] = useState('');
  const add = () => {
    if (!text.trim()) return;
    onAdd(text.trim());
    setText('');
  };
  return (
    <div className="kb-step new">
      <input
        className="kb-field"
        value={text}
        maxLength={MOST.step}
        placeholder="Add sub-task…"
        aria-label="Add a sub-task"
        enterKeyHint="done"
        onChange={(e) => setText(e.target.value)}
        onBlur={add}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) add();
        }}
      />
    </div>
  );
}
