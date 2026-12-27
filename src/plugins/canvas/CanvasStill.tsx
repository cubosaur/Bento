import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LockStill } from '../../components/PinLock';
import { bounds, union } from '../../../shared/canvas/geometry';
import { readCover } from '../../../shared/canvas/coverData';
import type { CanvasElement } from '../../../shared/canvas/model';
import { theme } from '../../lib/look';
import { useSignal } from '../../lib/signal';
import { zoom } from '../../lib/zoom';
import { backgroundLayer, DotLayer } from './background';
import './canvas.css';
import { ElementView } from './elements';
import { CanvasList } from './List';
import { prefs, view } from './prefs';
import { boards, lastBoard, lookAt, nameOf, readList, type Board } from './store';

/* Canvas in a new tab (lib/still.ts): all of the canvas that was opened last, with nothing over it.
 * A locked one is locked there, also while the lock is open. No canvas yet: the page as it is. */

/** Room around what is on it. */
const EDGE = 40;
/** A picture that shows no wider than this is drawn from its small copy. */
const SMALL = 260;

/** What stands behind the panel of a locked canvas, made up. */
export const LockVeil = () => (
  <div className="cv-veil" aria-hidden="true">
    {Array.from({ length: 9 }, (_, i) => (
      <i key={i} />
    ))}
  </div>
);

export function CanvasStill() {
  const all = useSignal(boards);
  useSignal(view);
  useEffect(() => void readList().catch(() => undefined), []);
  if (!all) return <div className="cv-still" />;
  const board = lastBoard(all);
  if (!board) return <CanvasList />;
  if (board.locked) return <LockStill name={nameOf(board)} veil={<LockVeil />} />;
  return <Look key={board.id} board={board} />;
}

function Look({ board }: { board: Board }) {
  const box = useRef<HTMLDivElement>(null);
  const lines = useRef<HTMLDivElement>(null);
  const dots = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  // (What its card draws, until all of it is there.)
  const [els, setEls] = useState<CanvasElement[]>(() => readCover(board.cover)?.els ?? []);
  const { background, strength } = useSignal(prefs);
  const light = useSignal(theme) === 'light';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => lookAt(board, setEls), [board.id, board.changedAt]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const byId = useMemo(() => new Map(els.map((e) => [e.id, e])), [els]);
  /** All of it, in the middle, and never larger than it is. */
  const cam = useMemo(() => {
    const b = union(els.map(bounds)) ?? { x: 0, y: 0, w: 0, h: 0 };
    const z = Math.max(0.01, Math.min((size.w - 2 * EDGE) / Math.max(1, b.w), (size.h - 2 * EDGE) / Math.max(1, b.h), 1));
    return { x: (size.w - b.w * z) / 2 - b.x * z, y: (size.h - b.h * z) / 2 - b.y * z, z };
  }, [els, size]);

  const layer = useRef<DotLayer | null>(null);
  useLayoutEffect(() => {
    if (!size.w || !box.current) return;
    layer.current ??= dots.current && new DotLayer(dots.current);
    // (A dot is one pixel: on a page that is drawn much smaller only some of them would show.)
    const seen = box.current.getBoundingClientRect().width / zoom() / size.w > 0.6;
    layer.current?.update(background === 'dots' && seen ? cam : null, size.w, size.h, strength / 100, light);
    const grid = backgroundLayer(background, cam, strength / 100, light);
    const el = lines.current;
    if (!el) return;
    el.style.backgroundImage = grid?.backgroundImage ?? 'none';
    el.style.backgroundSize = grid?.backgroundSize ?? '';
    el.style.backgroundPosition = grid ? `${grid.x}px ${grid.y}px` : '';
  }, [cam, size, background, strength, light]);

  return (
    <div ref={box} className="cv-still cv-scene">
      <div ref={lines} className="cv-bg" />
      <canvas ref={dots} className="cv-bg cv-dots" style={{ display: 'none' }} />
      {size.w > 0 && (
        <div className="cv-still-world" style={{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})` }}>
          {els.map((el) => (
            <ElementView key={el.id} el={el} zoomStep={cam.z} editing={false} cover={el.type === 'image' && el.w * cam.z < SMALL} lookup={(id) => byId.get(id)} />
          ))}
        </div>
      )}
    </div>
  );
}
