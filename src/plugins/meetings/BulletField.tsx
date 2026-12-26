import { useEffect, useLayoutEffect, useRef } from 'react';
import { asPoints, polishAll, upFirst } from '../../../shared/points';

/** The lines of the list as text: one line for each point, without the bullets. */
function read(ul: HTMLElement): string {
  return [...ul.children].map((li) => (li.textContent ?? '').replace(/ /g, ' ').replace(/\s*\n\s*/g, ' ')).join('\n');
}

/** Is the list as this field writes it: only points, and only text in them? (A paste, a drop or
 *  a key of the browser can leave something else: it is then written again from its text.) */
function tidy(ul: HTMLElement): boolean {
  return ul.children.length > 0 && [...ul.childNodes].every((n) => n instanceof HTMLLIElement && [...n.children].every((c) => c.tagName === 'BR'));
}

function fill(ul: HTMLElement, text: string): void {
  ul.replaceChildren(
    ...asPoints(text).split('\n').map((line) => {
      const li = document.createElement('li');
      if (line) li.textContent = line;
      else li.append(document.createElement('br'));
      return li;
    }),
  );
}

/** The caret to the end of a point. */
function caretTo(li: Element): void {
  const range = document.createRange();
  range.selectNodeContents(li);
  range.collapse(false);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
}

/** The point the caret is in, and is the caret at its very start? */
function where(ul: HTMLElement): { li: HTMLLIElement | null; atStart: boolean; collapsed: boolean } {
  const sel = window.getSelection();
  const node = sel?.anchorNode ?? null;
  if (!sel || !node || !ul.contains(node)) return { li: null, atStart: false, collapsed: true };
  const li = (node instanceof Element ? node : node.parentElement)?.closest('li') ?? null;
  if (!li || !ul.contains(li) || !sel.rangeCount) return { li: null, atStart: false, collapsed: sel.isCollapsed };
  const before = document.createRange();
  before.selectNodeContents(li);
  before.setEnd(sel.getRangeAt(0).startContainer, sel.getRangeAt(0).startOffset);
  return { li, atStart: before.toString().length === 0, collapsed: sel.isCollapsed };
}

/** My own notes of a meeting (1.43): every line is a point with a bullet, and
 *  Enter (Ctrl+Enter too) starts the next point. The text is kept as lines, without the
 *  bullets. It is a list that can be typed into and not a textarea, so a long point wraps under
 *  its own text and not under its bullet. */
export function BulletField({ value, placeholder, label, onChange, focus }: { value: string; placeholder: string; label: string; onChange: (v: string) => void; /** The caret goes to the end of the field (a note that was just asked for from a meeting). */ focus?: boolean }) {
  const ref = useRef<HTMLUListElement>(null);
  const change = useRef(onChange);
  change.current = onChange;

  useEffect(() => {
    const ul = ref.current;
    if (!focus || !ul) return;
    ul.focus({ preventScroll: true });
    if (ul.lastElementChild) caretTo(ul.lastElementChild);
    ul.closest('.note')?.scrollIntoView({ block: 'center' });
  }, [focus]);

  // The text from outside (the note loaded, the server answered): the list is written again.
  // What was typed here is in the list already, and the caret stays where it is.
  useLayoutEffect(() => {
    const ul = ref.current;
    if (ul && !(tidy(ul) && (read(ul) === value || read(ul) === asPoints(value)))) fill(ul, value);
  }, [value]);

  useEffect(() => {
    const ul = ref.current;
    if (!ul) return;
    /** The next point, unless the caret stands in an empty one (no empty points in a row). */
    const next = () => {
      const { li, collapsed } = where(ul);
      if (li && collapsed && !(li.textContent ?? '').trim()) return;
      document.execCommand('insertParagraph');
    };
    const before = (e: InputEvent) => {
      // No bold, italics or lists inside the list: it is text.
      if (e.inputType.startsWith('format') || e.inputType === 'insertFromDrop') return e.preventDefault();
      if (e.inputType === 'insertLineBreak') {
        e.preventDefault();
        next();
      } else if (e.inputType === 'insertParagraph') {
        const { li, collapsed } = where(ul);
        if (li && collapsed && !(li.textContent ?? '').trim()) e.preventDefault();
      } else if (e.inputType === 'insertText' && e.data && /^\p{Ll}/u.test(e.data)) {
        // The first letter of a point is a capital as it is typed (on a phone the keyboard does
        // it: `autoCapitalize`, and the words come as a composition).
        const { li, atStart, collapsed } = where(ul);
        if (li && collapsed && atStart && !(li.textContent ?? '').trim()) {
          e.preventDefault();
          document.execCommand('insertText', false, upFirst(e.data));
        }
      } else if (e.inputType === 'deleteContentBackward') {
        // At the start of the first point there is nothing to join it to (the browser would
        // take the point out of the list).
        const { li, atStart, collapsed } = where(ul);
        if (li && collapsed && atStart && !li.previousElementSibling) e.preventDefault();
      }
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') ul.blur();
      else if (e.key === 'Enter' && !e.isComposing && (e.ctrlKey || e.metaKey || e.shiftKey)) {
        e.preventDefault();
        next();
      }
    };
    const input = () => {
      if (!tidy(ul)) {
        // Something else than points got in: the list again, from its lines.
        const lines = [...ul.childNodes].flatMap((n) => (n instanceof HTMLElement ? n.innerText : (n.textContent ?? '')).split('\n').map((l) => l.trim())).filter(Boolean);
        fill(ul, lines.join('\n'));
        if (ul.lastElementChild) caretTo(ul.lastElementChild);
      }
      change.current(read(ul));
    };
    const paste = (e: ClipboardEvent) => {
      e.preventDefault();
      // Text only, a point for each line; a bullet that comes with a line is not kept.
      const lines = (e.clipboardData?.getData('text/plain') ?? '').split(/\r?\n/).map((l) => l.replace(/^\s*[-*•·–]\s+/, '').trim()).filter(Boolean);
      lines.forEach((line, i) => {
        if (i > 0) document.execCommand('insertParagraph');
        document.execCommand('insertText', false, line);
      });
    };
    // Leaving the field: points without text go (one stays, for the next time), and each point
    // gets its capital and its full stop. Not when only the window lost the focus (another app
    // in the middle of a point): the field still has the caret then.
    const blur = () => {
      if (document.activeElement === ul) return;
      const kept = polishAll(read(ul));
      if (kept !== read(ul)) {
        fill(ul, kept);
        change.current(kept);
      }
    };
    ul.addEventListener('beforeinput', before);
    ul.addEventListener('keydown', key);
    ul.addEventListener('input', input);
    ul.addEventListener('paste', paste);
    ul.addEventListener('blur', blur);
    return () => {
      ul.removeEventListener('beforeinput', before);
      ul.removeEventListener('keydown', key);
      ul.removeEventListener('input', input);
      ul.removeEventListener('paste', paste);
      ul.removeEventListener('blur', blur);
    };
  }, []);

  // React does not draw the points: they are the text of the field.
  return <ul ref={ref} className={`note-body note-points${value.trim() ? '' : ' empty'}`} style={{ '--ph': JSON.stringify(placeholder) } as React.CSSProperties} contentEditable suppressContentEditableWarning autoCapitalize="sentences" role="textbox" aria-multiline="true" aria-label={label} spellCheck />;
}
