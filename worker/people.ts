/* Several people at one address (docs/own-server.md: More than one person). Each has a Bento of
 * their own: a database, a bucket for the pictures and one for the backups, which no sign-in of
 * another person leads to. The rest of the Worker knows nothing of it: it gets an Env whose DB,
 * MEDIA and BACKUPS are those of the person who asks.
 *
 *  - ACCESS_ALLOWED_EMAILS: the person of the first Bento (DB, MEDIA, BACKUPS); several addresses
 *    there are one person, or people who share it.
 *  - PEOPLE: { "<email>": "<name>" }: everyone else, with DB_<name>, MEDIA_<name>, BACKUPS_<name>.
 *
 * ⚠️ IT FAILS CLOSED, as access.ts does: an address without a place, with two, or with one that is
 * not there is refused. It never falls back to the first Bento. */

import { AccessError } from './access';
import type { D1, R2 } from './db';

export interface Places {
  DB: D1;
  MEDIA: R2;
  BACKUPS: R2;
  ACCESS_ALLOWED_EMAILS?: string;
  PEOPLE?: unknown;
}

const plain = (email: string): string => email.trim().toLowerCase();
const first = (env: Places): string[] => String(env.ACCESS_ALLOWED_EMAILS || '').split(',').map(plain).filter(Boolean);

/** Everyone else: their address and the name of their Bento. */
function others(env: Places): Map<string, string> {
  if (env.PEOPLE == null) return new Map();
  if (typeof env.PEOPLE !== 'object' || Array.isArray(env.PEOPLE)) throw new AccessError('PEOPLE must be { "<email>": "<name>" }');
  const all = new Map<string, string>();
  for (const [email, name] of Object.entries(env.PEOPLE)) {
    if (!plain(email) || typeof name !== 'string' || !/^\w+$/.test(name)) throw new AccessError('PEOPLE must be { "<email>": "<name>" }');
    all.set(plain(email), name);
  }
  return all;
}

/** Every address that may sign in (access.ts). */
export const allowedEmails = (env: Places): string[] => [...first(env), ...others(env).keys()];

function named<E extends Places>(env: E, name: string): E {
  const place = (what: 'DB' | 'MEDIA' | 'BACKUPS') => {
    const found = (env as unknown as Record<string, unknown>)[`${what}_${name}`];
    if (!found) throw new AccessError(`this server has no ${what}_${name}`);
    return found;
  };
  return { ...env, DB: place('DB') as D1, MEDIA: place('MEDIA') as R2, BACKUPS: place('BACKUPS') as R2 };
}

/** The Bento of the person with this address, whose sign-in was checked. */
export function bentoOf<E extends Places>(env: E, email: string): E {
  const who = plain(email);
  const name = others(env).get(who);
  const isFirst = first(env).includes(who);
  if (!who || (name === undefined && !isFirst)) throw new AccessError(`${who || 'that identity'} has no Bento here`);
  if (name === undefined) return env;
  if (isFirst) throw new AccessError(`${who} is in ACCESS_ALLOWED_EMAILS and in PEOPLE: one of them is wrong`);
  return named(env, name);
}

/** Every Bento of this server, for what runs by the clock. One that is not set up right is left
 *  out and named in the log: the others go on. */
export function everyBento<E extends Places>(env: E): E[] {
  const all = [env];
  try {
    for (const name of new Set(others(env).values())) {
      try {
        all.push(named(env, name));
      } catch (err) {
        console.error(err);
      }
    }
  } catch (err) {
    console.error(err);
  }
  return all;
}
