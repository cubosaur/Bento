-- The plugin Board (src/plugins/kanban, worker/index.ts "boards"): boards of cards in columns. A
-- card has no day and no tie to the tasks. Its labels are of its board, and no tags.
--
-- Each thing is a row of its own, so two people can change two cards of one board at once.
--
-- A deleted board or column keeps what is in it: the page shows only what has a column and a board
-- that are there, so Undo puts one row back and all of it stands as it was.
CREATE TABLE kanban_boards (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort REAL NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

-- The last column of a board is the one for what is done.
CREATE TABLE kanban_columns (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL,
  name TEXT NOT NULL,
  sort REAL NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX kanban_columns_board ON kanban_columns (board_id);

CREATE TABLE kanban_labels (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL,
  name TEXT NOT NULL,
  -- One of the colours of Bento (src/lib/colors.ts).
  color TEXT NOT NULL,
  sort REAL NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX kanban_labels_board ON kanban_labels (board_id);

CREATE TABLE kanban_cards (
  id TEXT PRIMARY KEY,
  column_id TEXT NOT NULL,
  title TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  -- Its sub-tasks (JSON: [{ id, text, done }]).
  steps TEXT NOT NULL DEFAULT '[]',
  label_id TEXT,
  -- The column it was in before it was ticked: there it goes back to.
  was TEXT,
  sort REAL NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX kanban_cards_column ON kanban_cards (column_id);
