// A browser without a window that shows the demo of Bento (scripts/demo.mjs) and does in it what a
// person does. For the pictures (pictures.mjs) and the films (films.mjs) of the documentation.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const DAY = '2026-10-14';
const PORT = 8794;
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const BROWSER = [process.env.BROWSER, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/microsoft-edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((f) => f && existsSync(f));
if (!BROWSER) throw new Error('no Edge and no Chrome here: BROWSER=<path>');

/** What the Windows app says of a made-up PC (src/lib/hosting.ts), with the code of its address: a
 *  number for each row of it, a bit for each square. */
const CODE = '8u9klb 4jjdxd 6h46l9 6h1ljx 6gi63h 4iq4ht 8tz2pr p1xc 1kixqq 8unmz9 4mqci7 79um94 560mba 84e0pi 4tmszw 55npjm 6tuces 4xfonz 4v09nc uzmas 5j9e1j 5v04qo 4tgiv3 5as9q9 jqe71 3h0k0t 7a5ie5 6tnm81 354f3z'.split(' ').map((r) => parseInt(r, 36));
const HOSTING = {
  here: true,
  server: null,
  folder: 'Documents\\Bento',
  size: 2_400_000,
  data: true,
  carry: null,
  share: {
    on: true,
    state: 'on',
    more: null,
    address: 'https://desk.example.ts.net',
    qr: { size: CODE.length, path: CODE.flatMap((row, y) => CODE.map((_, x) => ((row >> x) & 1 ? `M${x} ${y}h1v1h-1z` : ''))).join('') },
    devices: [{ id: 'a', name: 'Phone', kind: 'phone', seen: 0 }, { id: 'b', name: 'Laptop', kind: 'desktop', seen: 50 }],
  },
};

/** The windows that Bento is shown in. */
export const SIZES = { mid: { width: 1120, height: 700, scale: 1.5, round: 12 }, pc: { width: 1280, height: 800, scale: 1.5, round: 12 }, phone: { width: 375, height: 780, scale: 2, round: 28 }, small: { width: 940, height: 600, scale: 1.5, round: 12 } };


/** What runs before the page: the day it is there, and on the PC the frame of the Windows app. */
const before = (size) => `(() => {
  // (The page of before still wrote down its tab when it was left.)
  try { localStorage.clear(); } catch {}
  const Real = Date, off = Real.parse('${DAY}T10:40:00Z') - Real.now();
  window.Date = class extends Real { constructor(...a) { a.length ? super(...a) : super(Real.now() + off); } static now() { return Real.now() + off; } };
  // (Its data is on a PC: that is what it says of the door for agents.)
  const ask = window.fetch;
  window.fetch = async (...a) => { const r = await ask(...a); return String(a[0]?.url ?? a[0]).includes('/api/boot') && r.ok ? Response.json({ ...(await r.json()), agents: 'pc' }) : r; };
  ${SIZES[size].width > 400 ? `const none = async () => null, seen = Date.now() - 9e5;
  window.hqDesktop = new Proxy({ version: '9.0.0', label: 'main', isMaximized: async () => false, notifyState: async () => 'on', isShown: async () => true, hosting: { info: async () => { const now = Date.now(), said = ${JSON.stringify(HOSTING)}; said.copy = now - 7.6 * 36e5; for (const d of said.share.devices) d.seen = now - d.seen * 36e5 / 2; return said; }, agentKey: async () => '', agents: async () => ({ here: true, on: true, address: 'http://127.0.0.1:47831/mcp', trouble: null, keys: [{ id: 'a', name: 'Claude Code', seen }] }) } }, { get: (t, k) => (k in t ? t[k] : k === 'prefs' ? undefined : none) });` : ''}
})()`;

/** The arrow that shows where a film clicks. */
export const POINTER = `(() => { const e = document.createElement('div'); e.id = 'film-pointer'; e.style.cssText = 'position:fixed;left:0;top:0;z-index:9999;pointer-events:none;transition:transform .32s cubic-bezier(.3,.7,.3,1);transform:translate(640px,420px)'; e.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24"><path d="M5 2.5v17l4.6-4.3 3 6.6 3-1.4-3-6.4h6.3z" fill="#fff" stroke="#111" stroke-width="1.4"/></svg>'; document.documentElement.append(e); })()`;
/** What a film changes stays in its window: Bento takes the server for away, and sends nothing. So the
 *  next film finds everything as it was. Only the settings and the plugins get an answer: without one
 *  the pages would say that they are offline. */
const APART = `(() => {
  const ask = window.fetch;
  let n = 1e6;
  window.fetch = (what, how) => {
    if ((how?.method ?? what?.method ?? 'GET') === 'GET') return ask(what, how);
    const path = String(what?.url ?? what);
    const { set, order, off } = /prefs$|plugins$/.test(path) ? JSON.parse(how.body) : {};
    if (path.endsWith('/api/prefs')) return Promise.resolve(Response.json(Object.fromEntries(Object.entries(set).map(([name, v]) => [name, { v, n: ++n, t: Date.now() }]))));
    if (path.endsWith('/api/plugins')) return Promise.resolve(Response.json({ order, off }));
    return Promise.reject(new TypeError('a film'));
  };
})()`;
export const FINGER = POINTER.replace(/e\.innerHTML = '.*?';/, `e.innerHTML = '<div style="width:34px;height:34px;margin:-17px;border-radius:50%;background:#8bb4ff66;border:1.5px solid #8bb4ff"></div>';`).replace('640px,420px', '190px,600px');

/** A program of Edge or Chrome with one page, and the way to speak with it. */
export async function launch(flags = [], heard = () => undefined) {
  const dir = mkdtempSync(path.join(tmpdir(), 'bento-pictures-'));
  const proc = spawn(BROWSER, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--force-color-profile=srgb', ...(process.env.CI ? ['--no-sandbox'] : []), ...flags, 'about:blank'], { stdio: 'ignore' });
  const portFile = path.join(dir, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await wait(100);
  const port = readFileSync(portFile, 'utf8').split('\n')[0];
  const tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
  let n = 0;
  const open = new Map();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    heard(d);
    open.get(d.id)?.(d);
    open.delete(d.id);
  };
  const send = (method, params = {}) =>
    new Promise((ok, no) => {
      open.set(++n, (d) => (d.error ? no(new Error(`${method}: ${d.error.message}`)) : ok(d.result)));
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  const ev = async (text) => {
    const r = await send('Runtime.evaluate', { expression: text, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`${text.slice(0, 120)}: ${r.exceptionDetails.exception?.description}`);
    return r.result.value;
  };
  const close = async () => {
    // (The browser may be gone before it answers.)
    await Promise.race([send('Browser.close').catch(() => undefined), wait(2000)]);
    ws.close();
    // (It takes a moment until the browser lets go of its files. What stays is in the temporary folder.)
    await Promise.race([new Promise((r) => (proc.exitCode === null ? proc.once('exit', r) : r())), wait(3000)]);
    proc.kill();
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      /* a later run of the computer cleans it */
    }
  };
  return { send, ev, close };
}

/** Bento in a window of this size. `clock` runs before the page (films/clock.js). */
export async function browser(size, look, film = false, clock = '') {
  const { width, height, scale } = SIZES[size];
  const phone = width < 400;
  let heard = () => undefined;
  const { send, ev, close } = await launch([], (d) => {
    if (d.method === 'Runtime.exceptionThrown') console.error(`${size} ${look}: ${d.params.exceptionDetails.exception?.description}`);
    if (d.method === 'Page.screencastFrame') heard(d.params);
  });
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setTimezoneOverride', { timezoneId: 'UTC' });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: phone });
  if (phone) await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: clock + before(size) + (film ? `;${APART}` : '') });
  const media = (calm) => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: look }, { name: 'prefers-reduced-motion', value: calm ? 'reduce' : 'no-preference' }] });
  const page = {
    size,
    look,
    send,
    /** Bento from the start, without anything the last picture left. */
    async start({ calm = true } = {}) {
      await media(calm);
      await send('Storage.clearDataForOrigin', { origin: `http://localhost:${PORT}`, storageTypes: 'all' });
      await send('Page.navigate', { url: `http://localhost:${PORT}/` });
      for (let i = 0; i < 100; i++) {
        await wait(150);
        if (await ev(`document.readyState === 'complete' && !document.querySelector('#splash') && !!document.querySelector('.item')`).catch(() => false)) break;
        if (i === 99) throw new Error(`${size} ${look}: Bento did not open`);
      }
      await wait(1200);
    },
    ev,
    async click(what) {
      const at = await ev(`(() => { const e = ${what}; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.left + Math.min(r.width / 2, 60), r.top + r.height / 2]; })()`);
      if (!at) throw new Error(`${size} ${look}: not there: ${what}`);
      if (await ev(`(() => { const p = document.querySelector('#film-pointer'); if (p) p.style.transform = 'translate(${at[0]}px, ${at[1]}px)'; return !!p; })()`)) await wait(420);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    },
    /** The middle of a thing, or a place in it (parts of its width and height). */
    async at(what, fx = 0.5, fy = 0.5) {
      const at = await ev(`(() => { const e = ${what}; if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width * ${fx}, r.top + r.height * ${fy}]; })()`);
      if (!at) throw new Error(`${size} ${look}: not there: ${what}`);
      return at;
    },
    /** A click at a place of the window. */
    async clickAt([x, y]) {
      await ev(`(() => { const p = document.querySelector('#film-pointer'); if (p) p.style.transform = 'translate(${x}px, ${y}px)'; })()`);
      await wait(420);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    },
    /** Along these places with the button held, as a hand does it: slow at both ends. */
    async drag(places, ms = 700) {
      const [x0, y0] = places[0];
      const show = (x, y) => ev(`(() => { const p = document.querySelector('#film-pointer'); if (p) p.style.transform = 'translate(${x}px, ${y}px)'; })()`);
      const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: type === 'mouseMoved' ? 0 : 1 });
      await show(x0, y0);
      await wait(420);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0, y: y0 });
      await mouse('mousePressed', x0, y0);
      await ev(`(() => { const p = document.querySelector('#film-pointer'); if (p) p.style.transition = 'none'; })()`);
      const steps = Math.round(ms / 25);
      for (let i = 1; i <= steps; i++) {
        const t = (1 - Math.cos((Math.PI * i) / steps)) / 2;
        const k = Math.min(places.length - 2, Math.floor(t * (places.length - 1)));
        const part = t * (places.length - 1) - k;
        const [x, y] = [0, 1].map((a) => places[k][a] + (places[k + 1][a] - places[k][a]) * part);
        void show(x, y);
        await mouse('mouseMoved', x, y);
        await wait(20);
      }
      const [x1, y1] = places.at(-1);
      await wait(120);
      await mouse('mouseReleased', x1, y1);
      await ev(`(() => { const p = document.querySelector('#film-pointer'); if (p) p.style.transition = 'transform .32s cubic-bezier(.3,.7,.3,1)'; })()`);
    },
    /** Off everything, so nothing in the picture is lit by the pointer. */
    away: () => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: height - 1 }),
    async type(text) {
      for (const c of text) {
        await send('Input.insertText', { text: c });
        await wait(35);
      }
    },
    async key(key) {
      const code = { Enter: 13, Escape: 27, Tab: 9 }[key];
      for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code, ...(key === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) });
      await wait(200);
    },
    async go(name) {
      await page.click(`document.querySelector('[aria-label="Menu"]')`);
      await wait(300);
      await page.click(`[...document.querySelectorAll('.sidebar button')].find((b) => b.textContent.trim() === ${JSON.stringify(name)})`);
      await wait(1500);
    },
    shot: async () => Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'),
    /** Every picture the browser draws, with its time (ms), until the function it gives is called. */
    async record() {
      const frames = [];
      heard = (f) => {
        const at = f.metadata.timestamp * 1000;
        // (12 in a second are enough.)
        if (frames.length > 1 && at - frames.at(-2)[0] < 83) frames.pop();
        frames.push([at, Buffer.from(f.data, 'base64')]);
        void send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined);
      };
      await send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: width * scale, maxHeight: height * scale });
      return async () => {
        await wait(300);
        await send('Page.stopScreencast');
        return frames;
      };
    },
    close,
  };
  return page;
}

/** The made-up person, on the day of the pictures. Gives what stops it again. */
export async function demo() {
  const server = spawn(process.execPath, ['scripts/demo.mjs', '--day', DAY, '--state', '.wrangler/pictures', '--port', String(PORT)], { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, TZ: 'UTC' }, detached: process.platform !== 'win32' });
  // (With what it started itself.)
  const stop = () => (process.platform === 'win32' ? spawnSync('taskkill', ['/T', '/F', '/PID', String(server.pid)], { stdio: 'ignore' }) : process.kill(-server.pid));
  for (let i = 0; ; i++) {
    if (await fetch(`http://localhost:${PORT}/version.json`).then((r) => r.ok, () => false)) return stop;
    if (i > 300) throw (stop(), new Error('the demo did not start'));
    await wait(300);
  }
}
