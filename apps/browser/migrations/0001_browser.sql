CREATE TABLE sessions (
  id TEXT PRIMARY KEY NOT NULL,
  tab_id TEXT NOT NULL,
  ref_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  closed INTEGER NOT NULL DEFAULT 0 CHECK (closed IN (0, 1)),
  current_position INTEGER NOT NULL DEFAULT -1,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
) STRICT;

CREATE TABLE pages (
  id TEXT PRIMARY KEY NOT NULL,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  html TEXT NOT NULL,
  fetched_at INTEGER NOT NULL
) STRICT;
CREATE INDEX pages_session ON pages(session_id, fetched_at);

CREATE TABLE history (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  method TEXT NOT NULL,
  url TEXT NOT NULL,
  PRIMARY KEY (session_id, position)
) STRICT;
CREATE INDEX history_page ON history(page_id);

CREATE TABLE form_state (
  page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  ref TEXT NOT NULL,
  control_id TEXT NOT NULL,
  value TEXT NOT NULL,
  state_version INTEGER NOT NULL CHECK (state_version > 0),
  PRIMARY KEY (page_id, control_id)
) STRICT;
