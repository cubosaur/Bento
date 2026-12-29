import type { ComponentType } from 'react';
import { Icon } from '../../components/Icon';
import { Choice, OptionRow, SetCard } from '../../components/SettingsKit';
import { useSignal } from '../../lib/signal';
import { Box, Columns, Rows } from './picture';
import { prefs, setPrefs, type Look } from './prefs';

/* The setting of Board (Settings, Plugins): how a board shows. */

const LOOKS: { id: Look; label: string; drawing: ComponentType }[] = [
  { id: 'columns', label: 'Columns', drawing: Columns },
  { id: 'box', label: 'Bento box', drawing: Box },
  { id: 'rows', label: 'Rows', drawing: Rows },
];

/** A small window with a board in it: the tip of a choice. */
const Preview = ({ of: Drawing }: { of: ComponentType }) => (
  <span className="newtab-pre">
    <span className="newtab-pre-bar">
      <i />
      <Icon name="plus" size={9} />
    </span>
    <svg className="kb-pre" viewBox="0 0 160 100">
      <Drawing />
    </svg>
  </span>
);

export function ViewCard() {
  const { view } = useSignal(prefs);
  return (
    <SetCard title="View">
      <div className="set-switches">
        <OptionRow title="Layout" text="Columns next to each other, one large column with the others around it, or a row for each column.">
          <Choice<Look> label="Layout" value={view} onChange={(look) => setPrefs({ view: look })} options={LOOKS.map(({ id, label, drawing }) => ({ id, label, preview: <Preview of={drawing} /> }))} />
        </OptionRow>
      </div>
    </SetCard>
  );
}
