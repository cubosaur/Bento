// Installs a released Bento on an empty Windows, uses it as a person would, and removes it again. It is
// for a machine that is thrown away afterwards (.github/workflows/installer.yml), never for a PC with a
// Bento on it: it would take that one's place.
//
//   node scripts/try-installer.mjs <Bento-setup.exe> <version> <folder for the pictures>
//
// Tailscale is a stand-in made here: it says that all is well and leads nobody anywhere.

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';

if (process.platform !== 'win32' || !process.env.CI) throw new Error('only on a Windows of GitHub Actions');
const [setup, version, shots = 'shots'] = process.argv.slice(2);
mkdirSync(shots, { recursive: true });
const CDP = 9444;
const NAME = 'desk.example.ts.net';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
let bad = 0;
const ok = (what, yes, said = '') => {
  if (!yes) bad++;
  console.log(`${yes ? 'ok  ' : 'BAD '} ${what}${yes ? '' : `\n     ${String(typeof said === 'string' ? said : JSON.stringify(said)).slice(0, 600)}`}`);
};
/** Asks until there is an answer. */
const until = async (what, ask, ms = 30_000) => {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await wait(300)) {
    try {
      const got = await ask();
      if (got) return got;
    } catch (e) {
      last = e;
    }
  }
  throw new Error(`${what}: not after ${ms / 1000} s${last ? ` (${last.message})` : ''}`);
};

// ---------- the app and its window ----------

const reg = (value) => execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Bento', '/v', value]).toString().match(/REG_SZ\s+(.*)/)[1].trim().replace(/^"|"$/g, '');
const start = (exe) => spawn(exe, [], { detached: true, stdio: 'ignore' }).unref();
const targets = async () => (await (await fetch(`http://127.0.0.1:${CDP}/json`)).json()).filter((t) => t.type === 'page');

/** One command for the page whose address begins so. */
async function send(at, method, params = {}) {
  const page = (await targets()).find((t) => t.url.startsWith(at));
  if (!page) throw new Error(`no page at ${at}: ${(await targets()).map((t) => t.url)}`);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((done, no) => ((ws.onopen = done), (ws.onerror = no)));
  try {
    return await new Promise((done, no) => {
      ws.onmessage = (m) => (JSON.parse(m.data).error ? no(new Error(JSON.parse(m.data).error.message)) : done(JSON.parse(m.data).result));
      ws.onclose = () => no(new Error('the page is gone'));
      ws.send(JSON.stringify({ id: 1, method, params }));
    });
  } finally {
    ws.close();
  }
}
const HOME = 'http://bento.localhost/';
async function run(js, at = HOME) {
  const r = await send(at, 'Runtime.evaluate', { expression: `(async () => { const w = (ms) => new Promise((r) => setTimeout(r, ms)); ${js} })()`, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'the page failed');
  return r.result.value;
}
const shot = async (name, at = HOME) => writeFileSync(path.join(shots, `${name}.png`), Buffer.from((await send(at, 'Page.captureScreenshot', { format: 'png' })).data, 'base64'));
/** A press of the mouse, as Windows sends it. */
async function press(what) {
  const [x, y] = await run(`const e = ${what}; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.left + Math.min(r.width / 2, 60), r.top + r.height / 2]`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send(HOME, 'Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
  await wait(400);
}
const open = (name) => run(`document.querySelector('[aria-label="Menu"]').click(); await w(500); [...document.querySelectorAll('.sidebar button')].find((b) => b.textContent.trim() === ${JSON.stringify(name)}).click(); await w(1200);`);

/** When it stopped: what runs, and a picture of the whole screen. */
function look() {
  const ps = (text) => spawnSync('powershell', ['-NoProfile', '-Command', text], { timeout: 60_000 }).stdout.toString();
  console.log(ps("Get-CimInstance Win32_Process -Filter \"Name='Bento.exe' or Name='msedgewebview2.exe'\" | ForEach-Object { $_.Name + ' ' + $_.CommandLine }"));
  ps(`Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [System.Windows.Forms.SystemInformation]::VirtualScreen; $p = New-Object System.Drawing.Bitmap $b.Width, $b.Height; [System.Drawing.Graphics]::FromImage($p).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $p.Save('${path.resolve(shots, 'screen.png')}')`);
}

// ---------- an agent ----------

let door = '';
let key = '';
async function call(name, args) {
  const M = 'io.modelcontextprotocol/';
  const r = await fetch(door, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'claude-code/2 (test)', 'X-Bento-Key': key, 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/call', 'Mcp-Name': name },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: { [`${M}protocolVersion`]: '2026-07-28' } } }),
  });
  if (!r.ok) return { status: r.status, text: await r.text() };
  const { result } = await r.json();
  return { status: 200, failed: !!result?.isError, text: (result?.content ?? []).map((c) => c.text ?? '').join('\n'), picture: result?.content?.find((c) => c.type === 'image')?.data };
}

/** A question letter by letter, as no browser would ask it. */
const raw = (port, text) =>
  new Promise((done) => {
    let out = '';
    const s = net.connect(port, '127.0.0.1', () => s.write(text));
    s.on('data', (d) => (out += d)).on('error', () => done(out)).on('close', () => done(out));
    setTimeout(() => (s.destroy(), done(out)), 5000);
  });

// ---------- another device ----------

const DEVICES = 47811;
let cookie = '';
const phone = (method, at, { headers = {}, body } = {}) =>
  new Promise((done, no) => {
    const ask = http.request({ host: '127.0.0.1', port: DEVICES, method, path: at, headers: { Host: NAME, 'User-Agent': 'Mozilla/5.0 (Linux; Android 16)', ...(cookie && { Cookie: cookie }), ...headers } }, (r) => {
      const parts = [];
      r.on('data', (d) => parts.push(d)).on('end', () => done({ status: r.statusCode, headers: r.headers, text: Buffer.concat(parts).toString() }));
    });
    ask.on('error', no);
    // (Without a length it goes in parts, as a proxy sends it.)
    if (body) ask.write(body);
    ask.end();
  });

// ---------- the stand-in for Tailscale ----------

function tailscale() {
  const dir = path.join(process.env.ProgramFiles, 'Tailscale');
  if (existsSync(dir)) throw new Error('Tailscale is there already');
  mkdirSync(dir);
  writeFileSync('tailscale.rs', `fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    match (a.first().map(String::as_str), a.get(1).map(String::as_str)) {
      (Some("status"), _) => println!(r#"{{"BackendState":"Running","Self":{{"DNSName":"${NAME}."}},"CertDomains":["${NAME}"]}}"#),
      (Some("serve"), Some("status")) => println!("{{}}"),
      (Some("whois"), _) => println!(r#"{{"Node":{{"ComputedName":"test-phone"}}}}"#),
      _ => {}
    }
  }`);
  execFileSync('rustc', ['-O', '-o', path.join(dir, 'tailscale.exe'), 'tailscale.rs'], { stdio: 'inherit' });
}

// ---------- what a person does ----------

let exe = '';
try {
  tailscale();
  const made = spawnSync(path.resolve(setup), ['/S'], { timeout: 240_000 });
  exe = path.join(reg('InstallLocation'), 'Bento.exe');
  ok(`installed: ${reg('DisplayVersion')}`, made.status === 0 && existsSync(exe) && reg('DisplayVersion') === version, [made.status, exe, version]);

  // (A released Bento has no door for tests: Windows itself opens one into its WebView, by a policy.)
  execFileSync('reg', ['add', 'HKLM\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments', '/v', 'Bento.exe', '/t', 'REG_SZ', '/d', `--remote-debugging-port=${CDP}`, '/f']);
  start(exe);
  const LOCAL = 'http://tauri.localhost/';
  await until('the first question', () => run(`return !document.getElementById('setup').hidden`, LOCAL), 60_000);
  await shot('1-first-start', LOCAL);
  // (Bento starts again with the answer: the page can go before it says so.)
  await run(`document.getElementById('pick-pc').click(); await w(200); document.getElementById('use').click();`, LOCAL).catch(() => {});
  await until('Bento', () => run(`return !!document.querySelector('.drow.today .add-box') && !document.getElementById('splash')`), 60_000);
  ok('it opens with the data on this PC', true);

  await press(`document.querySelector('.drow.today .add-box')`);
  await send(HOME, 'Input.insertText', { text: 'Water the plants' });
  for (const type of ['keyDown', 'keyUp']) await send(HOME, 'Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' && { text: '\r' }) });
  await wait(1500);
  const today = await run(`return [...document.querySelectorAll('.drow.today .item-text')].map((e) => e.textContent)`);
  ok('a task', today.includes('Water the plants'), today);
  await shot('2-notes');

  // Agents, turned on with the switches of Settings.
  await open('Settings');
  await run(`[...document.querySelectorAll('.set-nav button')].find((b) => /Agents/.test(b.textContent)).click(); await w(700); for (const n of [0, 1]) { document.querySelectorAll('.setv input.switch')[n].click(); await w(900); }`);
  door = await until('the door for agents', () => run(`return (await hqDesktop.hosting.agents()).address`));
  key = await run(`return await hqDesktop.hosting.agentKey()`);
  const port = Number(new URL(door).port);
  let r = await call('read_overview', {});
  ok('an agent reads', r.status === 200 && !r.failed && r.text.includes('Water the plants'), r);
  r = await call('change_canvas', { canvas: 'Garden', create: true, changes: [{ add: 'frame', text: 'Spring', color: 'green' }, { add: 'note', text: 'Seeds and pots', in: 'Spring' }, { add: 'box', text: 'Summer', right_of: 'Spring' }] });
  ok('  makes a canvas', r.status === 200 && !r.failed, r);
  r = await call('add_pictures', { canvas: 'Garden', count: 1, below: 'Spring' });
  const to = r.text.match(/http\S+\/upload\/\S+/)?.[0];
  const sent = to && spawnSync('curl.exe', ['-sS', '--fail-with-body', '-T', 'docs/pictures/calendar-pc-dark.webp', to]).stdout.toString();
  ok('  sends a picture', sent?.includes('in its place'), [r.text, sent]);
  r = await call('read_canvas_view', { canvas: 'Garden' });
  ok('  sees the canvas', !!r.picture && r.picture.length > 10_000, r);
  if (r.picture) writeFileSync(path.join(shots, '3-canvas-of-the-agent.png'), Buffer.from(r.picture, 'base64'));
  r = await call('read_private', { what: 'journal' });
  ok('  not the journal', r.failed && r.text.includes('closed to agents'), r);
  await shot('4-agents');

  const mine = key;
  key = 'a'.repeat(64);
  ok('a wrong key: nothing', (await call('read_overview', {})).status === 403);
  key = mine;
  const host = `Host: 127.0.0.1:${port}\r\n`;
  ok('no way around the key', (await raw(port, `PUT /upload/../api/prefs HTTP/1.1\r\n${host}Content-Length: 2\r\n\r\n{}`)).startsWith('HTTP/1.1 404'));
  ok('a length nobody has', (await raw(port, `POST /mcp HTTP/1.1\r\n${host}Content-Length: 18446744073709551615\r\n\r\n`)).startsWith('HTTP/1.1 403') && (await call('read_overview', {})).status === 200);

  // Another device.
  const on = await run(`await hqDesktop.hosting.share(true); return (await hqDesktop.hosting.info()).share`);
  ok('other devices: on', on.state === 'on' && on.address === `https://${NAME}`, on);
  r = await phone('GET', '/');
  ok('  a strange one gets nothing', r.status === 401 && r.text.includes('/join') && (await phone('GET', '/api/boot')).status === 302, r.status);
  const join = JSON.parse((await phone('POST', '/join')).text);
  const said = await until('the four numbers on the PC', () => run(`const b = [...document.querySelectorAll('button')].find((b) => /it is mine/.test(b.textContent)); const same = document.body.innerText.replace(/\\s/g, '').includes(${JSON.stringify(join.code)}); if (b && same) b.click(); return !!b && same;`));
  r = await phone('GET', `/join/${join.id}`, { headers: { 'X-Join': join.key } });
  cookie = String(r.headers['set-cookie'] ?? '').split(';')[0];
  ok('  let in at the PC', said && JSON.parse(r.text).state === 'in' && cookie.startsWith('bento-device='), r);
  r = await phone('GET', '/');
  const files = [...new Set([...r.text.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]))];
  const got = await Promise.all(Array.from({ length: 60 }, (_, i) => phone('GET', files[i % files.length]).then((f) => f.status)));
  ok('  the page and its files at once', r.status === 200 && files.length > 3 && got.every((s) => s === 200), got);
  r = await phone('PUT', '/api/journal/day/2024-05-06', { body: JSON.stringify({ body: 'By the sea ☘ '.repeat(5000) }) });
  ok('  a long text', r.status === 200 && JSON.parse((await phone('GET', '/api/journal?from=2024-05-06&to=2024-05-06')).text).days[0].body.startsWith('By the sea ☘'), r.status);
  ok('  a length nobody has', (await raw(DEVICES, `PUT /api/prefs HTTP/1.1\r\nHost: ${NAME}\r\nContent-Length: 18446744073709551615\r\n\r\n`)).startsWith('HTTP/1.1 302') && (await phone('GET', '/api/boot')).status === 200);

  // Closed and opened again.
  spawnSync('taskkill', ['/IM', 'Bento.exe']);
  await until('Bento is closed', () => !spawnSync('tasklist', ['/FI', 'IMAGENAME eq Bento.exe']).stdout.toString().includes('Bento.exe'), 20_000);
  start(exe);
  await until('Bento again', () => run(`return !document.getElementById('splash') && !!document.querySelector('.tab, .setv, .drow')`), 60_000);
  r = await until('the agent again', async () => { const a = await call('read_overview', {}); return a.status === 200 && a; });
  ok('after a new start: the data, the address and the key', r.text.includes('Water the plants') && r.text.includes('Garden'), r);
  ok('  and the device', (await until('the other device', async () => { const b = await phone('GET', '/api/boot'); return b.status !== 403 && b; })).status === 200);
} catch (e) {
  ok('to the end', false, e.stack);
  look();
  for (const t of await targets().catch(() => [])) await shot(`stopped-${new URL(t.url).hostname}`, t.url).catch(() => {});
} finally {
  spawnSync('taskkill', ['/F', '/IM', 'Bento.exe']);
}

if (exe) {
  const data = path.join(process.env.USERPROFILE, 'Documents', 'Bento', 'bento.db');
  const had = existsSync(data);
  spawnSync(path.join(path.dirname(exe), 'uninstall.exe'), ['/S'], { timeout: 120_000 });
  const gone = await until('removed', () => !existsSync(exe), 60_000).catch(() => false);
  ok('removed, and the data stays', gone && had && existsSync(data) && readFileSync(data).subarray(0, 6).toString() === 'SQLite', [gone, had]);
}
rmSync('tailscale.rs', { force: true });
console.log(bad ? `${bad} BAD` : 'all ok');
process.exit(bad ? 1 : 0);
