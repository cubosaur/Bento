// Makes the films of the README (docs/pictures): the overview, and one for each part. They show Bento
// with the made-up person of scripts/demo-data.mjs, in the dark and in the light look.
//
//   npm run films                            all of them
//   npm run films -- board tasks             only these
//   npm run films -- board --look=dark       only in one look
//   npm run films -- board --at=0,1.5,2      moments of it on one sheet, in .wrangler/films
//   npm run films -- board --keep            with the clips of the last time
//
// First the clips: Bento, while something is done in it (films/clips.mjs). Then the films: the clips on
// a stage, with words, cuts and a camera (films/scenes.js). To be made on Windows: Bento has its font.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { demo } from './browser.mjs';
import { clip } from './films/clips.mjs';
import { piece, sheet, stage } from './films/render.mjs';
import { webp } from './films/webp.mjs';

const OUT = 'docs/pictures', CLIPS = '.wrangler/films', PARTS = 4;
const names = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const opt = Object.fromEntries(process.argv.filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
const looks = opt.look ? [opt.look] : ['dark', 'light'];

/** Some jobs side by side. When one fails, the others still end. */
async function side(n, jobs) {
  let failed = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (jobs.length) await jobs.shift()().catch((e) => { failed++; console.error(e.message); }); }));
  if (failed) process.exitCode = 1;
  return !failed;
}

mkdirSync(CLIPS, { recursive: true });
const empty = await stage('', 'dark', CLIPS);
const need = await empty.need();
await empty.close();
const films = names.length ? names : Object.keys(need);
for (const f of films) if (!need[f]) throw new Error(`no film ${f}: there are ${Object.keys(need).join(', ')}`);

const wanted = new Set(films.flatMap((f) => (f === 'overview' ? ['dark', 'light'] : looks).flatMap((look) => need[f].map((c) => `${c} ${look}`))));
const missing = [...wanted].map((c) => c.split(' ')).filter(([c, look]) => !('keep' in opt) || !existsSync(`${CLIPS}/${c}-${look}/meta.json`));
let ready = true;
if (missing.length) {
  const stop = await demo();
  try {
    ready = await side(4, missing.map(([c, look]) => async () => { await clip(c, look, CLIPS); console.log(`clip ${c} ${look}`); }));
  } finally {
    stop();
  }
}

if (!ready) {
  console.error('Some clips are missing: no film is made.');
} else if (opt.at) {
  await side(3, films.flatMap((f) => looks.map((look) => () => sheet(f, look, CLIPS, opt.at.split(',').map(Number), `${CLIPS}/${f}-${look}.png`))));
} else {
  const pieces = {};
  await side(PARTS, films.flatMap((f) => looks.flatMap((look) => Array.from({ length: PARTS }, (_, i) => async () => {
    const all = (pieces[`${f}-${look}`] ??= []);
    all[i] = await piece(f, look, CLIPS, i, PARTS);
    if (all.filter(Boolean).length < PARTS) return;
    const pictures = all.flat(), film = webp(pictures, 1200, 750);
    writeFileSync(`${OUT}/${f}-${look}.webp`, film);
    delete pieces[`${f}-${look}`];
    console.log(`${f}-${look}.webp ${(film.length / 1048576).toFixed(2)} MB, ${(pictures.reduce((s, p) => s + p.ms, 0) / 1000).toFixed(2)} s`);
  }))));
}
process.exit();
