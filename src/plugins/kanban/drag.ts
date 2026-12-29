import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { calm } from '../../lib/look';
import { inPage } from '../../lib/zoom';

/* A card that is dragged on a board: it leaves its place, a copy follows the pointer, and the others
 * make room where it would land. The page has `data-drop` (a column) on what takes cards, and
 * `data-cards` on the list in it; a column without a list (folded, or small) takes them at its top. */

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

  useLayoutEffect(() => {
    if (!ghost.current) return;
    ghost.current.style.left = `${place.current.x}px`;
    ghost.current.style.top = `${place.current.y}px`;
  });

  const start = (e: ReactPointerEvent<HTMLElement>, id: string) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const target = e.target as HTMLElement;
    // A finger scrolls: it drags a card by its handle.
    const touch = e.pointerType === 'touch';
    if (touch ? !target.closest('.grip') : target.closest('button, input, textarea, a')) return;
    const { pointerId } = e;
    const from = e.currentTarget.getBoundingClientRect();
    const [x0, y0] = [e.clientX, e.clientY];
    let [x, y] = [x0, y0];
    let now: Drag | null = null;
    let frame = 0;
    let turned = 0;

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
        const cards = [...list.querySelectorAll<HTMLElement>(`${CARDS}:not(.src)`)];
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
      if (by) high.scrollTop += by;
      const wide = root.querySelector<HTMLElement>('.kb-cols');
      const left = wide?.scrollLeft;
      if (wide && wide.scrollWidth > wide.clientWidth + 1) {
        const r = wide.getBoundingClientRect();
        const side = x < r.left + 30 ? -1 : x > r.right - 30 ? 1 : 0;
        if (!side) turned = time;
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
      if (!now) {
        if (Math.hypot(x - x0, y - y0) < 5) return;
        now = { ids: latest.current.group(id), over: latest.current.columnOf(id), at: -1, w: inPage(from.width), h: inPage(from.height) };
        document.body.classList.add('dragging-card');
        getSelection()?.removeAllRanges();
        turned = performance.now();
        frame = requestAnimationFrame(scroll);
      }
      place.current = { x: inPage(x - (x0 - from.left)), y: inPage(y - (y0 - from.top)) };
      if (ghost.current) {
        ghost.current.style.left = `${place.current.x}px`;
        ghost.current.style.top = `${place.current.y}px`;
      }
      find();
    };
    const finish = (take: boolean) => {
      cancelAnimationFrame(frame);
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
    const up = (ev: PointerEvent) => ev.pointerId === pointerId && finish(true);
    const off = (ev: PointerEvent) => ev.pointerId === pointerId && finish(false);
    const cancel = () => finish(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || !now) return;
      ev.stopPropagation();
      finish(false);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', off);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', key, true);
  };

  return { drag, start, ghost, justDragged };
}
