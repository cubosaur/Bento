// The clips that the films are made of (films.mjs): what is done in Bento, with its clock held, so that
// each has 25 pictures in a second. A clip is a folder with its pictures and with `meta.json`: which
// picture is when, where the pointer is, and whether it is down.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { SIZES, browser, wait } from '../browser.mjs';

const DT = 40;
const CLOCK = readFileSync(new URL('./clock.js', import.meta.url), 'utf8');
/** Windows with more pixels than the film: it comes close to them. */
const S = (w, scale) => ({ width: w, height: Math.round(w * 0.625), scale, round: 12 });
Object.assign(SIZES, { w960: S(960, 2.5), w1040: S(1040, 2.4), w1120: S(1120, 2.2), w1200: S(1200, 2), tall: { width: 375, height: 750, scale: 3, round: 28 } });

const item = (t) => `[...document.querySelectorAll('.item')].find((i) => i.textContent.includes('${t}'))`;
const blk = (t) => `[...document.querySelectorAll('.blk')].find((b) => b.textContent.includes('${t}'))`;
const card = (t) => `[...document.querySelectorAll('.kb-card')].find((c) => c.textContent.includes('${t}'))`;
const note = (t) => `[...document.querySelectorAll('.el')].find((e) => e.textContent.includes('${t}'))`;
const cs = (t) => `[...document.querySelectorAll('.cs-card')].find((c) => c.textContent.includes('${t}')).querySelector('.cs-tap')`;
/** Each clip: its window, what is done before it, and what is done in it. */
export const CLIPS = {
  notes: ['w1120', null, async (c) => {
    await c.stay(200);
    for (const t of ['Keyboard shortcuts', 'Light look', 'Pick up the parcel']) { await c.move(await c.p.at(`${item(t)}.querySelector('.tick')`), 320); await c.click(); await c.stay(t === 'Light look' ? 640 : 360); }
    await c.stay(500);
  }],
  calendar: ['w1120', (p) => p.go('Calendar'), async (c) => {
    const from = await c.p.at(blk('Walk around'), 0.55, 0.45);
    const [x] = await c.p.at(`document.querySelectorAll('.grid-col')[5]`);
    await c.stay(120); await c.move(from, 320); await c.drag([x, from[1] + 64], 900); await c.hidden(4); await c.stay(600);
  }],
  board: ['w1040', (p) => p.go('Board'), async (c) => {
    await c.stay(120); await c.move(await c.p.at(card('Try it on')), 320);
    await c.drag(await c.p.at(`document.querySelectorAll('.kb-col')[3]`, 0.5, 0.3), 900); await c.stay(900);
  }],
  consistency: ['w1120', (p) => p.go('Consistency'), async (c) => {
    await c.stay(120);
    for (const t of ['No phone in bed', 'Call family', 'Strength training']) { await c.move(await c.p.at(cs(t)), 320); await c.click(); await c.stay(440); }
    await c.box('day', `document.querySelector('.cs-day.today .cs-ring')`); await c.stay(700);
  }],
  canvas: ['w1120', async (p) => { await p.go('Canvas'); await p.click(`document.querySelector('.cv-card')`); await wait(1500); await p.click(`document.querySelector('[aria-label="Minimize the tray"]')`); await p.click(`document.querySelector('[aria-label^="Hand"]')`); await p.drag([[600, 420], [600, 345]], 300); await p.click(`document.querySelector('[aria-label^="Pen"]')`); await wait(300); await p.click(`document.querySelectorAll('.cv-opts .color-dot')[2]`); await wait(400); }, async (c) => {
    const [cx, cy] = await c.p.at(note('Demo for'));
    const [l] = await c.p.at(note('Ask nine')), [r] = await c.p.at(note('Thank-you'));
    const s = r - l;
    const ring = Array.from({ length: 34 }, (_, i) => [cx + Math.cos(i / 4.6 - 2) * s * 0.55 * (1 + i / 300), cy + Math.sin(i / 4.6 - 2) * s * 0.53]);
    await c.move(ring[0], 320); await c.drag(ring, 1000); await c.stay(700);
  }],
  fitness: ['w1120', (p) => p.go('Fitness')],
  health: ['w1120', (p) => p.go('Health')],
  journal: ['w1120', (p) => p.go('Journal')],
  achievements: ['w1120', (p) => p.go('Achievements')],
  meetings: ['w1120', (p) => p.go('Meeting notes')],
  tags: ['w1120', (p) => p.go('Tags')],
  'phone-calendar': ['tall', (p) => p.go('Calendar')],
  // (Longer ones, for the films of one part.)
  'long-tasks': ['w1120', null, async (c) => {
    await c.stay(80);
    await c.to(`[...document.querySelectorAll('.drow.today .add-box')].at(-1)`, 0.25, 0.5, 400); await c.click(); await c.stay(120);
    for (const text of ['Plan the weekend', 'Book the train', 'Find the tent']) { await c.type(text); await c.stay(120); await c.key('Enter'); await c.stay(160); }
    await c.key('Escape'); await c.stay(240);
    for (const text of ['Book the train', 'Find the tent']) { await c.to(`${item(text)}.querySelector('.item-text')`, 0.5, 0.5, 280); await c.click(); await c.stay(80); await c.key('Tab'); await c.stay(160); await c.key('Escape'); await c.stay(200); }
    await c.stay(160);
    for (const text of ['Book the train', 'Find the tent']) { await c.to(`${item(text)}.querySelector('.tick')`, 0.5, 0.5, 320); await c.click(); await c.stay(480); }
    await c.box('top', `${item('Plan the weekend')}.querySelector('.tick')`);
    await c.stay(700);
  }],
  'long-calendar': ['w1120', (p) => p.go('Calendar'), async (c) => {
    const [x] = await c.p.at(`document.querySelectorAll('.grid-col')[3]`), [, y] = await c.p.at(blk('Budget'), 0.5, 1), [, to] = await c.p.at(blk('Beacon sync'), 0.5, 0);
    await c.stay(80); await c.move([x - 20, y + (to - y) * 0.42], 420); await c.drag([x - 16, y + (to - y) * 0.8], 560); await c.stay(420);
    await c.type('Coffee with Mika'); await c.stay(240);
    await c.to(`document.querySelector('.cal-side .tag-drop')`, 0.5, 0.5, 360); await c.click(); await c.stay(360);
    await c.to(`[...document.querySelectorAll('.tag-menu .tagchip, .tag-menu button')].find((b) => /Friends/.test(b.textContent))`, 0.5, 0.5, 320); await c.click(); await c.stay(360);
    await c.to(`[...document.querySelectorAll('.cal-side .btn.primary')].find((b) => /Create/.test(b.textContent))`, 0.5, 0.5, 360); await c.click(); await c.stay(560);
    const from = await c.p.at(blk('Coffee'), 0.5, 0.45), [saturday] = await c.p.at(`document.querySelectorAll('.grid-col')[5]`);
    await c.move(from, 420); await c.drag([saturday, from[1] + 24], 760); await c.hidden(4); await c.box('end', blk('Coffee')); await c.away(); await c.stay(700);
  }],
  'long-week': ['w1120', null, async (c) => {
    await c.stay(80); await c.to(`document.querySelector('.wn-new')`, 0.5, 0.5, 400); await c.click(); await c.stay(320);
    await c.type('Offsite'); await c.key('Enter'); await c.stay(120);
    const lines = ['- Train at 08:12', 'Rooms for nine', 'Ask Kim about dinner'];
    for (const text of lines) { await c.type(text); await c.stay(120); if (text !== lines.at(-1)) await c.key('Enter'); }
    await c.stay(200); await c.key('Escape'); await c.stay(200);
    await c.to(`document.querySelector('.wn-card .grip')`, 0.5, 0.5, 420);
    await c.drag(await c.p.at(`document.querySelectorAll('.wn-card')[2]`, 0.03, 0.9), 900); await c.stay(900);
  }],
  'long-board': ['w1040', (p) => p.go('Board'), async (c) => {
    const column = (n, fy) => c.p.at(`document.querySelectorAll('.kb-col')[${n}]`, 0.5, fy);
    await c.stay(80); await c.to(`document.querySelector('.kb-add')`, 0.3, 0.5, 400); await c.click(); await c.stay(160);
    await c.type('Book the hall'); await c.stay(120); await c.key('Enter'); await c.key('Escape'); await c.stay(320);
    await c.to(card('Try it on'), 0.5, 0.5, 400); await c.drag(await column(3, 0.3), 760); await c.stay(420);
    await c.to(card('Book the hall'), 0.5, 0.5, 440); await c.drag(await column(1, 0.2), 760); await c.stay(420);
    await c.to(card('Finish the prototype'), 0.5, 0.3, 320); await c.click(); await c.stay(640);
    for (const text of ['Light look', 'Small window']) { await c.to(`[...document.querySelectorAll('.kb-step')].find((s) => s.textContent.includes('${text}') || s.querySelector('input, textarea')?.value === '${text}').querySelector('.tick')`, 0.5, 0.5, 340); await c.click(); await c.stay(400); }
    await c.stay(260); await c.key('Escape'); await c.stay(1000);
  }],
  'long-canvas': ['w1120', async (p) => { await p.go('Canvas'); await p.click(`document.querySelector('.cv-card')`); await wait(1500); await p.click(`document.querySelector('[aria-label="Minimize the tray"]')`); await p.click(`document.querySelector('[aria-label^="Hand"]')`); await p.drag([[600, 420], [600, 345]], 300); await p.click(`document.querySelector('[aria-label^="Select"]')`); await wait(500); }, async (c) => {
    const tool = (name) => `document.querySelector('[aria-label^="${name}"]')`;
    const [left] = await c.p.at(note('Ask nine')), [right, top] = await c.p.at(note('Thank-you')), [, under] = await c.p.at(note('What went well'), 0.5, 1), step = right - left;
    await c.stay(80); await c.to(note('old laptop'), 0.5, 0.75, 400); await c.drag([left + step / 2, under + step * 0.62], 900); await c.stay(360);
    await c.to(tool('Pen'), 0.5, 0.5, 400); await c.click(); await c.stay(240);
    await c.to(`document.querySelectorAll('.cv-opts .color-dot')[2]`, 0.5, 0.5, 280); await c.click(); await c.stay(120);
    const [cx, cy] = await c.p.at(note('Demo for'));
    const ring = Array.from({ length: 34 }, (_, i) => [cx + Math.cos(i / 4.6 - 2) * step * 0.55 * (1 + i / 300), cy + Math.sin(i / 4.6 - 2) * step * 0.53]);
    c.mark('ring', [cx - step * 0.57, cy - step * 0.55, step * 1.14, step * 1.1]); await c.move(ring[0], 400); await c.drag(ring, 900); await c.stay(280); await c.key('Escape'); await c.stay(120);
    await c.to(tool('Text'), 0.5, 0.5, 400); await c.click(); await c.stay(160);
    await c.move([left - step * 0.35, top - step * 0.95], 440); await c.click(); await c.stay(160);
    await c.type('And cake for all'); await c.stay(200); await c.key('Escape'); await c.stay(120); await c.key('Escape');
    await c.move([right - step * 2.6, top - step * 1.1], 360); await c.click(); await c.stay(700);
  }],
  'long-fitness': ['w1120', (p) => p.go('Fitness'), async (c) => {
    const go = (name) => `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '${name}')`;
    await c.stay(80); await c.to(go('Week'), 0.5, 0.5, 440); await c.click(); await c.stay(1300);
    await c.to(go('Trends'), 0.5, 0.5, 320); await c.click(); await c.stay(1500);
  }],
  'long-parts': ['w960', async (p) => {
    await p.click(`document.querySelector('[aria-label="Menu"]')`); await wait(400); await p.click(`document.querySelector('.pin-btn')`); await wait(400);
    await p.click(`[...document.querySelectorAll('.sidebar button')].find((b) => b.textContent.trim() === 'Settings')`); await wait(800);
    await p.click(`[...document.querySelectorAll('.set-nav button')].find((b) => /^Plugins/.test(b.textContent))`); await wait(600);
    await p.ev(`document.querySelector('[data-plugin="tags"]').scrollIntoView({ block: 'start' })`); await wait(400);
  }, async (c) => {
    await c.stay(80);
    for (const name of ['Health', 'Fitness', 'Journal', 'Journal']) { await c.to(`[...document.querySelectorAll('[data-plugin]')].find((x) => x.querySelector('.pl-text')?.textContent.startsWith('${name}')).querySelector('.switch')`, 0.5, 0.5, 340); await c.click(); await c.stay(560); }
    await c.stay(700);
  }],
  'long-pages': ['w1200', async (p) => {
    await p.go('Settings'); await p.click(`[...document.querySelectorAll('.set-nav button')].find((b) => /^Appearance/.test(b.textContent))`); await wait(500);
    await p.click(`[...document.querySelectorAll('[aria-label="New tab"] button')].find((b) => /Pages/.test(b.textContent))`); await wait(400);
    await p.click(`[...document.querySelectorAll('.setv button')].find((b) => /3.3/.test(b.textContent))`); await wait(400);
    await p.go('Notes');
  }, async (c) => {
    await c.stay(80);
    for (const name of ['Fitness', 'Calendar']) { await c.to(`document.querySelector('.tab-plus')`, 0.5, 0.5, 440); await c.click(); await wait(400); await c.stay(1500); await c.to(`document.querySelector('.newtab-go[aria-label="${name}"]')`, 0.5, 0.4, 440); await c.click(); await wait(300); await c.stay(1100); }
  }],
  'long-agents': ['w960', async (p) => {
    await p.go('Settings'); await p.click(`[...document.querySelectorAll('.set-nav button')].find((b) => /^Agents/.test(b.textContent))`); await wait(1200);
  }, async (c) => {
    const pick = (name, what) => `(() => { const b = [...document.querySelectorAll('.setv button')].filter((b) => b.textContent.trim() === '${what}'); return b.find((b) => { let e = b; for (let i = 0; i < 4 && e; i++) { e = e.parentElement; if (e && e.textContent.trim().startsWith('${name}') && e.textContent.trim().length < 40) return true; } }); })()`;
    await c.stay(80); await c.scroll(560, 420, 330, 700); await c.stay(200);
    for (const [name, what] of [['Calendar', 'Read'], ['Achievements', 'Read'], ['Consistency', 'Nothing']]) { await c.to(pick(name, what), 0.5, 0.5, 400); await c.click(); await c.stay(460); }
    await c.stay(700);
  }],
  'long-phone': ['tall', null, async (c) => {
    await c.stay(80);
    for (const name of ['Calendar', 'Consistency', 'Notes']) { await c.to(`document.querySelector('[aria-label="Menu"]')`, 0.5, 0.5, 280); await c.click(); await c.stay(520); await c.to(`[...document.querySelectorAll('.sidebar button')].find((b) => b.textContent.trim() === '${name}')`, 0.4, 0.5, 280); await c.click(); await wait(200); await c.stay(900); }
  }],
  'phone-canvas': ['tall', (p) => p.go('Canvas')],
};

export async function clip(name, look, dir) {
  const [size, open, act] = CLIPS[name];
  const p = await browser(size, look, true, CLOCK);
  const to = `${dir}/${name}-${look}`;
  try {
    await p.start({ calm: false });
    await open?.(p);
    await p.ev(`document.activeElement?.blur?.()`);
    await p.away(); await wait(400);
    rmSync(to, { recursive: true, force: true }); mkdirSync(to, { recursive: true });
    const { width: w, height: h, scale } = SIZES[size];
    const frames = [], files = [], boxes = {};
    let at = [w * 0.55, h * 0.8], down = 0, hide = 0;
    const shot = async () => Buffer.from((await p.send('Page.captureScreenshot', { format: 'jpeg', quality: 95 })).data, 'base64');
    const snap = async () => {
      const b = await shot();
      if (!files.length || !b.equals(files.at(-1))) { writeFileSync(`${to}/${String(files.length).padStart(3, '0')}.jpg`, b); files.push(b); }
      frames.push([files.length - 1, Math.round(at[0] * 10) / 10, Math.round(at[1] * 10) / 10, down, hide]);
    };
    const mouse = (type) => p.send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: type === 'mouseMoved' && !down ? 'none' : 'left', buttons: down ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
    const tick = async () => { await p.ev(`__tick(${DT})`); await snap(); };
    const c = {
      p,
      to: async (what, fx, fy, ms) => c.move(await p.at(what, fx, fy), ms),
      type: async (text, step = 1) => { hide = 1; for (let i = 0; i < text.length; i += step) { await p.send('Input.insertText', { text: text.slice(i, i + step) }); await tick(); } },
      key: async (key) => { const code = { Enter: 13, Escape: 27, Tab: 9 }[key]; for (const type of ['keyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code, ...(key === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) }); await tick(); },
      hidden: async (n) => { for (let i = 0; i < n; i++) await p.ev(`__tick(${DT})`); },
      away: async () => { hide = 1; await p.away(); },
      scroll: async (x, y, by, ms) => { await c.move([x, y], 360); const n = Math.round(ms / DT); let was = 0; for (let i = 1; i <= n; i++) { const e = (1 - Math.cos((Math.PI * i) / n)) / 2 * by; await p.ev(`(() => { let e = document.elementFromPoint(${x}, ${y}); while (e && e.scrollHeight <= e.clientHeight + 2) e = e.parentElement; e?.scrollBy({ top: ${e - was}, behavior: 'instant' }); })()`); was = e; await tick(); } },
      box: async (n, what) => { boxes[n] = await p.ev(`(() => { const r = ${what}.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()`); },
      mark: (n, box) => { boxes[n] = box; },
      stay: async (ms) => { for (let i = 0; i < ms / DT; i++) await tick(); },
      move: async (goal, ms) => { hide = 0; const a = at, n = Math.round(ms / DT); for (let i = 1; i <= n; i++) { const t = 1 - (1 - i / n) ** 3; at = [a[0] + (goal[0] - a[0]) * t, a[1] + (goal[1] - a[1]) * t]; await mouse('mouseMoved'); await tick(); } },
      click: async () => { down = 1; await mouse('mousePressed'); await tick(); down = 0; await mouse('mouseReleased'); await tick(); },
      drag: async (goal, ms) => {
        const path = Array.isArray(goal[0]) ? goal : [at, goal];
        down = 1; await mouse('mousePressed'); await tick();
        const n = Math.round(ms / DT);
        for (let i = 1; i <= n; i++) {
          const t = (1 - Math.cos((Math.PI * i) / n)) / 2, k = Math.min(path.length - 2, Math.floor(t * (path.length - 1))), f = t * (path.length - 1) - k;
          at = [0, 1].map((a) => path[k][a] + (path[k + 1][a] - path[k][a]) * f);
          await mouse('mouseMoved'); await tick();
        }
        await tick(); down = 0; await mouse('mouseReleased');
      },
    };
    await p.ev('__hold()');
    await tick();
    await act?.(c);
    writeFileSync(`${to}/meta.json`, JSON.stringify({ w, h, scale, touch: size === 'tall', frames: act ? frames : [frames[0]], boxes }));
  } catch (e) {
    throw new Error(`clip ${name} ${look}: ${e.message}`);
  } finally {
    await p.close();
  }
}
