// Two made-up people on one server (worker/people.ts): neither may see, change or lose anything of
// the other. Runs the Worker itself with real sign-ins, signed here, and databases of its own
// (.wrangler/people). It never talks to Cloudflare.
//
//   npm run check:people
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';
import { getPlatformProxy } from 'wrangler';

const STATE = '.wrangler/people';
const ALEX = 'alex@example.com';
const SAM = 'sam@example.com';
const TEAM = 'people.example.com';
const HOME = 'https://bento.example.com';
const AGENTS = 'bento-agents.example.com';
const UPLOADS = 'bento-upload.example.com';

// The empty tables are the slow part (a minute). They are made once for these migrations, and each
// person of each run gets a copy.
const mark = createHash('sha256');
for (const f of readdirSync('migrations').sort()) mark.update(f).update(readFileSync(`migrations/${f}`));
const EMPTY = `${STATE}/empty-${mark.digest('hex').slice(0, 12)}`;
if (!existsSync(`${EMPTY}/made`)) {
  rmSync(STATE, { recursive: true, force: true });
  const run = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', 'migrations', 'apply', 'bento', '--local', '--config', 'wrangler.jsonc', '--persist-to', EMPTY], { env: { ...process.env, CI: '1' }, encoding: 'utf8' });
  if (run.status !== 0) {
    console.error(run.stdout, run.stderr);
    process.exit(1);
  }
  writeFileSync(`${EMPTY}/made`, '');
}
for (const n of [1, 2]) {
  rmSync(`${STATE}/${n}`, { recursive: true, force: true });
  cpSync(EMPTY, `${STATE}/${n}`, { recursive: true });
}

// ---------- signed in ----------

const SIGN = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const keys = await crypto.subtle.generateKey({ ...SIGN, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', keys.publicKey)), kid: 'k', alg: 'RS256' };
const web = globalThis.fetch;
globalThis.fetch = async (to, init) => (String(to) === `https://${TEAM}/cdn-cgi/access/certs` ? Response.json({ keys: [jwk] }) : web(to, init));
const b64 = (bytes) => Buffer.from(bytes).toString('base64url');
async function token(email, aud) {
  const now = Math.floor(Date.now() / 1000);
  const said = `${b64(JSON.stringify({ alg: 'RS256', kid: 'k' }))}.${b64(JSON.stringify({ iss: `https://${TEAM}`, aud: [aud], email, iat: now, exp: now + 600 }))}`;
  return `${said}.${b64(new Uint8Array(await crypto.subtle.sign(SIGN, keys.privateKey, new TextEncoder().encode(said))))}`;
}

const [first, second] = await Promise.all([1, 2].map((n) => getPlatformProxy({ configPath: 'wrangler.jsonc', persist: { path: `${STATE}/${n}/v3` } })));
const places = { DB: first.env.DB, MEDIA: first.env.MEDIA, BACKUPS: first.env.BACKUPS, DB_2: second.env.DB, MEDIA_2: second.env.MEDIA, BACKUPS_2: second.env.BACKUPS };
const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } });
const worker = (await vite.ssrLoadModule('/worker/index.ts')).default;
// (What makes a picture ready at Cloudflare: here it gives an empty one.)
const webp = new Uint8Array([...Buffer.from('RIFF'), 12, 0, 0, 0, ...Buffer.from('WEBPVP8 '), 0, 0, 0, 0]);
const made = { transform: () => made, output: async () => ({ response: () => new Response(webp) }) };
const IMAGES = { info: async () => ({ format: 'image/webp', width: 40, height: 30 }), input: () => made };
const env = {
  ...places,
  IMAGES,
  ASSETS: { fetch: async () => new Response('the page', { headers: { 'Content-Type': 'text/html' } }) },
  ACCESS_TEAM_DOMAIN: TEAM,
  ACCESS_AUD: 'page',
  ACCESS_AUD_AGENTS: 'agents',
  AGENTS_HOST: AGENTS,
  UPLOAD_HOST: UPLOADS,
  ACCESS_ALLOWED_EMAILS: ALEX,
  PEOPLE: { [SAM]: '2' },
};

async function ask(email, method, path, body, { headers = {}, on = env, at = HOME, aud = 'page' } = {}) {
  const raw = body instanceof Uint8Array;
  const res = await worker.fetch(new Request(at + path, { method, body: raw ? body : body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'Cf-Access-Jwt-Assertion': await token(email, aud), ...headers } }), on);
  const text = await res.text();
  return { status: res.status, text, json: res.headers.get('Content-Type')?.includes('json') ? JSON.parse(text) : null };
}

let bad = 0;
function check(what, ok, more = '') {
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : ` ${more}`}`);
}
const quiet = async (job) => {
  const say = console.error;
  console.error = () => {};
  try {
    return await job();
  } finally {
    console.error = say;
  }
};

try {
  // ---------- each writes the same things, under the same ids ----------
  const today = new Date().toISOString().slice(0, 10);
  const monday = new Date(Date.parse(today) - ((new Date(today).getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
  const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  const fill = (who, mark) => [
    ['tags/t1', { name: `${mark} tag`, parentId: null, color: 'green', sort: 9 }],
    ['items/i1', { day: today, text: `${mark} task`, state: 'open', parentId: null, sort: 1, tagId: 't1' }],
    ['events/e1', { day: today, start: 600, end: 660, title: `${mark} event`, location: `${mark} place`, tagId: 't1', repeat: 'none', until: null }],
    ['notes/n1', { kind: 'meeting', day: today, title: `${mark} note`, body: `${mark} point`, tagId: 't1' }],
    [`pages/${monday}`, { body: JSON.stringify({ v: 3, cards: [{ id: 'c1', title: `${mark} card`, blocks: [] }] }), baseRevision: 0 }],
    ['routines/r1', { name: `${mark} routine`, cadence: 'day', times: 1, sort: 1, first: today, until: null }],
    ['routines/r1/day/' + today, { state: 1 }],
    ['canvas/boards/b1', { name: `${mark} canvas`, groupId: null, tagId: null }],
    ['canvas/tray/y1', { kind: 'text', text: `${mark} tray`, device: 'pc' }],
    ['kanban/boards/k1', { name: `${mark} board`, sort: 1 }],
    ['kanban/columns/k1', { boardId: 'k1', name: `${mark} column`, sort: 1 }],
    ['kanban/labels/k1', { boardId: 'k1', name: `${mark} label`, color: 'green', sort: 1 }],
    ['kanban/cards/k1', { columnId: 'k1', title: `${mark} card`, text: '', steps: [], labelId: 'k1', was: null, sort: 1 }],
    [`journal/day/${today}`, { body: `${mark} journal` }],
    [`cycle/day/${today}`, { period: mark === 'ALEX', migraine: mark !== 'ALEX', today }],
    ['prefs', { set: { 'look.theme': `${mark}` } }],
    ['settings', { logo: mark }],
  ].map(([path, body]) => ask(who, 'PUT', `/api/${path}`, body));
  for (const [who, mark] of [[ALEX, 'ALEX'], [SAM, 'SAMS']]) {
    const said = await Promise.all(fill(who, mark));
    check(`${mark} saves`, said.every((r) => r.status === 200), JSON.stringify(said.filter((r) => r.status !== 200)));
  }
  const media = await ask(ALEX, 'PUT', '/api/media/alexpic', png, { headers: { 'Content-Type': 'image/png' } });
  check('ALEX stores a picture', media.status === 200 && (await ask(ALEX, 'GET', '/api/media/alexpic')).status === 200, media.text);
  check('SAMS does not get that picture', (await ask(SAM, 'GET', '/api/media/alexpic')).status === 404);

  // ---------- nobody reads the other ----------
  const reads = ['boot', `week?start=${monday}`, 'weeks', 'tags', `events?from=${monday}&to=${today}`, `events/dropped?from=${monday}&to=${today}`, 'notes?kind=meeting', 'canvas', 'canvas/boards/b1', 'canvas/tray', 'kanban', 'routines', `journal?from=${monday}&to=${today}`, `cycle?from=${monday}&to=${today}&today=${today}`, 'calendars', 'fitness/state', 'agents', 'health', 'export', 'move'];
  for (const [who, own, other] of [[ALEX, 'ALEX', 'SAMS'], [SAM, 'SAMS', 'ALEX']]) {
    let seen = 0;
    const said = await Promise.all(reads.map((path) => ask(who, 'GET', `/api/${path}`)));
    said.forEach((r, i) => {
      if (r.status !== 200 || r.text.includes(other)) check(`${own} reads /api/${reads[i]}`, false, `${r.status} ${r.text.slice(0, 300)}`);
      if (r.text.includes(own)) seen++;
    });
    check(`${own} reads what is theirs and nothing of the other`, seen >= 12, `only ${seen} answers had their own`);
  }
  check('the address says who is signed in', (await ask(SAM, 'GET', '/api/me')).json.email === SAM);
  check('the sign-in in capitals is the same person', (await ask('Sam@Example.com', 'GET', '/api/tags')).text.includes('SAMS tag'));

  // ---------- nobody changes or deletes the other's ----------
  await ask(SAM, 'DELETE', '/api/items/i1');
  await ask(SAM, 'DELETE', '/api/tags/t1');
  await ask(SAM, 'POST', '/api/journal/delete', { pin: '' });
  check("what SAMS deletes stays at ALEX's", (await ask(ALEX, 'GET', '/api/weeks')).text.includes('ALEX task') && (await ask(ALEX, 'GET', '/api/tags')).text.includes('ALEX tag') && (await ask(ALEX, 'GET', `/api/journal?from=${today}&to=${today}`)).text.includes('ALEX journal'));

  // ---------- the locks ----------
  const pin = await ask(ALEX, 'PUT', '/api/journal/pin', { pin: '1234' });
  check('ALEX sets a PIN', pin.status === 200, pin.text);
  check('it locks the journal of ALEX', (await ask(ALEX, 'GET', `/api/journal?from=${today}&to=${today}`)).status === 423);
  check('and not the one of SAMS', (await ask(SAM, 'GET', `/api/journal?from=${today}&to=${today}`)).status === 200);
  await ask(SAM, 'POST', '/api/journal/reset');
  await ask(SAM, 'PUT', '/api/journal/pin', { pin: '9999', reset: true });
  check('Forgot PIN of SAMS leaves the PIN of ALEX', (await ask(ALEX, 'POST', '/api/journal/unlock', { pin: '1234' })).status === 200 && (await ask(ALEX, 'POST', '/api/journal/unlock', { pin: '9999' })).status === 401);

  // ---------- a page that still shows the other ----------
  const late = await ask(SAM, 'PUT', '/api/items/late', { day: today, text: 'ALEX late task', state: 'open', parentId: null, sort: 2, tagId: null }, { headers: { 'X-Bento-For': encodeURIComponent(ALEX) } });
  check('a change made for ALEX is not taken once SAMS is signed in', late.status === 403 && late.json.another === true && !(await ask(SAM, 'GET', '/api/weeks')).text.includes('ALEX'), late.text);
  check('the start tells who is signed in all the same', (await ask(SAM, 'GET', '/api/boot', undefined, { headers: { 'X-Bento-For': encodeURIComponent(ALEX) } })).json?.email === SAM);
  check('their own page is answered', (await ask(SAM, 'GET', '/api/weeks', undefined, { headers: { 'X-Bento-For': encodeURIComponent(SAM) } })).status === 200);

  // ---------- a page of another site ----------
  // (As a browser sends it without asking first: the sign-in goes along.)
  const other = { Origin: 'https://elsewhere.example.net', 'Sec-Fetch-Site': 'cross-site', 'Content-Type': 'text/plain' };
  const wrote = async () => (await ask(SAM, 'GET', `/api/cycle?from=${monday}&to=${today}&today=${today}`)).text;
  const before = await wrote();
  const tries = await Promise.all([other, { ...other, Origin: 'null' }, { 'Sec-Fetch-Site': 'same-site' }].map((headers) => ask(SAM, 'POST', '/api/cycle/delete', {}, { headers })));
  check('a page of another site changes nothing', tries.every((r) => r.status === 403) && (await wrote()) === before, tries.map((r) => r.status).join());
  check('the own page does', (await ask(SAM, 'POST', '/api/agents/doors', { what: 'journal', open: false }, { headers: { Origin: HOME, 'Sec-Fetch-Site': 'same-origin' } })).status === 200);

  // ---------- agents ----------
  const mcp = async (who, method, params) => ask(who, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method, params }, { at: `https://${AGENTS}`, aud: 'agents', headers: { Accept: 'application/json, text/event-stream' } });
  await ask(ALEX, 'PUT', '/api/prefs', { set: { 'agents.on': true } });
  const closed = await mcp(SAM, 'tools/call', { name: 'read_search', arguments: { text: 'task' } });
  check('agents let in by ALEX are not let in at SAMS', !/ALEX/.test(closed.text) && !/SAMS/.test(closed.text), closed.text);
  await ask(SAM, 'PUT', '/api/prefs', { set: { 'agents.on': true } });
  const theirs = await mcp(SAM, 'tools/call', { name: 'read_overview', arguments: {} });
  const mine = await mcp(ALEX, 'tools/call', { name: 'read_overview', arguments: {} });
  check('an agent reads the Bento of who signed it in', theirs.status === 200 && theirs.text.includes('SAMS') && !theirs.text.includes('ALEX') && mine.text.includes('ALEX') && !mine.text.includes('SAMS'), `${theirs.text.slice(0, 400)} ${mine.text.slice(0, 400)}`);

  // ---------- a picture an agent sends: nobody signs in there ----------
  for (const who of [ALEX, SAM]) await ask(who, 'PUT', '/api/prefs', { set: { 'agents.change': true } });
  const keys = async (bucket) => (await bucket.list({ prefix: 'img/' })).objects.length;
  const board = async (who) => (await ask(who, 'GET', '/api/canvas/boards/b1')).text;
  const send = (address) => worker.fetch(new Request(address, { method: 'PUT', body: png }), env);
  for (const [who, own, bucket, others, other] of [[SAM, 'SAMS', places.MEDIA_2, places.MEDIA, ALEX], [ALEX, 'ALEX', places.MEDIA, places.MEDIA_2, SAM]]) {
    const before = [await keys(bucket), await keys(others), await board(other)];
    const got = await mcp(who, 'tools/call', { name: 'add_pictures', arguments: { canvas: `${own} canvas` } });
    const address = got.text.match(new RegExp(`https://${UPLOADS.replaceAll('.', '\\.')}/upload/[\\w-]{43}/1`))?.[0];
    const res = address && (await send(address));
    const said = res && (await res.text());
    check(`a picture for ${own} goes to ${own}, without a sign-in`, res?.status === 200 && (await keys(bucket)) === before[0] + 3 && (await board(who)).includes('"image"'), `${got.text.slice(0, 400)} ${said}`);
    check('and nothing of it to the other', (await keys(others)) === before[1] && (await board(other)) === before[2]);
    check('its address works once', address && (await send(address)).status !== 200);
  }
  check('an address nobody gave out takes nothing', (await send(`https://${UPLOADS}/upload/${'x'.repeat(43)}/1`)).status === 404);
  check('nothing else is there', (await ask(SAM, 'GET', '/api/weeks', undefined, { at: `https://${UPLOADS}` })).status === 404);

  // ---------- who has no Bento here ----------
  const refused = async (what, email, on) => {
    const r = await quiet(() => ask(email, 'GET', '/api/weeks', undefined, { on: { ...env, ...on } }));
    const page = await quiet(() => ask(email, 'GET', '/', undefined, { on: { ...env, ...on } }));
    check(`refused: ${what}`, r.status === 403 && page.status === 403 && !/ALEX|SAMS/.test(r.text), `${r.status} ${page.status} ${r.text.slice(0, 200)}`);
  };
  await refused('an address the server does not know', 'stranger@example.com', {});
  await refused('an address without a sign-in', '', {});
  await refused('a place that is not there', SAM, { PEOPLE: { [SAM]: '3' } });
  await refused('two places for one address', SAM, { ACCESS_ALLOWED_EMAILS: `${ALEX},${SAM}` });
  await refused('a list that cannot be read', SAM, { PEOPLE: `${SAM}:2` });
  await refused('no list at all', ALEX, { ACCESS_ALLOWED_EMAILS: '', PEOPLE: undefined });

  // ---------- by the clock ----------
  const clock = async (on, cron = '0 3 * * *') => {
    const all = [];
    await worker.scheduled({ cron }, on, { waitUntil: (p) => all.push(p) });
    return (await Promise.allSettled(all)).every((r) => r.status === 'fulfilled');
  };
  const kept = async (bucket) => {
    const { objects } = await bucket.list({ prefix: 'snapshots/' });
    return Promise.all(objects.map(async (o) => (await bucket.get(o.key)).text()));
  };
  check('the backup runs', await clock(env));
  const [one, two] = [await kept(places.BACKUPS), await kept(places.BACKUPS_2)];
  check('each has a backup of their own', one.length === 1 && two.length === 1 && one[0].includes('ALEX') && !one[0].includes('SAMS') && two[0].includes('SAMS') && !two[0].includes('ALEX'));
  await places.BACKUPS.delete((await places.BACKUPS.list()).objects.map((o) => o.key));
  await places.BACKUPS_2.delete((await places.BACKUPS_2.list()).objects.map((o) => o.key));
  const broken = { prepare: () => { throw new Error('no database'); }, batch: () => { throw new Error('no database'); } };
  check('one that fails is told, and the next has a backup', (await quiet(() => clock({ ...env, DB: broken }))) === false && (await kept(places.BACKUPS_2)).length === 1);
  await quiet(() => clock({ ...env, PEOPLE: { [SAM]: '3' } }));
  check('a place that is not there leaves the first its backup', (await kept(places.BACKUPS)).length === 1);
  check('the hour of Garmin runs', await clock(env, '17 * * * *'));
} finally {
  await vite.close();
  await Promise.all([first.dispose(), second.dispose()]);
}
console.log(bad ? `\n${bad} FAILED` : '\nEach has a Bento of their own.');
process.exit(bad ? 1 : 0);
