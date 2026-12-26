import { useEffect, useState, type CSSProperties } from 'react';
import { Icon } from '../components/Icon';
import { Choice, OptionRow, SetCard, SwitchRow } from '../components/SettingsKit';
import { agentChanges, agentNews, agentPrefs, AGENTS_CHANGE, AGENTS_SEE, agentsAt, setAgentPrefs, undoAgentChange, type AgentChange } from '../lib/agents';
import { TOUCH_DEVICE } from '../lib/app';
import { usePlugins } from '../lib/plugins';
import { toast, useSignal } from '../lib/signal';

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
    on && !TOUCH_DEVICE && (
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
        <p className="dim">Never the journal, Health, or a locked canvas.</p>
      </SetCard>
    ),
    <Changes key="changes" />,
  ].filter(Boolean);
  return cards.map((card, i) => (
    <div key={i} className="set-slot" style={{ '--i': i } as CSSProperties}>
      {card}
    </div>
  ));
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
  const [list, setList] = useState<AgentChange[]>([]);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    void agentChanges().then((l) => !gone && setList(l), () => undefined);
    return () => {
      gone = true;
    };
  }, [news]);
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
