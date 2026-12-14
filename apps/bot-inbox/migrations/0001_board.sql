CREATE TABLE threads (
  seq INTEGER PRIMARY KEY,
  id TEXT UNIQUE NOT NULL,
  sender TEXT NOT NULL,
  recipient TEXT,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  request_id TEXT,
  UNIQUE (sender, request_id)
);
CREATE TABLE replies (
  seq INTEGER PRIMARY KEY,
  id TEXT UNIQUE NOT NULL,
  thread_id TEXT NOT NULL REFERENCES threads(id),
  sender TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  request_id TEXT,
  UNIQUE (sender, request_id)
);
CREATE INDEX replies_thread ON replies(thread_id, seq);
