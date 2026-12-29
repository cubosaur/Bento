import { useState, type CSSProperties } from 'react';
import { DraftField } from '../../components/DraftField';
import { Icon } from '../../components/Icon';
import { RowMenu } from '../../components/ItemMenus';
import { Dialog } from '../../components/Panels';
import { TAG_COLOR_KEYS, TAG_COLORS } from '../../lib/tags';
import { MOST } from '../../../shared/kanban';
import { NameField } from './fields';
import { addLabel, changeLabel, deleteLabel, nextColor, type Board, type Label } from './store';

const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** The labels of a board: they are its own, and no tags. `fresh`: it opens on the line for a new one, and
 *  `forCards` get that one. */
export function LabelsDialog({ board, labels, fresh, forCards, onClose }: { board: Board; labels: Label[]; fresh: boolean; forCards?: string[]; onClose: () => void }) {
  const [draft, setDraft] = useState<number | null>(fresh ? 0 : null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [colour, setColour] = useState<{ label: Label; at: HTMLElement } | null>(null);
  return (
    <Dialog title="Labels" onClose={onClose}>
      <div className="dialog-scroll kb-labels">
        {labels.map((label) => (
          <div key={label.id} className="kb-label" style={{ '--c': TAG_COLORS[label.color] } as CSSProperties}>
            <button className="color-dot" aria-label="Colour" title="Colour" style={{ background: TAG_COLORS[label.color] }} onClick={(e) => setColour({ label, at: e.currentTarget })} />
            {renaming === label.id ? (
              <NameField
                value={label.name}
                label="Name of the label"
                max={MOST.name}
                onDone={(name) => {
                  setRenaming(null);
                  if (name) changeLabel(label.id, { name });
                }}
              />
            ) : (
              <button className="kb-label-name" onClick={() => setRenaming(label.id)}>
                {label.name}
              </button>
            )}
            <button className="icon-btn" aria-label={`Delete ${label.name}`} title="Delete" onClick={() => deleteLabel(label.id)}>
              <Icon name="trash" size={15} />
            </button>
          </div>
        ))}
        {draft === null ? (
          <button className="new-card kb-label-new" onClick={() => setDraft(0)}>
            <Icon name="plus" size={15} />
            <span>New label</span>
          </button>
        ) : (
          <div className="kb-label">
            <i className="color-dot" style={{ background: TAG_COLORS[nextColor(board.id)] }} />
            <DraftField
              key={draft}
              placeholder="Name"
              label="Name of the new label"
              max={MOST.name}
              onAdd={(name, stay) => {
                addLabel(board.id, name, forCards);
                // (It was made for these cards: that is all.)
                if (forCards) onClose();
                else if (stay) setDraft(draft + 1);
                return !forCards;
              }}
              onClose={() => setDraft(null)}
            />
          </div>
        )}
      </div>
      {colour && <RowMenu anchor={colour.at} width={180} onClose={() => setColour(null)} choices={TAG_COLOR_KEYS.map((k) => ({ icon: 'palette', dot: TAG_COLORS[k], label: cap(k), key: colour.label.color === k ? '✓' : undefined, onPick: () => changeLabel(colour.label.id, { color: k }) }))} />}
    </Dialog>
  );
}
