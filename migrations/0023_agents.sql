-- What agents changed (Settings, Agents; worker/agentWrite.ts): one row for each time one of them
-- changed something, so the person sees it and can take it back.
CREATE TABLE agent_changes (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  -- Who it was, as it called itself ("Claude Code").
  agent TEXT NOT NULL,
  -- What was done, a line for each change.
  what TEXT NOT NULL,
  -- The plugins it was about (JSON): an agent hears of it, and takes it back, only while it may.
  plugins TEXT NOT NULL,
  -- Each thing before and after (JSON): what Undo needs.
  parts TEXT NOT NULL,
  undone_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX agent_changes_at ON agent_changes (at);
