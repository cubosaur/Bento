import { ApiError, call } from './api';
import { bootAgain, bootSignal } from './boot';
import { doorKeys } from './doors';
import { hosting } from './hosting';
import type { PinAnswer } from './pinLock';
import { hasKept, syncedFields } from './prefs';
import { Signal, toast } from './signal';

/* Agents (Claude Code and others) can look into Bento, and change things in it, when the person lets
 * them: worker/agents.ts. Here is what the person says of it (Settings, Agents), one for all devices;
 * and an open page hears when an agent changed something, shows it, and offers Undo. */

export interface AgentPrefs {
  on: boolean;
  /** The plugins agents do not see. */
  hidden: string[];
  /** They may also change things; not those of the plugins in `readonly`. */
  change: boolean;
  readonly: string[];
  /** The time zone of the person: the server has no clock of theirs, and an agent wants to know
   *  what is today and when a meeting is. */
  zone: string;
}

/** The plugins agents can see something of, and change something of (worker/agents.ts: SEEN,
 *  CHANGED). */
export const AGENTS_SEE = ['notes', 'calendar', 'meetings', 'achievements', 'tags', 'canvas', 'kanban', 'consistency', 'fitness'];
export const AGENTS_CHANGE = ['notes', 'calendar', 'meetings', 'achievements', 'tags', 'canvas', 'kanban', 'consistency'];

const KEY = 'bento.agents';
const listOf = (all: string[], v: unknown) => (Array.isArray(v) ? all.filter((id) => v.includes(id)) : []);
const tidy = (kept: Partial<AgentPrefs>): AgentPrefs => ({
  on: kept.on === true,
  hidden: listOf(AGENTS_SEE, kept.hidden),
  change: kept.change === true,
  readonly: listOf(AGENTS_CHANGE, kept.readonly),
  zone: typeof kept.zone === 'string' ? kept.zone.slice(0, 60) : '',
});

function read(): AgentPrefs {
  try {
    return tidy((JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<AgentPrefs> | null) ?? {});
  } catch {
    return tidy({});
  }
}

export const agentPrefs = new Signal<AgentPrefs>(read());
/** The address agents are told; empty: this Bento has no door for them; "pc": it is on a PC, and the
 *  Windows app has the door (lib/hosting.ts). */
export const agentsAt = new Signal('');

function keep(change: Partial<AgentPrefs>): void {
  agentPrefs.set(tidy({ ...agentPrefs.value, ...change }));
  try {
    localStorage.setItem(KEY, JSON.stringify(agentPrefs.value));
  } catch {
    /* no storage: it holds until the page is closed */
  }
}

const shareFields = syncedFields<AgentPrefs>('agents', agentPrefs, keep, tidy, () => hasKept(KEY));

export function setAgentPrefs(change: Partial<AgentPrefs>): void {
  keep(change);
  shareFields(change);
}

/** While agents are let in the server knows where the person is: told when it is another zone. */
function tellZone(): void {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (agentsAt.value && agentPrefs.value.on && zone && zone !== agentPrefs.value.zone) setAgentPrefs({ zone });
}
// (A moment later: at a start the settings of the server come one after the other.)
let timer = 0;
const soon = () => {
  window.clearTimeout(timer);
  timer = window.setTimeout(tellZone, 1500);
};
agentPrefs.subscribe(soon);
agentsAt.subscribe(soon);

bootSignal('agents', agentsAt);

// On a PC the app opens its door for agents while they are let in, and closes it else.
function tellApp(): void {
  if (agentsAt.value === 'pc') void hosting?.agentsOn?.(agentPrefs.value.on);
}
agentPrefs.subscribe(tellApp);
agentsAt.subscribe(tellApp);

// ---------- what they changed ----------

/** One time an agent changed something (worker/agentWrite.ts). */
export interface AgentChange {
  id: string;
  at: string;
  agent: string;
  /** A line for each thing. */
  what: string;
  undone: boolean;
}

/** Counts up when an agent changed something, or a change was taken back: the list in Settings. */
export const agentNews = new Signal(0);

const readers = new Set<() => void>();
/** What agents can change is read again by who shows it. */
export const onAgentChange = (fn: () => void): (() => void) => {
  readers.add(fn);
  return () => void readers.delete(fn);
};
function readAll(): void {
  void bootAgain(true);
  for (const fn of readers) fn();
  agentNews.set(agentNews.value + 1);
}

/** How often an open page asks whether an agent changed something. */
const LOOK_MS = 10_000;
/** When the last change was, as this page knows it (null: not asked yet; the first question then
 *  has a sign that is after every time). */
let seen: string | null = null;
let looking = false;

async function look(): Promise<void> {
  const { on, change } = agentPrefs.value;
  if (looking || !agentsAt.value || !on || !change || document.visibilityState !== 'visible') return;
  looking = true;
  try {
    const { at, changes } = await call<{ at: string; changes: AgentChange[] }>(`/api/agents?news=${seen ?? '~'}`, { headers: doorKeys() });
    const before = seen;
    seen = at;
    // (The first answer: the page has just read everything.)
    if (before === null || at === before) return;
    readAll();
    if (!changes.length) return;
    const [last] = changes;
    const lines = changes.flatMap((c) => c.what.split('\n'));
    // (Undo is for one time an agent changed something: several are in Settings, Agents.)
    toast(`${last.agent}: ${lines.length === 1 ? lines[0] : `${lines.length} changes`}`, false, { kind: 'agent', icon: 'agents', ms: 12_000, action: changes.length === 1 ? { label: 'Undo', run: () => void undoAgentChange(last.id) } : undefined });
  } catch (err) {
    // (No connection: the save dot says so, and the next look asks again.)
    if (!(err instanceof ApiError)) throw err;
  } finally {
    looking = false;
  }
}
window.setInterval(() => void look(), LOOK_MS);
window.addEventListener('focus', () => void look());
document.addEventListener('visibilitychange', () => void look());

export const agentChanges = async (): Promise<AgentChange[]> => (await call<{ changes: AgentChange[] }>('/api/agents', { headers: doorKeys() })).changes;

/** Take a change of an agent back. What the person changed since stays. */
export async function undoAgentChange(id: string): Promise<void> {
  try {
    const { left, change } = await call<{ left: string[]; change: AgentChange }>('/api/agents/undo', { method: 'POST', body: JSON.stringify({ id }), headers: doorKeys() });
    if (!change.undone) return void toast('It is locked: open it with its PIN first.', true);
    toast(left.length ? `Undone. Changed since, so it stays: ${left.join(', ')}.` : 'Undone.', false, { kind: 'agent' });
    readAll();
    void look();
  } catch (err) {
    toast(`That could not be undone: ${err instanceof ApiError ? err.message : 'no connection'}.`, true);
  }
}

// ---------- what is private ----------

/** The journal, Health and the locked canvases are closed to agents until the person opens one of them,
 *  for an hour (worker/index.ts, "agentDoors"). */
export type Private = 'journal' | 'cycle' | 'canvas';
export interface Doors {
  /** Until when each is open (ms); 0: closed. */
  until: Record<Private, number>;
  /** It has a PIN: opening asks for it. */
  pins: Record<Private, boolean>;
  lockedCanvases: number;
}
type Said = { until: Doors['until']; now: number };
/** In the time of this device: its clock may be another one than the server's. */
const here = <T extends Said>(out: T): T => ({ ...out, until: Object.fromEntries(Object.entries(out.until).map(([k, t]) => [k, t && t - out.now + Date.now()])) as Doors['until'] });
export const agentDoors = async (): Promise<Doors> => here(await call<Doors & Said>('/api/agents/doors'));

/** Opens one of them for an hour, or closes it. */
export async function setAgentDoor(what: Private, open: boolean, pin?: string): Promise<{ until: Doors['until'] } | (PinAnswer & { ok: false })> {
  try {
    return here(await call<Said>('/api/agents/doors', { method: 'POST', body: JSON.stringify({ what, open, pin }) }));
  } catch (err) {
    if (err instanceof ApiError && (err.status === 401 || err.status === 429)) {
      const said = (err.body ?? {}) as { left?: number; wait?: number };
      return { ok: false, left: Number(said.left) || 0, wait: Number(said.wait) || 0 };
    }
    return { ok: false, left: -1, wait: 0, text: err instanceof ApiError && err.status ? err.message : 'Bento cannot be reached.' };
  }
}
