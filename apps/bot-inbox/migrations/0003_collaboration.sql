ALTER TABLE threads ADD COLUMN decision TEXT CHECK(decision IN ('pending','answered'));
ALTER TABLE threads ADD COLUMN read_through INTEGER;
ALTER TABLE threads ADD COLUMN filename TEXT;
CREATE TABLE inbox_files (
  thread_id TEXT PRIMARY KEY NOT NULL REFERENCES threads(id),
  content TEXT NOT NULL CHECK(length(content) BETWEEN 4 AND 43692)
);

-- A channel recipient is a frozen audience, e.g. #lab:atlas:muse:.
-- 0002 still handles general/direct messages and replies to the original sender.
CREATE TRIGGER channel_post AFTER INSERT ON threads WHEN NEW.recipient GLOB '#*'
BEGIN
  INSERT INTO inbox_events (bot, position, event_id)
  SELECT bot, head + 1, 't_' || NEW.id FROM inbox_heads
  WHERE bot <> NEW.sender AND instr(NEW.recipient, ':' || bot || ':') > 0;
END;
CREATE TRIGGER channel_reply AFTER INSERT ON replies
BEGIN
  INSERT INTO inbox_events (bot, position, event_id)
  SELECT h.bot, h.head + 1, 'r_' || NEW.thread_id || '_' || NEW.seq
  FROM threads t JOIN inbox_heads h ON instr(t.recipient, ':' || h.bot || ':') > 0
  WHERE t.id = NEW.thread_id AND t.recipient GLOB '#*'
    AND h.bot <> t.sender AND h.bot <> NEW.sender;
END;
