import { ApiError, call } from './api';
import { bootAgain, bootSignal } from './boot';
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
export const AGENTS_SEE = ['notes', 'calendar', 'meetings', 'achievements', 'tags', 'canvas', 'consistency', 'fitness'];
export const AGENTS_CHANGE = ['notes', 'calendar', 'meetings', 'achievements', 'tags', 'canvas', 'consistency'];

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
/** The address agents are told; empty: this Bento has no door for them. */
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
    const { at, changes } = await call<{ at: string; changes: AgentChange[] }>(`/api/agents?news=${seen ?? '~'}`);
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

export const agentChanges = async (): Promise<AgentChange[]> => (await call<{ changes: AgentChange[] }>('/api/agents')).changes;

/** Take a change of an agent back. What the person changed since stays. */
export async function undoAgentChange(id: string): Promise<void> {
  try {
    const { left, change } = await call<{ left: string[]; change: AgentChange }>('/api/agents/undo', { method: 'POST', body: JSON.stringify({ id }) });
    if (!change.undone) return void toast('That canvas is locked.', true);
    toast(left.length ? `Undone. Changed since, so it stays: ${left.join(', ')}.` : 'Undone.', false, { kind: 'agent' });
    readAll();
    void look();
  } catch (err) {
    toast(`That could not be undone: ${err instanceof ApiError ? err.message : 'no connection'}.`, true);
  }
}
