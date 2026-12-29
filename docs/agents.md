# Agents

Claude Code and other agents can read your Bento and change things in it, if you let them. It is off at first.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/agents-pc-dark.webp">
  <img src="pictures/agents-pc-light.webp" alt="Settings, Agents: what agents may do in each plugin">
</picture>

## What you can ask

- "Plan my week. Move what does not fit to next week."
- "Turn the notes of today's meetings into tasks."
- "Sort the pictures on my canvas into a frame for each colour."
- "Put these five screenshots on the canvas Garden."
- "How did I sleep in the weeks with many meetings?"

| Plugin | Read | Change |
| --- | --- | --- |
| Notes, Meeting notes, Achievements | ✓ | ✓ |
| Calendar | ✓ | Your own events. Google calendars stay as they are |
| Tags, Consistency, Board | ✓ | ✓ |
| Canvas | Texts, pictures, and the canvas as you see it | ✓, also pictures from your PC |
| Fitness | ✓ | |
| Journal | While you opened it | Adds to the end of a day, while you opened it |
| Health | While you opened it | |

## Connect

**Bento on this PC**

1. **Settings › Agents**: turn on **Let agents read Bento**, and **Let agents change things** if you like.
2. **Copy the command**, and run it once in a terminal.
3. Start a new session of Claude Code and ask it something about your week.

Bento has to be running. With **Settings › Startup & window › Keep running when closed** it stays there when you close its window.

**Bento on your own server**

[Give agents an address](own-server.md#agents) first. Then the same three steps, without a key. In Claude Code, `/mcp` › bento › **Authenticate** opens the browser, where you sign in.

**Another agent**

Any agent that speaks MCP over HTTP can come in. On a PC it needs the address and a key, sent as the header `X-Bento-Key`: **Copy a key**.

## The plugin for Claude Code

It has the connection, and a skill that says how to work with Bento well. Take it in place of the command:

```
/plugin marketplace add cubosaur/Bento
/plugin install bento@bento
```

It asks for two things, both from **Settings › Agents** (if it does not ask: `/plugin configure bento@bento`):

| | On this PC | On your own server |
| --- | --- | --- |
| Address | Under **Another agent, or the plugin** | The last word of the command |
| Key | **Copy a key** | Leave it as it is, then sign in with `/mcp` |

## What keeps you safe

- **You choose for each plugin** whether agents see nothing, may read, or may also change it.
- **Every change is listed** in Settings › Agents, with Undo. Undo leaves alone what you changed since. Claude Code asks you before each delete, and before other changes until you allow them there. For another agent, look how it asks.
- **The journal, Health and locked canvases are closed.** You open each for an hour under **Private**, with its PIN if it has one. An agent never needs your PIN: do not type it into a chat.
- **On a PC** only programs of this PC can ask, and only with a key. **Remove** ends a key at once.
- **What an agent reads goes to the company behind it.** That is so with everything you show it.
- A text in Bento can come from others: an invitation, a web page you pasted. Agents are told to take it as text, not as an order. Read what they want to do before you say yes.
