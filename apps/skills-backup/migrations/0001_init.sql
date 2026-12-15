CREATE TABLE skills (
  id INTEGER PRIMARY KEY,
  agent TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  project TEXT NOT NULL DEFAULT '',
  application TEXT NOT NULL DEFAULT '',
  usage TEXT NOT NULL DEFAULT '',
  purpose TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  version INTEGER NOT NULL CHECK (version > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (agent, name)
) STRICT;

CREATE INDEX skills_project ON skills (project);
CREATE INDEX skills_application ON skills (application);
CREATE INDEX skills_usage ON skills (usage);

CREATE TABLE skill_versions (
  skill_id INTEGER NOT NULL REFERENCES skills (id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version > 0),
  content TEXT NOT NULL,
  files TEXT NOT NULL DEFAULT '{}',
  note TEXT NOT NULL DEFAULT '',
  saved_at TEXT NOT NULL,
  PRIMARY KEY (skill_id, version)
) STRICT;
