/* A canvas as a picture, for an agent: sketches, colours and what stands where are not in an outline.
 *
 * The page that draws it is the drawing of Bento itself (src/plugins/canvas/draw.tsx, dist/draw/), so
 * it looks as the person sees it. Everything is in that one page: the things, the pictures, the
 * fonts. It asks for nothing and may ask for nothing, and a browser at Cloudflare (Browser Run) takes
 * the picture of it. A server without such a browser has no such tool. */

import { backToFront, bounds, intersects, union, type Rect } from '../shared/canvas/geometry';
import type { CanvasElement } from '../shared/canvas/model';
import { ToolError } from './mcp';

/** What a server has to take a picture with. */
export interface Camera {
  /** A file of Bento itself. */
  file(path: string): Promise<string>;
  /** Null: too many pictures just now. */
  shoot(html: string, width: number, height: number): Promise<{ bytes: Uint8Array; type: string } | null>;
}

/** The longest side of the picture, and the most pixels of it: more is made smaller for the agent. */
const SIDE = 1568;
const PIXELS = 1_600_000;
/** Pictures on a canvas in one view, and their bytes together. */
const MOST = 250;
const BYTES = 12_000_000;
/** Room around what is seen, in px of the picture; over it the name of a frame. */
const EDGE = 30;
/** About how wide a letter of the name of a frame is, in px of the picture (draw.tsx). */
const LETTER = 9.5;

const FONTS: Record<string, string> = { bricolage: 'Bricolage', shantell: 'Shantell', literata: 'Literata', sofia: 'Sofia' };

export interface View {
  bytes: Uint8Array;
  type: string;
  width: number;
  height: number;
  /** One px of the picture is so many of the canvas. */
  per: number;
  /** Pictures that could not be shown. */
  missing: number;
}

export async function viewOf(
  camera: Camera,
  all: CanvasElement[],
  what: Rect | null,
  numbers: Record<string, number>,
  /** A thing with a line around it: the one that was asked for. */
  mark: string | undefined,
  light: boolean,
  picture: (asset: string, small: boolean) => Promise<string | null>,
): Promise<View> {
  let box = what ?? union(all.map(bounds))!;
  const fitOf = (b: Rect) => Math.min(2, (SIDE - 2 * EDGE) / Math.max(b.w, b.h, 1), Math.sqrt(PIXELS / Math.max(1, b.w * b.h)));
  let fit = fitOf(box);
  if (!what) {
    // (The name of a frame at the right can reach further than the frame.)
    const right = Math.max(box.x + box.w, ...all.flatMap((el) => (el.type === 'frame' ? [el.x + (el.name.length * LETTER) / fit] : [])));
    box = { ...box, w: right - box.x };
    fit = fitOf(box);
  }
  const area = { x: box.x - EDGE / fit, y: box.y - EDGE / fit, w: box.w + (2 * EDGE) / fit, h: box.h + (2 * EDGE) / fit };
  const [width, height] = [Math.max(80, Math.round(area.w * fit)), Math.max(80, Math.round(area.h * fit))];
  const els = all.filter((el) => el.type === 'arrow' || intersects(bounds(el), area)).sort(backToFront);

  // The largest first: they get the better copy while there is room.
  const shown = els.flatMap((el) => (el.type === 'image' ? [{ asset: el.asset, px: (Math.max(el.w, el.h) * fit * el.nw) / (el.crop?.w ?? el.nw) }] : [])).sort((a, b) => b.px - a.px);
  const pictures: Record<string, string> = {};
  let bytes = 0;
  let missing = 0;
  const assets = [...new Map(shown.map((s) => [s.asset, s])).values()];
  for (let i = 0; i < Math.min(assets.length, MOST); i += 6) {
    const got = await Promise.all(assets.slice(i, i + 6).map(async (s) => [s.asset, await picture(s.asset, s.px <= 300 || bytes > BYTES / 2)] as const));
    for (const [asset, url] of got) {
      if (!url || (bytes += url.length) > BYTES) missing++;
      else pictures[asset] = url;
    }
  }
  missing += Math.max(0, assets.length - MOST);

  const [script, style] = await Promise.all([camera.file('/draw/draw.js'), camera.file('/draw/draw.css')]);
  // Only the fonts that are used: they are most of the page.
  const used = new Set(els.flatMap((el) => ('font' in el && el.font && FONTS[el.font] ? [FONTS[el.font]] : [])));
  const css = style.replace(/@font-face\s*\{[^}]*\}/g, (face) => (Object.values(FONTS).some((f) => face.includes(`font-family:${f}`) && !used.has(f)) ? '' : face));
  const data = JSON.stringify({ els, area, scale: fit, pictures, numbers, mark }).replace(/</g, '\\u003c');
  const html = `<!doctype html><html lang="en" data-theme="${light ? 'light' : 'dark'}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:"><style>${css}</style></head><body><div id="root"></div><script>window.CANVAS=${data}</script><script>${script.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
  const shot = await camera.shoot(html, width, height);
  if (!shot) throw new ToolError('Too many pictures were taken just now: ask again in half a minute. (Without it: read_canvas and read_pictures.)');
  return { ...shot, width, height, per: 1 / fit, missing };
}
