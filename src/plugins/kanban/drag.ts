import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { buzz, HOLD_MS, noClick } from '../../lib/app';
import { calm } from '../../lib/look';
import { inPage } from '../../lib/zoom';

/* A card that is dragged on a board: it leaves its place, a copy follows the pointer, and the others
 * make room where it would land. The page has `data-drop` (a column) on what takes cards, and
 * `data-cards` on the list in it; a column without a list (folded, or small) takes them at its top.
 *
 * A mouse drags a card at once. A finger scrolls, and lifts a card once it was held on it, anywhere;
 * let go where it was lifted, the card opens its menu (so no menu is in the way of a drag). By its
 * handle a finger drags it at once. */

/** The cards of the page: found by their id. */
const CARDS = '.kb-card[data-card]';
const GLIDE = 'kb-glide';

/** Cards glide to where they are after a change. `snap` before the change keeps where they are now
 *  (`from`: a card that comes from somewhere else, as from the pointer). */
export function useGlide(root: RefObject<HTMLElement | null>): (from?: [id: string, at: DOMRect]) => void {
  const was = useRef<Map<string, DOMRect> | null>(null);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = null;
    if (!before || !root.current) return;
    for (const el of root.current.querySelectorAll<HTMLElement>(CARDS)) {
      const from = before.get(el.dataset.card!);
      for (const a of el.getAnimations()) if (a.id === GLIDE) a.cancel();
      const to = el.getBoundingClientRect();
      if (!to.width) continue;
      if (!from) {
        el.animate([{ opacity: 0, scale: 0.94 }, { opacity: 1, scale: 1 }], { id: GLIDE, duration: 220, easing: 'ease-out' });
        continue;
      }
      const [x, y] = [inPage(from.left - to.left), inPage(from.top - to.top)];
      if (Math.abs(x) + Math.abs(y) > 1) el.animate([{ translate: `${x}px ${y}px` }, { translate: '0 0' }], { id: GLIDE, duration: 340, easing: 'cubic-bezier(0.2, 0.95, 0.3, 1.04)' });
    }
  });
  return (from) => {
    if (calm() || !root.current) return;
    if (!was.current) {
      was.current = new Map();
      for (const el of root.current.querySelectorAll<HTMLElement>(CARDS)) {
        const r = el.getBoundingClientRect();
        if (r.width) was.current.set(el.dataset.card!, r);
      }
    }
    if (from) was.current.set(...from);
  };
}

export interface Drag {
  /** The first one is under the pointer. */
  ids: string[];
  /** The column it would land in, and before which of the cards that do not move. */
  over: string;
  at: number;
  /** The size of the card, for its copy and for the room it gets. */
  w: number;
  h: number;
}

interface Asked {
  root: RefObject<HTMLElement | null>;
  /** The cards that go with this one, in their order. */
  group: (id: string) => string[];
  columnOf: (id: string) => string;
  snap: ReturnType<typeof useGlide>;
  onDrop: (ids: string[], columnId: string, at: number) => void;
  /** A finger held a card and let it go where it was. */
  onHeld: (id: string, x: number, y: number) => void;
}

export function useCardDrag(asked: Asked): {
  drag: Drag | null;
  start: (e: ReactPointerEvent<HTMLElement>, id: string) => void;
  /** The copy under the pointer. */
  ghost: RefObject<HTMLDivElement | null>;
  /** A drag just ended: the click that follows is no click on a card. */
  justDragged: RefObject<boolean>;
} {
  const [drag, setDrag] = useState<Drag | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const justDragged = useRef(false);
  /** Where the copy stands, in pixels of the page. */
  const place = useRef({ x: 0, y: 0 });
  const latest = useRef(asked);
  latest.current = asked;
  /** A finger has a card: the page does not scroll under it. */
  const lifted = useRef(false);

  // (Not through React: its touchmove cannot stop a scroll. And one that comes only with the press
  // comes too late.)
  useEffect(() => {
    const el = asked.root.current;
    const stay = (e: TouchEvent) => lifted.current && e.cancelable && e.preventDefault();
    el?.addEventListener('touchmove', stay, { passive: false });
    return () => el?.removeEventListener('touchmove', stay);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    if (!ghost.current) return;
    ghost.current.style.left = `${place.current.x}px`;
    ghost.current.style.top = `${place.current.y}px`;
  });

  const start = (e: ReactPointerEvent<HTMLElement>, id: string) => {
    // (A second finger does nothing.)
    if (e.button !== 0 || !e.isPrimary || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const target = e.target as HTMLElement;
    const touch = e.pointerType === 'touch';
    if (!touch && target.closest('button, input, textarea, a')) return;
    const grip = !!target.closest('.grip');
    const { pointerId } = e;
    const from = e.currentTarget.getBoundingClientRect();
    const [x0, y0] = [e.clientX, e.clientY];
    let [x, y] = [x0, y0];
    let now: Drag | null = null;
    let frame = 0;
    let turned = 0;
    /** The card went somewhere (a finger that is held is never quite still). */
    let moved = false;
    /** A finger often lifts a card near an edge: there nothing scrolls before it was away from the
     *  edge, or went on towards it. */
    const free = { x: !touch, y: !touch };

    const lift = () => {
      now = { ids: latest.current.group(id), over: latest.current.columnOf(id), at: -1, w: inPage(from.width), h: inPage(from.height) };
      document.body.classList.add('dragging-card');
      getSelection()?.removeAllRanges();
      lifted.current = touch;
      turned = performance.now();
      frame = requestAnimationFrame(scroll);
      follow();
    };

    const find = () => {
      const root = latest.current.root.current;
      if (!root || !now) return;
      let drop = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop]') ?? null;
      if (!drop || !root.contains(drop)) {
        // Between two columns, or under one: the nearest.
        let near = Infinity;
        for (const el of root.querySelectorAll<HTMLElement>('[data-drop]')) {
          const r = el.getBoundingClientRect();
          const far = r.width ? Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom)) : Infinity;
          if (far < near) [near, drop] = [far, el];
        }
      }
      if (!drop) return;
      const over = drop.dataset.drop!;
      const list = drop.querySelector<HTMLElement>('[data-cards]');
      let at = 0;
      if (list) {
        const box = list.getBoundingClientRect();
        const px = inPage(x - box.left);
        const py = inPage(y - box.top) + list.scrollTop;
        // (By where they are laid out, not where they glide just now.)
        const { ids } = now;
        const cards = [...list.querySelectorAll<HTMLElement>(CARDS)].filter((c) => !ids.includes(c.dataset.card!));
        const grid = getComputedStyle(list).gridTemplateColumns.split(' ').length > 1;
        at = cards.findIndex((c) => (grid ? py < c.offsetTop || (py < c.offsetTop + c.offsetHeight + 6 && px < c.offsetLeft + c.offsetWidth / 2) : py < c.offsetTop + c.offsetHeight / 2));
        if (at < 0) at = cards.length;
      }
      if (over === now.over && at === now.at) return;
      latest.current.snap();
      setDrag((now = { ...now, over, at }));
    };

    /** Near an edge what is under the pointer scrolls: a list, all rows, or the columns (on a phone
     *  one column at a time). */
    const scroll = (time: number) => {
      frame = requestAnimationFrame(scroll);
      const root = latest.current.root.current;
      if (!root || !now) return;
      const list = root.querySelector<HTMLElement>(`[data-drop="${CSS.escape(now.over)}"] [data-cards]`);
      const high = list && list.scrollHeight > list.clientHeight + 1 ? list : root;
      const v = high.getBoundingClientRect();
      const by = y < v.top + 34 ? -8 : y > v.bottom - 34 ? 8 : 0;
      const top = high.scrollTop;
      if (!by || (y - y0) * by > 96) free.y = true;
      if (free.y) high.scrollTop += by;
      const wide = root.querySelector<HTMLElement>('.kb-cols');
      const left = wide?.scrollLeft;
      if (wide && wide.scrollWidth > wide.clientWidth + 1) {
        const r = wide.getBoundingClientRect();
        const side = x < r.left + 30 ? -1 : x > r.right - 30 ? 1 : 0;
        if (!side || (x - x0) * side > 12) free.x = true;
        if (!side || !free.x) turned = time;
        else if (!touch) wide.scrollLeft += side * 9;
        else if (time - turned > 420) {
          turned = time + 260;
          wide.scrollBy({ left: side * wide.clientWidth * 0.86, behavior: calm() ? 'auto' : 'smooth' });
          window.setTimeout(find, 330);
        }
      }
      if (high.scrollTop !== top || (!touch && wide?.scrollLeft !== left)) find();
    };

    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (!touch && ev.buttons === 0) return finish(false);
      [x, y] = [ev.clientX, ev.clientY];
      const far = Math.hypot(x - x0, y - y0);
      if (far > 8) moved = true;
      if (now) return follow();
      // A finger that moves before it lifted the card scrolls.
      if (touch && !grip) return moved ? finish(false) : undefined;
      if (far >= 5) lift();
    };
    const follow = () => {
      place.current = { x: inPage(x - (x0 - from.left)), y: inPage(y - (y0 - from.top)) };
      if (ghost.current) {
        ghost.current.style.left = `${place.current.x}px`;
        ghost.current.style.top = `${place.current.y}px`;
      }
      find();
    };
    const timer = touch
      ? window.setTimeout(() => {
          if (now) return;
          buzz();
          noClick();
          lift();
        }, HOLD_MS)
      : 0;
    const finish = (take: boolean) => {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      lifted.current = false;
      // (It may come only when the finger is gone.)
      window.setTimeout(() => window.removeEventListener('contextmenu', noMenu, true), 400);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', off);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', key, true);
      if (!now) return;
      const { ids, over, at } = now;
      now = null;
      document.body.classList.remove('dragging-card');
      justDragged.current = true;
      window.setTimeout(() => (justDragged.current = false), 60);
      latest.current.snap(ghost.current ? [ids[0], ghost.current.getBoundingClientRect()] : undefined);
      if (take && at >= 0) latest.current.onDrop(ids, over, at);
      setDrag(null);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const held = touch && !!now && !moved;
      finish(!held);
      if (held) latest.current.onHeld(id, x, y);
    };
    const off = (ev: PointerEvent) => ev.pointerId === pointerId && finish(false);
    const cancel = () => finish(false);
    /** The phone asks for a menu by itself while a finger is held, wherever the card is by then. */
    const noMenu = (ev: Event) => {
      ev.preventDefault();
      ev.stopPropagation();
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || !now) return;
      ev.stopPropagation();
      finish(false);
    };
    if (touch) window.addEventListener('contextmenu', noMenu, true);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', off);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', key, true);
  };

  return { drag, start, ghost, justDragged };
}
