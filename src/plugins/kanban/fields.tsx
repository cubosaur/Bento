import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';

/* The fields of the boards: a name that is changed in its place, and the texts of a card. */

/** A name while it is changed: Enter and a click elsewhere keep it, Escape does not. */
export function NameField({ value, label, max, className = '', onDone }: { value: string; label: string; max: number; className?: string; onDone: (name: string | null) => void }) {
  const [text, setText] = useState(value);
  const done = useRef(false);
  const end = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    const name = text.trim();
    onDone(keep && name && name !== value ? name : null);
  };
  return (
    <span className={`name-field ${className}`}>
      <input
        autoFocus
        value={text}
        maxLength={max}
        aria-label={label}
        enterKeyHint="done"
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => end(true)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') end(true);
          else if (e.key === 'Escape') end(false);
        }}
      />
    </span>
  );
}

/** While somebody types, what they typed is saved after this long. */
const PAUSE_MS = 500;

/** A text of a card, as high as its lines. It is saved while it is typed (`onType`), and when the field
 *  is left the caller hears how it was before (`onKeep`: one step of Undo). `line`: no line breaks in
 *  it, and Enter is `onEnter`. One that must not be empty (`onEmpty`) says so when it is left. */
export function CardText({ value, label, placeholder, max, className, line, fieldRef, onType, onKeep, onEnter, onEmpty, onKeyDown }: { value: string; label: string; placeholder?: string; max: number; className: string; line?: boolean; fieldRef?: RefObject<HTMLTextAreaElement | null>; onType: (text: string) => void; onKeep: (was: string) => void; onEnter?: () => void; onEmpty?: (was: string) => void; onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void }) {
  const own = useRef<HTMLTextAreaElement>(null);
  const box = fieldRef ?? own;
  /** What stands in the field while it has the caret (null: it shows the text of the card). */
  const [typed, setTyped] = useState<string | null>(null);
  const was = useRef<string | null>(null);
  const timer = useRef(0);
  const now = useRef({ typed, onType, onKeep, onEmpty });
  now.current = { typed, onType, onKeep, onEmpty };

  const fit = () => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    // (With its border, which the height counts.)
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  };
  const shown = typed ?? value;
  useLayoutEffect(fit, [shown]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let width = el.clientWidth;
    const watch = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    watch.observe(el);
    return () => watch.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** The field is left: what was typed last is saved, and is a step of Undo. */
  const leave = () => {
    window.clearTimeout(timer.current);
    const before = was.current;
    const text = line ? (now.current.typed?.trim() ?? null) : now.current.typed;
    was.current = null;
    now.current.typed = null;
    if (before === null || text === null) return;
    if (!text.trim() && now.current.onEmpty) return now.current.onEmpty(before);
    now.current.onType(text);
    now.current.onKeep(before);
  };
  // (A dialog that closes takes the field away without a blur.)
  useEffect(() => leave, []);

  return (
    <textarea
      ref={box}
      className={className}
      rows={1}
      value={shown}
      maxLength={max}
      placeholder={placeholder}
      aria-label={label}
      spellCheck
      enterKeyHint={line ? 'done' : undefined}
      onFocus={() => {
        was.current = value;
      }}
      onChange={(e) => {
        // A keyboard of a phone that sends no Enter key: its line break is the Enter.
        if (line && (e.nativeEvent as InputEvent).inputType === 'insertLineBreak') return onEnter?.();
        const text = line ? e.target.value.replace(/\s*[\r\n]+\s*/g, ' ') : e.target.value;
        was.current ??= value;
        now.current.typed = text;
        setTyped(text);
        window.clearTimeout(timer.current);
        if (text.trim() || !onEmpty) timer.current = window.setTimeout(() => now.current.onType(text), PAUSE_MS);
      }}
      onBlur={() => {
        leave();
        setTyped(null);
      }}
      onKeyDown={(e) => {
        if (line && e.key === 'Enter' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          onEnter?.();
        } else onKeyDown?.(e);
      }}
    />
  );
}
