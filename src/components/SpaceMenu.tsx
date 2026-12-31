import { useEffect, useState } from 'react';
import { buzz, HOLD_MS, noClick } from '../lib/app';
import { redoChoice, undoChoice } from '../lib/undo';
import { RowMenu } from './ItemMenus';

/** The thing inside had a menu of its own, and took the event (lib/app.ts: useMenuAt). */
type Taken = Event & { bentoMenu?: boolean };

/** What a menu is about at this place: the nearest box that says with `data-undo` what it is. Null: a
 *  field, a menu or a dialog, or nothing to take back or do again there. */
function aboutAt(target: HTMLElement | null, not = ''): string[] | null {
  if (target?.closest?.(`input, textarea, select, [contenteditable="true"], [data-popover], .dialog-backdrop${not}`)) return null;
  const about = target?.closest?.<HTMLElement>('[data-undo]')?.dataset.undo?.split(' ') ?? [];
  return undoChoice(...about) || redoChoice(...about) ? about : null;
}

/** The menu of an empty place (of a day, a column, a list): Undo and Redo of what came, went or moved
 *  there (1.57; until 2.22 of the last step anywhere). Nothing of that: no menu.
 *
 *  The right-click menu of the browser or of the Windows app (Back, Paste, Inspect) never shows,
 *  also not in a text field: a right click shows only a menu of Bento. Copy and paste stay on the keys. */
export function SpaceMenu() {
  const [at, setAt] = useState<{ x: number; y: number; about: string[] } | null>(null);
  useEffect(() => {
    const menu = (e: MouseEvent) => {
      const taken = e.defaultPrevented || (e as Taken).bentoMenu;
      e.preventDefault();
      // (A finger: the hold below. Some phones also send this, some do not.)
      if (taken || (e as PointerEvent).pointerType === 'touch') return;
      const about = aboutAt(e.target as HTMLElement | null);
      if (about) setAt({ x: e.clientX, y: e.clientY, about });
    };
    // A finger that is held there.
    let hold: { timer: number; x: number; y: number } | null = null;
    const letGo = () => {
      window.clearTimeout(hold?.timer);
      hold = null;
    };
    const down = (e: PointerEvent) => {
      letGo();
      // (A task and a card of a board have a hold of their own that takes no event.)
      const about = e.pointerType !== 'touch' || (e as Taken).bentoMenu ? null : aboutAt(e.target as HTMLElement | null, ', button, [role="button"], .grip, .item');
      if (!about) return;
      const { clientX: x, clientY: y } = e;
      const timer = window.setTimeout(() => {
        hold = null;
        buzz();
        setAt({ x: x - 12, y: y + 14, about });
        noClick();
      }, HOLD_MS);
      hold = { timer, x, y };
    };
    // The finger moves: it scrolls the page.
    const move = (e: PointerEvent) => void (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 8 && letGo());
    window.addEventListener('contextmenu', menu);
    window.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', letGo);
    window.addEventListener('pointercancel', letGo);
    return () => {
      letGo();
      window.removeEventListener('contextmenu', menu);
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', letGo);
      window.removeEventListener('pointercancel', letGo);
    };
  }, []);
  const choices = at ? [undoChoice(...at.about), redoChoice(...at.about)] : [];
  // (Ctrl+Z while it is open may leave nothing in it.)
  return at && choices.some(Boolean) && <RowMenu at={at} width={200} onClose={() => setAt(null)} choices={choices} />;
}
