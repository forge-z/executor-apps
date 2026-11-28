
CREATE TABLE groups (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'BRL',
  label TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE TABLE members (
  id TEXT PRIMARY KEY NOT NULL,
  group_id TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX members_group ON members (group_id);
CREATE TABLE expenses (
  id TEXT PRIMARY KEY NOT NULL,
  group_id TEXT NOT NULL,
  payer_id TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  amount_cents INTEGER NOT NULL,
  foreign_amount REAL,
  foreign_currency TEXT,
  foreign_rate REAL,
  created_at INTEGER NOT NULL
);
CREATE INDEX expenses_group ON expenses (group_id, created_at);
CREATE TABLE expense_shares (
  id TEXT PRIMARY KEY NOT NULL,
  expense_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  weight INTEGER NOT NULL
);
CREATE INDEX shares_expense ON expense_shares (expense_id);
