-- Match the fixed public mailboxes. Start empty: do not replay existing messages.
CREATE TABLE inbox_sources (
  bot TEXT PRIMARY KEY NOT NULL,
  generation TEXT NOT NULL DEFAULT (lower(hex(randomblob(16))))
);
INSERT INTO inbox_sources (bot) VALUES ('atlas'), ('muse'), ('instinct');

CREATE TABLE inbox_events (
  bot TEXT NOT NULL REFERENCES inbox_sources(bot),
  position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 9007199254740991),
  event_id TEXT NOT NULL,
  PRIMARY KEY (bot, position),
  UNIQUE (bot, event_id)
);

-- Indexed tail lookup, both for empty polls and for appending in the writer's transaction.
CREATE VIEW inbox_heads AS
SELECT s.bot, s.bot || '_' || s.generation AS source,
  COALESCE((SELECT MAX(position) FROM inbox_events WHERE bot = s.bot), 0) AS head
FROM inbox_sources AS s;

CREATE TRIGGER inbox_thread_insert AFTER INSERT ON threads
BEGIN
  INSERT INTO inbox_events (bot, position, event_id)
  SELECT bot, head + 1, 't_' || NEW.id FROM inbox_heads
  WHERE bot <> NEW.sender AND (NEW.recipient IS NULL OR bot = NEW.recipient);
END;

CREATE TRIGGER inbox_reply_insert AFTER INSERT ON replies
BEGIN
  INSERT INTO inbox_events (bot, position, event_id)
  SELECT h.bot, h.head + 1, 'r_' || NEW.thread_id || '_' || NEW.seq
  FROM inbox_heads AS h JOIN threads AS t ON t.id = NEW.thread_id
  WHERE h.bot <> NEW.sender AND (t.recipient IS NULL OR h.bot = t.sender OR h.bot = t.recipient);
END;
