/* A page that draws a canvas, or a part of it, and nothing else: an agent sees it as the person does
 * (worker/canvasView.ts puts it together, a browser of Cloudflare opens it and takes the picture). It
 * is built on its own (vite.draw.config.ts), with the fonts in it, asks for nothing, and gets what it
 * draws in `CANVAS`. */

import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { bounds, type Rect } from '../../../shared/canvas/geometry';
import type { CanvasElement } from '../../../shared/canvas/model';
import '../../styles/app.css';
import './canvas.css';
import { ElementView } from './elements';
import { localPreviews } from './media';

export interface Drawing {
  /** From the back to the front. */
  els: CanvasElement[];
  /** What of the canvas is seen, and how large. */
  area: Rect;
  scale: number;
  /** The pictures, as data: addresses. */
  pictures: Record<string, string>;
  /** A number on each of these things. */
  numbers: Record<string, number>;
  /** A line around this thing. */
  mark?: string;
}

declare global {
  interface Window {
    CANVAS: Drawing;
  }
}

const { els, area, scale, pictures, numbers, mark } = window.CANVAS;
for (const [asset, url] of Object.entries(pictures)) localPreviews.set(asset, url);
const byId = new Map(els.map((el) => [el.id, el]));
const marked = mark ? byId.get(mark) : undefined;
const ring = marked && bounds(marked);

function Page() {
  return (
    <div className="cv-scene" style={{ position: 'fixed', inset: 0, overflow: 'hidden', background: 'var(--canvas)' }}>
      <div style={{ position: 'absolute', transformOrigin: '0 0', transform: `scale(${scale}) translate(${-area.x}px, ${-area.y}px)` }}>
        {els.map((el) => (
          <ElementView key={el.id} el={el} zoomStep={scale * 0.72} editing={false} lookup={(id) => byId.get(id)} />
        ))}
      </div>
      {ring && <div style={{ position: 'absolute', left: (ring.x - area.x) * scale - 6, top: (ring.y - area.y) * scale - 6, width: ring.w * scale + 12, height: ring.h * scale + 12, border: '3px dashed var(--accent)', borderRadius: 8, boxSizing: 'border-box' }} />}
      {els.map((el) =>
        numbers[el.id] ? (
          <b key={el.id} style={{ position: 'absolute', left: Math.max(2, (el.x - area.x) * scale + 4), top: Math.max(2, (el.y - area.y) * scale + 4), minWidth: 22, padding: '2px 5px', borderRadius: 11, font: '700 14px/18px Geist Variable, sans-serif', textAlign: 'center', background: '#111', color: '#fff', boxShadow: '0 0 0 2px #fff' }}>
            {numbers[el.id]}
          </b>
        ) : null,
      )}
    </div>
  );
}

const root = document.getElementById('root')!;
flushSync(() => createRoot(root).render(<Page />));

// Ready once the fonts and the pictures are there, and the notes have the size of their text (it is
// measured again when a font comes).
// (A window that nobody sees may draw no frames: then after a moment.)
const settled = () => new Promise<void>((done) => {
  const go = () => setTimeout(done, 60);
  requestAnimationFrame(go);
  setTimeout(go, 250);
});
void (async () => {
  await settled();
  await document.fonts.ready;
  await Promise.all([...document.images].filter((i) => i.src.startsWith('data:')).map((i) => i.decode().catch(() => undefined)));
  await settled();
  await document.fonts.ready;
  document.body.dataset.ready = 'yes';
})();
