import { useRef, useState } from 'react';
import { ColorWheel } from '../components/ColorWheel';
import { Floating } from '../components/ItemMenus';
import { OptionRow } from '../components/SettingsKit';
import { TOUCH_DEVICE } from '../lib/app';
import { STANDARD_ACCENT, TAG_COLORS } from '../lib/colors';
import { accentHex, accentPref, ownAccent, setAccent, showAccent } from '../lib/look';
import { useSignal } from '../lib/signal';

/* The accent of Bento (lib/look.ts): the standard one, the colours of the tags, and one of the
 * person's own, picked on a wheel. */

const OWN = 'Your own colour';
const cap = (key: string) => key[0].toUpperCase() + key.slice(1);
const HUES = 'conic-gradient(#ff5a4e, #f4d35e, #4cc38a, #45c4c0, #5b9dff, #c58bf2, #f06ba8, #ff5a4e)';

export function AccentRow() {
  const pref = useSignal(accentPref);
  const own = useSignal(ownAccent);
  const [wheel, setWheel] = useState(false);
  const last = useRef<HTMLButtonElement>(null);
  const isOwn = pref !== 'standard' && !TAG_COLORS[pref];
  // (While one is dragged it shows here too, before it is kept.)
  const mine = isOwn ? pref : own;
  const name = isOwn ? OWN : cap(pref);

  const dot = (id: string, label: string, background: string) => (
    <button key={id} type="button" role="radio" aria-checked={pref === id} aria-label={label} title={label} className={`color-dot${pref === id ? ' active' : ''}`} style={{ background }} onClick={() => setAccent(id)} />
  );
  const close = () => setWheel(false);

  return (
    // (A touch device shows no tips: there the name of the picked one stands under the title.)
    <OptionRow title="Accent colour" text={TOUCH_DEVICE ? name : 'For buttons, links and what is picked.'}>
      <div className={`accents${TOUCH_DEVICE ? ' touch' : ''}`} role="radiogroup" aria-label="Accent colour">
        {dot('standard', 'Standard', `linear-gradient(135deg, ${STANDARD_ACCENT.dark} 50%, ${STANDARD_ACCENT.light} 50%)`)}
        {Object.entries(TAG_COLORS).map(([key, hex]) => dot(key, cap(key), hex))}
        <button
          ref={last}
          type="button"
          role="radio"
          aria-checked={isOwn}
          aria-label={OWN}
          aria-haspopup="dialog"
          aria-expanded={wheel}
          title={OWN}
          className={`color-dot${isOwn ? ' active' : ''}`}
          style={{ background: mine ? `radial-gradient(circle, ${mine} 52%, transparent 56%), ${HUES}` : HUES }}
          onClick={() => {
            // The one picked before is there again; the wheel starts from it, else from the accent.
            if (!wheel && !isOwn && own) setAccent(own);
            setWheel(!wheel);
          }}
        />
      </div>
      {wheel && (
        <Floating anchor={last.current ?? undefined} width={248} className="color-pop" onClose={close}>
          <ColorWheel value={accentHex(accentPref.value)} onShow={showAccent} onKeep={setAccent} onEnter={close} />
        </Floating>
      )}
    </OptionRow>
  );
}
