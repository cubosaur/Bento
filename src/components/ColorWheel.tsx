import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { fromHsv, hexOf, toHsv, type Hsv } from '../lib/colors';

/* A colour of one's own, in the look of Bento (the picker of the system looks different on every
 * device): the hue on a ring, in it a square with how strong the colour is (to the right) and how
 * light (up), and under them the colour as a number to type or paste. */

type Part = 'ring' | 'square';
const between = (n: number) => Math.max(0, Math.min(1, n));

/** `onShow`: at every step of a drag; `onKeep`: when it is let go, typed, or set by a key. */
export function ColorWheel({ value, onShow, onKeep, onEnter }: { value: string; onShow: (hex: string) => void; onKeep: (hex: string) => void; onEnter: () => void }) {
  // (Kept as hue, strength and lightness: a grey has no hue, and the ring must not jump there.)
  const [hsv, setHsv] = useState<Hsv>(() => toHsv(value));
  const [typed, setTyped] = useState<string | null>(null);
  const [held, setHeld] = useState<Part | null>(null);
  const wheel = useRef<HTMLDivElement>(null);
  const square = useRef<HTMLDivElement>(null);
  const hex = fromHsv(hsv);

  // Closed in the middle of a drag (Escape): what shows is kept.
  const shown = useRef<string | null>(null);
  const keep = useRef(onKeep);
  keep.current = onKeep;
  useEffect(() => () => void (shown.current && keep.current(shown.current)), []);

  const show = (next: Hsv) => {
    setHsv(next);
    setTyped(null);
    shown.current = fromHsv(next);
    onShow(shown.current);
  };
  const done = () => {
    if (shown.current) onKeep(shown.current);
    shown.current = null;
  };

  /** The colour at the pointer. (Shares of a measured box: the text size does not matter.) */
  const at = (part: Part, e: PointerEvent): Hsv => {
    const box = (part === 'ring' ? wheel : square).current!.getBoundingClientRect();
    const x = (e.clientX - box.left) / box.width;
    const y = (e.clientY - box.top) / box.height;
    if (part === 'square') return { ...hsv, s: between(x), v: between(1 - y) };
    return { ...hsv, h: ((Math.atan2(x - 0.5, 0.5 - y) * 180) / Math.PI + 360) % 360 };
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button) return;
    // The square and a little around it, else the ring.
    const box = square.current!.getBoundingClientRect();
    const near = 6;
    const inside = e.clientX > box.left - near && e.clientX < box.right + near && e.clientY > box.top - near && e.clientY < box.bottom + near;
    const part: Part = inside ? 'square' : 'ring';
    e.currentTarget.setPointerCapture(e.pointerId);
    setHeld(part);
    show(at(part, e));
  };
  const up = () => {
    setHeld(null);
    done();
  };

  const keys = (part: Part) => (e: KeyboardEvent) => {
    const x = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    const y = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
    if ((!x && !y) || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    const by = e.shiftKey ? 10 : 1;
    show(part === 'ring' ? { ...hsv, h: (hsv.h + (x || y) * by + 360) % 360 } : { ...hsv, s: between(hsv.s + (x * by) / 100), v: between(hsv.v + (y * by) / 100) });
    done();
  };

  const type = (text: string) => {
    setTyped(text);
    // (Three letters are half of a colour while six are typed: they count once the field is left.)
    const next = text.replace('#', '').trim().length === 6 ? hexOf(text) : undefined;
    if (next) set(next);
  };
  const set = (next: string) => {
    if (next === hex) return;
    setHsv(toHsv(next));
    onKeep(next);
  };
  const leave = () => {
    const next = typed === null ? undefined : hexOf(typed);
    if (next) set(next);
    setTyped(null);
  };

  const turn = (hsv.h * Math.PI) / 180;
  const percent = (n: number) => `${Math.round(n * 100)}%`;
  return (
    <>
      <div ref={wheel} className="cw-wheel" data-held={held ?? undefined} style={{ '--hue': hsv.h } as CSSProperties} onPointerDown={down} onPointerMove={(e) => held && show(at(held, e))} onPointerUp={up} onPointerCancel={up}>
        <div className="cw-ring" />
        <div ref={square} className="cw-square">
          <div
            className="cw-knob"
            role="slider"
            tabIndex={0}
            aria-label="Strength and lightness"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(hsv.s * 100)}
            aria-valuetext={`Strength ${percent(hsv.s)}, lightness ${percent(hsv.v)}`}
            style={{ left: place(hsv.s), top: place(1 - hsv.v), '--c': hex } as CSSProperties}
            onKeyDown={keys('square')}
          />
        </div>
        <div
          className="cw-knob hue"
          role="slider"
          tabIndex={0}
          aria-label="Colour"
          aria-valuemin={0}
          aria-valuemax={360}
          aria-valuenow={Math.round(hsv.h)}
          style={{ left: `calc(50% + (50% - var(--band) / 2) * ${Math.sin(turn)})`, top: `calc(50% - (50% - var(--band) / 2) * ${Math.cos(turn)})`, '--c': `hsl(${hsv.h} 100% 50%)` } as CSSProperties}
          onKeyDown={keys('ring')}
        />
      </div>
      <div className="cw-foot">
        <i className="cw-now" style={{ '--c': hex } as CSSProperties} />
        <input
          className="field"
          value={typed ?? hex.toUpperCase()}
          maxLength={9}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="characters"
          aria-label="The colour as a number"
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => type(e.target.value)}
          onBlur={leave}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            leave();
            onEnter();
          }}
        />
      </div>
    </>
  );
}

/** A place in the square, to a tenth of a percent. */
function place(n: number): string {
  return `${Math.round(n * 1000) / 10}%`;
}
