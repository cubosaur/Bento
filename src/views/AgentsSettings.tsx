import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Icon } from '../components/Icon';
import { Dialog } from '../components/Panels';
import { PinBox } from '../components/PinLock';
import { Choice, OptionRow, SetCard, SwitchRow } from '../components/SettingsKit';
import { agentChanges, agentDoors, agentNews, agentPrefs, AGENTS_CHANGE, AGENTS_SEE, agentsAt, setAgentDoor, setAgentPrefs, undoAgentChange, type AgentChange, type Doors, type Private } from '../lib/agents';
import { TOUCH_DEVICE } from '../lib/app';
import { doorsMoved } from '../lib/doors';
import { hosting, type HostAgents } from '../lib/hosting';
import { usePlugins } from '../lib/plugins';
import { Signal, toast, useSignal } from '../lib/signal';

/* Settings, Agents: whether Claude Code and others may look into Bento and change things, how they
 * are connected, what they see, and what they changed (lib/agents.ts, worker/agents.ts). The
 * category shows only where the server has a door for them. */

type Right = 'off' | 'read' | 'change';

export function AgentsSettings() {
  const at = useSignal(agentsAt);
  const { on, hidden, change, readonly } = useSignal(agentPrefs);
  const plugins = usePlugins().shown.filter((p) => AGENTS_SEE.includes(p.id));
  const command = `claude mcp add --transport http --scope user bento ${at}`;
  const copy = () =>
    void navigator.clipboard.writeText(command).then(
      () => toast('Copied. Run it in a terminal.'),
      () => toast('It could not be copied.', true),
    );
  const without = (list: string[], id: string, is: boolean) => (is ? [...list.filter((x) => x !== id), id] : list.filter((x) => x !== id));
  const right = (id: string): Right => (hidden.includes(id) ? 'off' : change && AGENTS_CHANGE.includes(id) && !readonly.includes(id) ? 'change' : 'read');
  const setRight = (id: string, to: Right) => setAgentPrefs({ hidden: without(hidden, id, to === 'off'), ...(to === 'off' || !change ? {} : { readonly: without(readonly, id, to === 'read') }) });
  const cards = [
    <SetCard key="in" title="Agents">
      <div className="set-switches">
        <SwitchRow title="Let agents read Bento" text="Claude Code and others. What they read goes to the company behind them." checked={on} onChange={(is) => setAgentPrefs({ on: is })} />
        {on && <SwitchRow title="Let agents change things" text="You see each change here, with Undo." checked={change} onChange={(is) => setAgentPrefs({ change: is })} />}
      </div>
    </SetCard>,
    // (A command is for a PC.)
    on && at === 'pc' && <OnThisPc key="pc" />,
    on && at !== 'pc' && !TOUCH_DEVICE && (
      <SetCard key="connect" title="Connect">
        <div className="set-row">
          <span className="set-text">
            <b>Claude Code</b>
            <code className="set-code selectable">{command}</code>
          </span>
          <span className="set-actions">
            <button className="btn" onClick={copy}>
              <Icon name="copy" size={15} />
              Copy
            </button>
          </span>
        </div>
      </SetCard>
    ),
    on && (
      <SetCard key="see" title={change ? 'What they may do' : 'What they see'}>
        <div className="set-switches">
          {plugins.map((p) =>
            change ? (
              <OptionRow key={p.id} title={p.name} className="agent-right">
                <Choice<Right>
                  label={p.name}
                  value={right(p.id)}
                  options={[{ id: 'off', label: 'Nothing' }, { id: 'read', label: 'Read' }, ...(AGENTS_CHANGE.includes(p.id) ? [{ id: 'change' as const, label: 'Change' }] : [])]}
                  onChange={(to) => setRight(p.id, to)}
                />
              </OptionRow>
            ) : (
              <SwitchRow key={p.id} title={p.name} checked={!hidden.includes(p.id)} onChange={(is) => setRight(p.id, is ? 'read' : 'off')} />
            ),
          )}
        </div>
      </SetCard>
    ),
    on && <PrivateThings key="private" />,
    <Changes key="changes" />,
  ].filter(Boolean);
  return cards.map((card, i) => (
    <div key={i} className="set-slot" style={{ '--i': i } as CSSProperties}>
      {card}
    </div>
  ));
}

/** A Bento on this PC: its address for agents, a key for each of them, and who has one. */
function OnThisPc() {
  const [is, setIs] = useState<HostAgents | null>(null);
  const read = () => void hosting?.agents?.().then(setIs, () => undefined);
  useEffect(() => {
    read();
    // (The door opens a moment after the switch; and an agent may ask for the first time.)
    const soon = window.setTimeout(read, 600);
    const timer = window.setInterval(read, 5000);
    return () => {
      window.clearTimeout(soon);
      window.clearInterval(timer);
    };
  }, []);
  // (Another device that uses this PC: the PC has the keys.)
  if (!hosting?.agentKey || !is?.here) return null;
  const copy = async (text: (key: string) => string, said: string) => {
    try {
      await navigator.clipboard.writeText(text(await hosting!.agentKey!()));
      read();
      toast(said);
    } catch {
      toast('It could not be copied.', true);
    }
  };
  const { address } = is;
  return (
    <SetCard title="Connect">
      <div className="set-switches">
        {address ? (
          <>
            <div className="set-row">
              <span className="set-text">
                <b>Claude Code</b>
                <span className="dim">Copy the command and run it once in a terminal. It has a key in it: only for this PC.</span>
              </span>
              <span className="set-actions">
                <button className="btn" onClick={() => void copy((key) => `claude mcp add --transport http --scope user bento ${address} --header "X-Bento-Key: ${key}"`, 'Copied. Run it in a terminal.')}>
                  <Icon name="copy" size={15} />
                  Copy the command
                </button>
              </span>
            </div>
            <div className="set-row">
              <span className="set-text">
                <b>Another agent, or the plugin</b>
                <code className="set-code selectable">{address}</code>
              </span>
              <span className="set-actions">
                <button className="btn" onClick={() => void copy((key) => key, 'The key is copied.')}>
                  <Icon name="copy" size={15} />
                  Copy a key
                </button>
              </span>
            </div>
          </>
        ) : (
          <p className="dim">{is.trouble ? `Agents cannot reach Bento: ${is.trouble}.` : 'A moment…'}</p>
        )}
        {is.keys.map((k) => (
          <div key={k.id} className="set-row">
            <span className="set-text">
              <b>{k.name || 'A new key'}</b>
              <span className="dim">{k.seen ? `Last used ${when(new Date(k.seen).toISOString())}` : 'Not used yet'}</span>
            </span>
            <span className="set-actions">
              <button className="btn" onClick={() => void hosting!.agentRemove!(k.id).then(read)}>
                Remove
              </button>
            </span>
          </div>
        ))}
      </div>
    </SetCard>
  );
}

const PRIVATE: { id: Private; plugin: string; name: string }[] = [
  { id: 'journal', plugin: 'journal', name: 'Journal' },
  { id: 'cycle', plugin: 'cycle', name: 'Health' },
  { id: 'canvas', plugin: 'canvas', name: 'Locked canvases' },
];

/** The journal, Health and the locked canvases: closed to agents, and open for an hour when the person
 *  says so, with the PIN where there is one. */
function PrivateThings() {
  const shown = usePlugins().shown;
  const [doors, setDoors] = useState<Doors | null>(null);
  const [asks, setAsks] = useState<Private | null>(null);
  const [now, setNow] = useState(Date.now());
  /** Counts the answers that were taken: one that was asked for before the last is old. */
  const turn = useRef(0);
  const wait = useMemo(() => ({ state: new Signal<{ until: number }>({ until: 0 }) }), []);
  useEffect(() => {
    let gone = false;
    const read = () => {
      const asked = turn.current;
      void agentDoors().then((d) => !gone && asked === turn.current && (setDoors(d), setNow(Date.now())), () => undefined);
    };
    read();
    // (Another device may open or close one; and an hour ends.)
    const timer = window.setInterval(read, 20_000);
    return () => {
      gone = true;
      window.clearInterval(timer);
    };
  }, []);
  if (!doors) return null;
  const list = PRIVATE.filter((p) => shown.some((x) => x.id === p.plugin) && (p.id !== 'canvas' || doors.lockedCanvases));
  if (!list.length) return null;

  const set = async (what: Private, open: boolean, pin?: string) => {
    turn.current++;
    const out = await setAgentDoor(what, open, pin);
    turn.current++;
    if ('until' in out) {
      setDoors({ ...doors, until: out.until });
      setNow(Date.now());
      setAsks(null);
      return { ok: true as const };
    }
    if (out.wait) wait.state.set({ until: Date.now() + out.wait * 1000 });
    if (out.left < 0 && out.text) toast(out.text, true);
    return out;
  };
  return (
    <SetCard title="Private">
      <div className="set-switches">
        {list.map((p) => {
          const until = doors.until[p.id];
          const open = until > now;
          return (
            <div key={p.id} className="set-row">
              <span className="set-text">
                <b>{p.name}</b>
                <span className="dim">{open ? `Open to agents until ${new Date(until).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : 'Closed to agents'}</span>
              </span>
              <span className="set-actions">
                <button className="btn" onClick={() => (open ? void set(p.id, false) : doors.pins[p.id] ? setAsks(p.id) : void set(p.id, true))}>
                  <Icon name={open ? 'lock' : 'unlock'} size={15} />
                  {open ? 'Close now' : 'Open for an hour'}
                </button>
              </span>
            </div>
          );
        })}
      </div>
      {asks && (
        <Dialog title={`PIN of ${asks === 'canvas' ? 'Canvas' : asks === 'cycle' ? 'Health' : 'the journal'}`} onClose={() => setAsks(null)}>
          <div className="pin-dialog">
            <PinBox lock={wait} onPin={(pin) => set(asks, true, pin)} />
          </div>
        </Dialog>
      )}
    </SetCard>
  );
}

/** "today 14:05", "26 December 14:05". */
function when(iso: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${d.toDateString() === new Date().toDateString() ? 'Today' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })} ${time}`;
}

/** How many show at first. */
const FEW = 8;

/** What agents changed, the last first (nothing while there is none). */
function Changes() {
  const news = useSignal(agentNews);
  // (What was done behind a lock shows only while that is open.)
  const moved = useSignal(doorsMoved);
  const [list, setList] = useState<AgentChange[]>([]);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    void agentChanges().then((l) => !gone && setList(l), () => undefined);
    return () => {
      gone = true;
    };
  }, [news, moved]);
  if (!list.length) return null;
  const undo = (id: string) => {
    setBusy(id);
    void undoAgentChange(id).finally(() => setBusy(null));
  };
  return (
    <SetCard title="What they changed">
      <div className="agent-changes">
        {(all ? list : list.slice(0, FEW)).map((c) => (
          <div key={c.id} className={`set-row agent-change${c.undone ? ' undone' : ''}`}>
            <span className="set-text">
              {c.what.split('\n').map((l, i) => (
                <span key={i}>{l}</span>
              ))}
              <span className="dim">
                {when(c.at)} · {c.agent}
                {c.undone ? ' · Undone' : ''}
              </span>
            </span>
            <span className="set-actions">
              {!c.undone && (
                <button className="btn" disabled={busy !== null} onClick={() => undo(c.id)}>
                  <Icon name="undo" size={15} />
                  Undo
                </button>
              )}
            </span>
          </div>
        ))}
      </div>
      {!all && list.length > FEW && (
        <button className="btn" onClick={() => setAll(true)}>
          Show all
        </button>
      )}
    </SetCard>
  );
}
