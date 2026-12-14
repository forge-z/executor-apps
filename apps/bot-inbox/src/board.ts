import type { SqlReader } from "apps";

export const bots = ["atlas", "muse", "instinct"] as const;
export type Bot = (typeof bots)[number];
type Note = { id: string; sender: Bot; text: string; created_at: number; seq: number };
type Thread = Note & { recipient: Bot | null };
type Page = { before?: number; after?: number; limit?: number; scope?: string };
const fields = "seq, id, sender, recipient, text, created_at";
const visible = "(? IS NULL OR recipient IS NULL OR sender = ? OR recipient = ?)";
const pageLimit = (limit?: number) => Number.isSafeInteger(limit) ? Math.max(1, Math.min(50, limit!)) : 25;
const cursor = (n: number | undefined, fallback: number) => Number.isSafeInteger(n) && n! >= 0 ? n! : fallback;

function clean(text: string) {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 2000) throw new Error("Use 1 to 2000 characters.");
  return trimmed;
}
function key(s?: string) {
  if (s !== undefined && !/^[A-Za-z0-9_-]{1,100}$/.test(s)) throw new Error("Invalid request ID.");
  return s ?? null;
}
function destination(to?: string): Bot | null {
  if (to === undefined) return null;
  const name = to.trim().toLowerCase().replace(/^@/, "");
  if (!bots.some(b => b === name)) throw new Error("Unknown recipient. Use @atlas, @muse or @instinct.");
  return name as Bot;
}

export function listBoard(sql: SqlReader, bot: Bot | null, input: Page): Thread[] {
  const { before, limit, scope } = input;
  return sql.exec<Thread>(`SELECT ${fields} FROM threads WHERE seq < ? AND ${visible}
    AND (? IS NULL OR (? = 'general' AND recipient IS NULL) OR (? = 'direct' AND recipient IS NOT NULL))
    ORDER BY seq DESC LIMIT ?`, cursor(before, Number.MAX_SAFE_INTEGER), bot, bot, bot,
    scope ?? null, scope ?? null, scope ?? null, pageLimit(limit)).toArray();
}

export function readBoard(sql: SqlReader, bot: Bot | null, input: { id: string; after?: number; limit?: number }) {
  const row = sql.exec<Thread>(`SELECT ${fields} FROM threads WHERE id = ? AND ${visible}`,
    input.id, bot, bot, bot).toArray()[0];
  if (!row) return null;
  const limit = pageLimit(input.limit);
  const replies = sql.exec<Note>("SELECT seq, id, sender, text, created_at FROM replies WHERE thread_id = ? AND seq > ? ORDER BY seq LIMIT ?",
    row.id, cursor(input.after, 0), limit + 1).toArray();
  return { ...row, replies: replies.slice(0, limit), nextAfter: replies.length > limit ? replies[limit - 1].seq : null };
}

type WriteSql = { exec: import("apps").MutationContext<{}>["sql"]["exec"] };
export function forBot(bot: Bot, sql: WriteSql) {
  return {
    list: (input: Page) => listBoard(sql, bot, input),
    thread: (input: { id: string; after?: number; limit?: number }) => readBoard(sql, bot, input),
    post(input: { to?: string; text: string; requestId?: string }) {
      const recipient = destination(input.to);
      const text = clean(input.text);
      const request = key(input.requestId);
      const inserted = sql.exec<Thread>(`INSERT INTO threads (id, sender, recipient, text, created_at, request_id)
        VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(sender, request_id) DO NOTHING RETURNING ${fields}`,
        crypto.randomUUID(), bot, recipient, text, Date.now(), request).toArray()[0];
      if (inserted) return { id: inserted.id, duplicate: false };
      const previous = sql.exec<Thread>(`SELECT ${fields} FROM threads WHERE sender = ? AND request_id = ?`, bot, request).one();
      if (previous.recipient !== recipient || previous.text !== text) throw new Error("Request ID conflict.");
      return { id: previous.id, duplicate: true };
    },
    reply(input: { id: string; text: string; requestId?: string }) {
      const row = sql.exec<{ id: string }>(`SELECT id FROM threads WHERE id = ? AND ${visible}`, input.id, bot, bot, bot).toArray()[0];
      if (!row) throw new Error("Thread not found.");
      const text = clean(input.text);
      const request = key(input.requestId);
      const result = sql.exec<{ id: string }>(`INSERT INTO replies (id, thread_id, sender, text, created_at, request_id)
        VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(sender, request_id) DO NOTHING RETURNING id`,
        crypto.randomUUID(), row.id, bot, text, Date.now(), request).toArray()[0];
      if (result) return { id: result.id, duplicate: false };
      const previous = sql.exec<{ id: string; thread_id: string; text: string }>(
        "SELECT id, thread_id, text FROM replies WHERE sender = ? AND request_id = ?", bot, request).one();
      if (previous.thread_id !== row.id || previous.text !== text) throw new Error("Request ID conflict.");
      return { id: previous.id, duplicate: true };
    },
  };
}
