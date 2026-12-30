// Takes the pictures of the documentation (docs/pictures): Bento with the made-up person of
// scripts/demo-data.mjs, on the PC and on a phone, in the dark and in the light look.
//
//   npm run pictures                 all of them
//   npm run pictures -- calendar     only those with this in their name
//
// It is always the same Wednesday there, so a picture changes only when Bento does, and only what
// changed is written. .github/workflows/pictures.yml runs it every week. It needs Edge or Chrome
// (BROWSER=<path> for another place).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { FINGER, POINTER, SIZES, browser, demo, wait } from './browser.mjs';

const OUT = 'docs/pictures';
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const wanted = (name) => !only.length || only.some((o) => name.includes(o));

// ---------- what is taken ----------

/** The tabs of the sidebar, each with what is done on its page before the picture, and at which sizes
 *  (all, unless it says). */
const PAGES = [
  ['notes', 'Notes'],
  ['calendar', 'Calendar'],
  ['meetings', 'Meeting notes'],
  ['achievements', 'Achievements'],
  ['tags', 'Tags'],
  ['journal', 'Journal'],
  ['health', 'Health'],
  ['consistency', 'Consistency'],
  ['fitness', 'Fitness'],
  ['canvases', 'Canvas'],
  ['canvas', 'Canvas', async (p) => (await p.click(`document.querySelector('.cv-card')`), await wait(1500))],
  ['board', 'Board'],
  ['hosting', 'Settings', async (p) => (await p.click(`[...document.querySelectorAll('.set-nav button')].find((b) => /^Hosting/.test(b.textContent))`), await wait(600)), ['pc']],
  ['agents', 'Settings', async (p) => (await p.click(`[...document.querySelectorAll('.set-nav button')].find((b) => /^Agents/.test(b.textContent))`), await wait(1200)), ['pc']],
  ['plugins', 'Settings', async (p) => (await p.click(`[...document.querySelectorAll('.setv button')].find((b) => /^Plugins/.test(b.textContent) || b.getAttribute('aria-label') === 'Plugins')`), await wait(600))],
];

/** The moving ones: what happens in them. */
const FILMS = [
  [
    'tabs',
    'pc',
    async (p) => {
      const open = async (name) => {
        await p.click(`document.querySelector('.tab-plus')`);
        await wait(1100);
        await p.click(`document.querySelector('.newtab-tile[aria-label="${name}"]')`);
        await wait(1100);
      };
      await open('Calendar');
      await open('Consistency');
      await p.click(`document.querySelectorAll('.tab')[0]`);
      await wait(900);
      await p.click(`document.querySelectorAll('.tab')[1]`);
      await wait(1200);
    },
  ],
  [
    'phone',
    'phone',
    async (p) => {
      for (const name of ['Calendar', 'Consistency', 'Notes']) {
        await p.click(`document.querySelector('[aria-label="Menu"]')`);
        await wait(700);
        await p.click(`[...document.querySelectorAll('.sidebar button')].find((b) => b.textContent.trim() === ${JSON.stringify(name)})`);
        await wait(1100);
      }
    },
  ],
];

// ---------- the files ----------

/** The corners of the window, and a thin line around it (it has to stand on a white and on a dark page). */
function framed(size, width) {
  const s = SIZES[size];
  const [w, h] = [width, Math.round((width * s.height) / s.width)];
  const r = (s.round * width) / s.width;
  const svg = (inside) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${inside}</svg>`);
  return { w, h, mask: svg(`<rect width="${w}" height="${h}" rx="${r}"/>`), line: svg(`<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="${r - 1}" fill="none" stroke="#808080" stroke-opacity=".45" stroke-width="2"/>`) };
}
const frame = (png, f) => sharp(png).resize(f.w, f.h).composite([{ input: f.line }, { input: f.mask, blend: 'dest-in' }]).png().toBuffer();

const changed = [];
/** Only when it does not look as the one that is there (a soft edge may differ by a hair). */
async function keep(file, webp) {
  if (existsSync(file)) {
    const [a, b] = await Promise.all([readFileSync(file), webp].map((x) => sharp(x, { animated: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true })));
    if (a.info.width === b.info.width && a.info.height === b.info.height) {
      let far = 0;
      for (let i = 0; i < a.data.length; i++) if (Math.abs(a.data[i] - b.data[i]) > 40) far++;
      if (far < a.data.length / 20000) return;
    }
  }
  writeFileSync(file, webp);
  changed.push(path.basename(file));
}

async function still(p, name) {
  await p.away();
  await wait(250);
  const f = framed(p.size, p.size === 'pc' ? 1600 : 640);
  await keep(`${OUT}/${name}-${p.size}-${p.look}.webp`, await sharp(await frame(await p.shot(), f)).webp({ quality: 88, effort: 5 }).toBuffer());
}

async function film(p, name, act, open) {
  await p.start({ calm: false });
  await open?.(p);
  await p.ev(p.size === 'phone' ? FINGER : POINTER);
  const film = await p.record();
  let frames;
  try {
    await wait(500);
    await act(p);
  } finally {
    frames = await film();
  }
  const f = framed(p.size, p.size === 'phone' ? 420 : 1000);
  // (What did not move stays one picture, that stands longer.)
  const parts = [];
  for (let i = 0; i < frames.length; i++) {
    const ms = Math.round((frames[i + 1]?.[0] ?? frames[i][0] + 1200) - frames[i][0]);
    const last = parts.at(-1);
    if (last && last.raw.equals(frames[i][1])) last.ms += ms;
    else parts.push({ raw: frames[i][1], ms });
  }
  const pictures = await Promise.all(parts.map((x) => frame(x.raw, f)));
  // (A film is never the same twice: it is made anew only when it is not there, or was asked for.)
  const file = `${OUT}/${name}-${p.look}.webp`;
  writeFileSync(file, await sharp(pictures, { join: { animated: true } }).webp({ quality: 74, effort: 4, loop: 0, delay: parts.map((x) => Math.max(20, x.ms)) }).toBuffer());
  changed.push(path.basename(file));
}

// ---------- all of it ----------

mkdirSync(OUT, { recursive: true });
const stop = await demo();
let failed = 0;
try {
  const looks = ['dark', 'light'];
  const run = async (size, look) => {
    const p = await browser(size, look);
    try {
      const pages = PAGES.filter(([name]) => wanted(name));
      for (const [name, tab, then, sizes] of pages) {
        if (sizes && !sizes.includes(size)) continue;
        await p.start();
        if (tab !== 'Notes') await p.go(tab);
        await then?.(p);
        await still(p, name);
      }
    } catch (e) {
      failed++;
      console.error(e.message);
    } finally {
      await p.close();
    }
  };
  await Promise.all(['pc', 'phone'].flatMap((size) => looks.map((look) => run(size, look))));
  // The films one after the other: they want a calm computer.
  for (const [name, size, act, open] of FILMS) {
    for (const look of looks) {
      if (only.length ? !wanted(name) : existsSync(`${OUT}/${name}-${look}.webp`)) continue;
      const p = await browser(size, look, true);
      try {
        await film(p, name, act, open);
      } catch (e) {
        failed++;
        console.error(e.message);
      } finally {
        await p.close();
      }
    }
  }
} finally {
  stop();
}
console.log(changed.length ? `New or changed: ${changed.join(', ')}` : 'Every picture is as it was.');
process.exit(failed ? 1 : 0);
