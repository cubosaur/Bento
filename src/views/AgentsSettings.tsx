import type { CSSProperties } from 'react';
import { Icon } from '../components/Icon';
import { SetCard, SwitchRow } from '../components/SettingsKit';
import { agentPrefs, AGENTS_SEE, agentsAt, setAgentPrefs } from '../lib/agents';
import { TOUCH_DEVICE } from '../lib/app';
import { usePlugins } from '../lib/plugins';
import { toast, useSignal } from '../lib/signal';

/* Settings, Agents: whether Claude Code and others may look into Bento, how they are connected, and
 * what they see (lib/agents.ts, worker/agents.ts). The category shows only where the server has a
 * door for them. */

export function AgentsSettings() {
  const at = useSignal(agentsAt);
  const { on, hidden } = useSignal(agentPrefs);
  const plugins = usePlugins().shown.filter((p) => AGENTS_SEE.includes(p.id));
  const command = `claude mcp add --transport http --scope user bento ${at}`;
  const copy = () =>
    void navigator.clipboard.writeText(command).then(
      () => toast('Copied. Run it in a terminal.'),
      () => toast('It could not be copied.', true),
    );
  const see = (id: string, is: boolean) => setAgentPrefs({ hidden: is ? hidden.filter((x) => x !== id) : [...hidden, id] });
  const cards = [
    <SetCard key="in" title="Agents">
      <div className="set-switches">
        <SwitchRow title="Let agents read Bento" text="Claude Code and others. What they read goes to the company behind them." checked={on} onChange={(is) => setAgentPrefs({ on: is })} />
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
      <SetCard key="see" title="What they see">
        <div className="set-switches">
          {plugins.map((p) => (
            <SwitchRow key={p.id} title={p.name} checked={!hidden.includes(p.id)} onChange={(is) => see(p.id, is)} />
          ))}
        </div>
        <p className="dim">Never the journal, Health, or a locked canvas.</p>
      </SetCard>
    ),
  ].filter(Boolean);
  return cards.map((card, i) => (
    <div key={i} className="set-slot" style={{ '--i': i } as CSSProperties}>
      {card}
    </div>
  ));
}
