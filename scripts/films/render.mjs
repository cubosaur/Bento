// Draws a film (scenes.js) picture by picture in a browser, and packs it. What moves is packed smaller
// than what stands still: nobody sees the difference, and it is most of the bytes.
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { cpus } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { launch, wait } from '../browser.mjs';

const W = 1200, H = 750, FPS = 25, ROUND = 14;
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
const FONT = 'node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2';
const MASK = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" rx="${ROUND}"/></svg>`)).ensureAlpha().raw().toBuffer();

/** The stage of a film: `at(t)` gives the pixels of a moment, or null when nothing changed since the last one. */
export async function stage(film, look, clips) {
  const web = createServer((q, r) => {
    const f = q.url.split('?')[0];
    const file = f === '/' ? path.join(HERE, 'stage.html') : f === '/font.woff2' ? FONT : f.startsWith('/a/') ? path.join(clips, f.slice(3)) : path.join(HERE, path.basename(f));
    if (!existsSync(file)) return r.writeHead(404).end();
    r.writeHead(200, { 'content-type': { '.html': 'text/html', '.js': 'text/javascript' }[path.extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
  });
  await new Promise((r) => web.listen(0, '127.0.0.1', r));
  // (Without a graphics card, as in a container, the processor draws.)
  const { send, ev, close } = await launch(process.platform === 'linux' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] : ['--ignore-gpu-blocklist'], (d) => d.method === 'Runtime.exceptionThrown' && console.error(`${film} ${look}: ${d.params.exceptionDetails.exception?.description}`));
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: `http://127.0.0.1:${web.address().port}/?film=${film}&look=${look}` });
  for (let i = 0; i < 200 && (await ev('typeof ready').catch(() => '')) !== 'object'; i++) await wait(50);
  const length = await ev('ready');
  return {
    length,
    need: () => ev('NEED'),
    async at(t, anyway = false) {
      const s = await ev(`${anyway ? "last = '', " : ''}film(${t})`);
      if (!s) return null;
      // (The rows of WebGL begin at the bottom.)
      const b = Buffer.from(s.slice(1), 'base64'), px = Buffer.alloc(b.length);
      for (let y = 0; y < H; y++) b.copy(px, y * W * 4, (H - 1 - y) * W * 4, (H - y) * W * 4);
      return { px, moving: s[0] === 'm' };
    },
    async close() { web.close(); await close(); },
  };
}

/** One of `parts` pieces of a film, as pictures for `webp`: each only as large as what changed. */
export async function piece(film, look, clips, part, parts) {
  const s = await stage(film, look, clips);
  try {
    const all = Math.round(s.length * FPS), from = Math.round((all * part) / parts), to = Math.round((all * (part + 1)) / parts);
    const frames = [], jobs = [];
    let was = null;
    for (let i = from; i < to; i++) {
      const now = await s.at(i / FPS);
      let box = null;
      if (now) {
        for (let k = 3; k < now.px.length; k += 4) now.px[k] = MASK[k];
        box = was ? changed(was, now.px) : [0, 0, W - 1, H - 1];
      }
      if (!box) { frames.at(-1).ms += 1000 / FPS; continue; }
      const x = box[0] & ~1, y = box[1] & ~1, w = box[2] - x + 1, h = box[3] - y + 1;
      const f = { x, y, w, h, ms: 1000 / FPS, data: null };
      frames.push(f);
      jobs.push(sharp(now.px, { raw: { width: W, height: H, channels: 4 } }).extract({ left: x, top: y, width: w, height: h }).webp({ quality: now.moving ? 50 : 80, alphaQuality: 80, effort: now.moving ? 5 : 6, smartSubsample: !now.moving }).toBuffer().then((b) => { f.data = b; }));
      if (jobs.length > cpus().length) await jobs.shift();
      was = now.px;
    }
    await Promise.all(jobs);
    return frames;
  } finally {
    await s.close();
  }
}

/** The box around what is not the same in two pictures. */
function changed(a, b) {
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0, k = 0; y < H; y++)
    for (let x = 0; x < W; x++, k += 4)
      if (Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]) > 3) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
  return x1 < 0 ? null : [x0, y0, x1, y1];
}

/** Some moments of a film on one sheet, to look at. */
export async function sheet(film, look, clips, times, file) {
  const s = await stage(film, look, clips);
  try {
    const w = 440, h = 275, cols = 4, pics = [];
    for (const t of times) {
      pics.push(await sharp((await s.at(t, true)).px, { raw: { width: W, height: H, channels: 4 } }).resize(w).png().toBuffer());
    }
    await sharp({ create: { width: cols * (w + 4), height: Math.ceil(pics.length / cols) * (h + 4), channels: 3, background: '#808080' } })
      .composite(pics.map((input, i) => ({ input, left: (i % cols) * (w + 4), top: Math.floor(i / cols) * (h + 4) })))
      .png()
      .toFile(file);
  } finally {
    await s.close();
  }
}
