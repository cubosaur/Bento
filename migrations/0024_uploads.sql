-- One-time addresses to which an agent sends pictures for a canvas (worker/upload.ts). A row is of use
-- for some minutes, and goes a day later.
CREATE TABLE agent_uploads (
  -- The SHA-256 of the secret in the address: who reads this table cannot send anything.
  id TEXT PRIMARY KEY,
  agent TEXT NOT NULL,
  -- Where the pictures go, and how many there will be (JSON).
  goal TEXT NOT NULL,
  -- What came, by its number (JSON): when it began (ms), then { asset, w, h }.
  got TEXT NOT NULL DEFAULT '{}',
  -- Until when it can be used (ms).
  until INTEGER NOT NULL,
  -- All came, and are being put on the canvas.
  done_at TEXT
);
