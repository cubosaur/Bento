/* Pictures from the computer of an agent. An agent cannot send a file with a tool, so it gets a
 * one-time address (add_pictures, agentCanvas.ts) and sends the files there from a shell:
 *
 *   PUT /upload/<secret>/<number>     the file, nothing else
 *
 * Nobody signs in there: the secret is the key. So the address is one of its own (UPLOAD_HOST), and
 * all it can do is take in the pictures that were announced, each once, for a quarter of an hour. It
 * gives nothing out. The server keeps only the SHA-256 of the secret.
 *
 * A picture is made anew before it is kept, as the page does (src/plugins/canvas/imageWorker.ts):
 * nothing of the file goes along but what one sees, no place and no camera. When the last one is
 * there, all of them go onto the canvas together: one change, one Undo. */

import { IMAGE_MAX_SIDE, PREVIEW_MAX_SIDE, THUMB_MAX_SIDE } from '../shared/canvas/model';
import type { D1, R2 } from './db';
import { ToolError } from './mcp';

/** What Bento uses of Cloudflare Images. */
export interface Images {
  info(stream: ReadableStream): Promise<{ format: string; width?: number; height?: number }>;
  input(stream: ReadableStream): Transformer;
}
interface Transformer {
  transform(options: { width?: number; height?: number; fit?: 'scale-down' }): Transformer;
  output(options: { format: 'image/webp'; quality: number }): Promise<{ response(): Response }>;
}

/** Makes a picture ready to be kept: the right way up, at most so large, and without anything that a
 *  file carries beside it. (On a PC the app does it: desktop/src-tauri/src/local/pictures.rs.) */
export type MakePicture = (bytes: Uint8Array, side: number, quality: number) => Promise<{ bytes: Uint8Array; type: string; w: number; h: number }>;
/** The kinds of files it can read: a PC has nothing for HEIC. */
export const kindsOf = (onPc: boolean): string => (onPc ? 'PNG, JPEG or WebP' : 'PNG, JPEG, WebP or HEIC');

export const byCloudflare = (images: Images): MakePicture => async (bytes, side, quality) => {
  const stream = (b: Uint8Array) => new Blob([b as Uint8Array<ArrayBuffer>]).stream();
  const made = await images.input(stream(bytes)).transform({ width: side, height: side, fit: 'scale-down' }).output({ format: 'image/webp', quality });
  const out = bareWebp(new Uint8Array(await made.response().arrayBuffer()));
  const { width, height } = await images.info(stream(out));
  if (!width || !height) throw new Error('a picture without a size');
  return { bytes: out, type: 'image/webp', w: width, h: height };
};

/** Where the pictures of an address go. */
export interface Goal {
  /** The id of the canvas; null: the tray. */
  board: string | null;
  count: number;
  frame?: string;
  side?: 'right' | 'left' | 'below' | 'above';
  of?: string;
  /** Outside of the frames. */
  out?: boolean;
}
export interface Sent { asset: string; w: number; h: number }

/** How long an address can be used. */
export const UPLOAD_MINUTES = 15;
/** The most of one file: what Cloudflare Images takes. */
const MOST_BYTES = 20 * 1024 * 1024;
/** How long a picture may be on its way before its number is given to another try. */
const BUSY_MS = 60_000;
const PATH = /^\/upload\/([A-Za-z0-9_-]{43})\/([1-9]\d?)$/;

const hashOf = async (secret: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** A new address: its secret, which nobody is told twice. */
export async function openUpload(db: D1, agent: string, goal: Goal): Promise<string> {
  const secret = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
  await db
    .prepare('INSERT INTO agent_uploads (id, agent, goal, until) VALUES (?1, ?2, ?3, ?4)')
    .bind(await hashOf(secret), agent, JSON.stringify(goal), Date.now() + UPLOAD_MINUTES * 60_000)
    .run();
  return secret;
}

/** Was the address of this path given out by the Bento with this database? (people.ts: each person has one.) */
export async function isUploadOf(db: D1, path: string): Promise<boolean> {
  const secret = path.match(PATH)?.[1];
  return !!secret && !!(await db.prepare('SELECT 1 FROM agent_uploads WHERE id = ?').bind(await hashOf(secret)).first());
}

const answer = (status: number, text: string) => new Response(`${text}\n`, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });

function kindOf(b: Uint8Array): 'picture' | 'heic' | 'gif' | 'other' {
  const at = (i: number, text: string) => [...text].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (at(1, 'PNG\r\n') || (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) || (at(0, 'RIFF') && at(8, 'WEBP'))) return 'picture';
  if (at(4, 'ftyp') && ['heic', 'heix', 'heif', 'mif1', 'msf1'].some((t) => at(8, t))) return 'heic';
  return at(0, 'GIF8') ? 'gif' : 'other';
}

/** A WebP without what a file can carry beside its picture (EXIF, XMP). */
export function bareWebp(b: Uint8Array): Uint8Array {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const parts: Uint8Array[] = [];
  let size = 4;
  for (let at = 12; at + 8 <= b.length; ) {
    const name = String.fromCharCode(...b.subarray(at, at + 4));
    const long = 8 + view.getUint32(at + 4, true);
    const end = Math.min(b.length, at + long + (long & 1));
    if (name !== 'EXIF' && name !== 'XMP ') {
      const part = b.slice(at, end);
      // (Which of them there are stands in the first part.)
      if (name === 'VP8X') part[8] &= ~0b1100;
      parts.push(part);
      size += part.length;
    }
    at = end;
  }
  const out = new Uint8Array(8 + size);
  out.set(b.subarray(0, 12));
  new DataView(out.buffer).setUint32(4, size, true);
  let at = 12;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** The picture and its two smaller copies, stored. */
async function keep(make: MakePicture, media: R2, bytes: Uint8Array): Promise<Sent> {
  const big = await make(bytes, IMAGE_MAX_SIDE, 90);
  const [mid, small] = await Promise.all([make(big.bytes, PREVIEW_MAX_SIDE, 82), make(big.bytes, THUMB_MAX_SIDE, 82)]);
  const asset = crypto.randomUUID();
  await Promise.all([[asset, big] as const, [`${asset}-m`, mid] as const, [`${asset}-s`, small] as const].map(([id, p]) => media.put(`img/${id}`, p.bytes.buffer.slice(p.bytes.byteOffset, p.bytes.byteOffset + p.bytes.byteLength) as ArrayBuffer, { httpMetadata: { contentType: p.type } })));
  return { asset, w: big.w, h: big.h };
}

/** `place` puts the pictures where they go, once all are there. */
export async function handleUpload(request: Request, db: D1, media: R2, make: MakePicture | undefined, onPc: boolean, place: (goal: Goal, sent: Sent[], agent: string) => Promise<void>): Promise<Response> {
  const path = new URL(request.url).pathname.match(PATH);
  if (!path || !make) return answer(404, 'Not found');
  if (request.method !== 'PUT') return answer(405, 'Send the file with PUT (curl -T).');
  const id = await hashOf(path[1]);
  const slot = `$."${path[2]}"`;
  const row = await db.prepare('SELECT goal, agent, until, done_at FROM agent_uploads WHERE id = ?').bind(id).first<{ goal: string; agent: string; until: number; done_at: string | null }>();
  if (!row || row.until < Date.now()) return answer(404, 'This address is not there (any more): it is good for some minutes. Ask add_pictures for a new one.');
  const goal = JSON.parse(row.goal) as Goal;
  if (Number(path[2]) > goal.count) return answer(404, `This address is for ${goal.count === 1 ? 'one picture' : `${goal.count} pictures`}.`);
  if (Number(request.headers.get('Content-Length') ?? 0) > MOST_BYTES) return answer(413, 'The file is larger than 20 MB.');

  // Each number takes one picture, also when two come at the same moment. (One that broke off half way
  // leaves its time there: after a while the number is free again.)
  const mine = await db.prepare("UPDATE agent_uploads SET got = json_set(got, ?2, ?3) WHERE id = ?1 AND done_at IS NULL AND (json_type(got, ?2) IS NULL OR (json_type(got, ?2) = 'integer' AND json_extract(got, ?2) < ?4)) RETURNING id").bind(id, slot, Date.now(), Date.now() - BUSY_MS).first();
  if (!mine) return answer(409, `Number ${path[2]} is there already, or on its way.`);
  const free = () => db.prepare('UPDATE agent_uploads SET got = json_remove(got, ?2) WHERE id = ?1').bind(id, slot).run();
  let sent: Sent;
  try {
    const bytes = new Uint8Array(await request.arrayBuffer());
    const kind = kindOf(bytes);
    const wrong = !bytes.length ? 'The file is empty.' : bytes.length > MOST_BYTES ? 'The file is larger than 20 MB.' : kind === 'gif' ? 'GIFs cannot be added yet.' : kind === 'other' || (kind === 'heic' && onPc) ? `Only ${kindsOf(onPc)} here.` : null;
    if (wrong) {
      await free();
      return answer(bytes.length > MOST_BYTES ? 413 : 415, wrong);
    }
    sent = await keep(make, media, bytes);
  } catch (err) {
    console.error(err);
    await free();
    return answer(422, `The picture could not be read${onPc ? ', or it is too large.' : '. (A server can also have used up its free pictures of the month.)'}`);
  }
  const { got } = (await db.prepare('UPDATE agent_uploads SET got = json_set(got, ?2, json(?3)) WHERE id = ?1 RETURNING got').bind(id, slot, JSON.stringify(sent)).first<{ got: string }>())!;
  const all = Object.entries(JSON.parse(got) as Record<string, Sent | number>).filter((e): e is [string, Sent] => typeof e[1] === 'object').sort((a, b) => Number(a[0]) - Number(b[0]));
  if (all.length < goal.count) return answer(200, `${all.length} of ${goal.count} so far. They go to their place when all are there.`);
  if (!(await db.prepare('UPDATE agent_uploads SET done_at = ?2 WHERE id = ?1 AND done_at IS NULL RETURNING id').bind(id, new Date().toISOString()).first())) return answer(200, 'All are there.');
  try {
    await place(goal, all.map(([, s]) => s), row.agent);
    // (Nothing of the canvas is told here, not even its name.)
    return answer(200, goal.count === 1 ? 'The picture is in its place.' : `All ${goal.count} are in their place.`);
  } catch (err) {
    // (Another fault may have come after the save: then the files stay.)
    if (!(err instanceof ToolError)) throw err;
    // Nothing points to them: the night takes them away.
    await db.prepare('UPDATE agent_uploads SET done_at = NULL, until = 0 WHERE id = ?').bind(id).run();
    return answer(409, 'They could not be put there: the canvas was locked, deleted or closed to agents meanwhile.');
  }
}

/** Every night: old addresses go, with the pictures that never got a place. */
export async function clearUploads(db: D1, media: R2): Promise<void> {
  const before = Date.now() - 24 * 3_600_000;
  const rows = (await db.prepare('SELECT got FROM agent_uploads WHERE until < ? AND done_at IS NULL').bind(before).all<{ got: string }>()).results;
  const keys = rows.flatMap((r) => Object.values(JSON.parse(r.got) as Record<string, Sent | number>)).flatMap((s) => (typeof s === 'object' ? ['', '-m', '-s'].map((end) => `img/${s.asset}${end}`) : []));
  for (let i = 0; i < keys.length; i += 900) await media.delete(keys.slice(i, i + 900));
  await db.prepare('DELETE FROM agent_uploads WHERE until < ?').bind(before).run();
}
