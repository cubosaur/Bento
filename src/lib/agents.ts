import { bootSignal } from './boot';
import { hasKept, syncedFields } from './prefs';
import { Signal } from './signal';

/* Agents (Claude Code and others) can look into Bento when the person lets them: worker/agents.ts.
 * This is what the person says of it (Settings, Agents), one for all devices. */

export interface AgentPrefs {
  on: boolean;
  /** The plugins agents do not see. */
  hidden: string[];
  /** The time zone of the person: the server has no clock of theirs, and an agent wants to know
   *  what is today and when a meeting is. */
  zone: string;
}

/** The plugins agents can see something of (worker/agents.ts: SEEN). */
export const AGENTS_SEE = ['notes', 'calendar', 'meetings', 'achievements', 'tags', 'canvas', 'consistency', 'fitness'];

const KEY = 'bento.agents';
const tidy = (kept: Partial<AgentPrefs>): AgentPrefs => ({
  on: kept.on === true,
  hidden: Array.isArray(kept.hidden) ? AGENTS_SEE.filter((id) => kept.hidden!.includes(id)) : [],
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
