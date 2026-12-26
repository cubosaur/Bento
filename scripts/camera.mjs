// Stands in for the browser of Cloudflare (Browser Run) on this PC: takes the picture of a page that it
// is given (worker/canvasView.ts), with the Edge or Chrome that is here. Part of `npm run demo`;
// wrangler has a stand-in of its own, but it downloads a browser that Windows may not let start.
//
// One question: POST / with { html, viewport: { width, height }, waitForSelector: { selector } };
// the answer is a PNG.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const BROWSER = [process.env.BROWSER, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/microsoft-edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((f) => f && existsSync(f));

/** One browser without a window, started when the first picture is asked for. */
async function start() {
  const dir = mkdtempSync(path.join(tmpdir(), 'bento-camera-'));
  const proc = spawn(BROWSER, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--force-color-profile=srgb', 'about:blank'], { stdio: 'ignore' });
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
    if (d.method === 'Runtime.exceptionThrown') console.error(`camera: ${d.params.exceptionDetails.exception?.description}`);
    open.get(d.id)?.(d);
    open.delete(d.id);
  };
  const send = (method, params = {}) =>
    new Promise((ok, no) => {
      open.set(++n, (d) => (d.error ? no(new Error(`${method}: ${d.error.message}`)) : ok(d.result)));
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  await send('Runtime.enable');
  await send('Page.enable');
  return {
    send,
    async stop() {
      await send('Browser.close').catch(() => undefined);
      await new Promise((done) => (proc.exitCode === null ? proc.on('exit', done) : done()));
      for (let i = 0; i < 20; i++) {
        try {
          return rmSync(dir, { recursive: true, force: true });
        } catch {
          await wait(200);
        }
      }
    },
  };
}

async function shoot({ send }, { html, viewport, waitForSelector }) {
  await send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: 'about:blank' });
  const { frameTree } = await send('Page.getFrameTree');
  await send('Page.setDocumentContent', { frameId: frameTree.frame.id, html });
  for (let i = 0; ; i++) {
    const { result } = await send('Runtime.evaluate', { expression: `!!document.querySelector(${JSON.stringify(waitForSelector.selector)})`, returnByValue: true });
    if (result.value) break;
    if (i > 150) throw new Error('the page was not ready in 15 s');
    await wait(100);
  }
  return Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64');
}

/** Gives the port, and a function that ends it. */
export async function camera() {
  let browser = null;
  let last = Promise.resolve();
  const server = createServer((req, res) => {
    const parts = [];
    req.on('data', (b) => parts.push(b));
    req.on('end', () => {
      // (One after the other: there is one page.)
      last = last.then(async () => {
        try {
          browser ??= await start();
          const png = await shoot(browser, JSON.parse(Buffer.concat(parts).toString('utf8')));
          res.writeHead(200, { 'Content-Type': 'image/png' }).end(png);
        } catch (err) {
          console.error(err);
          res.writeHead(500).end(String(err));
        }
      });
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return {
    port: server.address().port,
    async stop() {
      server.close();
      await browser?.stop();
    },
  };
}
