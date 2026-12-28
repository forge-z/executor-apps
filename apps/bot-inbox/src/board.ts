import type { SqlReader, SqlTransaction } from "apps";

export const bots = ["atlas", "muse", "instinct"] as const;
export type Bot = (typeof bots)[number];

// Only new posts use this roster. Replies keep the original participants.
export const channels: Record<string, readonly Bot[]> = { "#lab": ["atlas", "muse"] };

type Note = { id: string; sender: Bot | "panel"; text: string; created_at: number; seq: number };
type Thread = Note & { recipient: string | null; decision: "pending" | "answered" | null;
  read_through: number | null; filename: string | null; latest: number };
type Attachment = { name: string; base64: string };
export type Post = { to?: string; text: string; requestId?: string; decision?: boolean; file?: Attachment };
type Page = { before?: number; limit?: number; scope?: string; channel?: string; mention?: string; search?: string };
const visible = `(? IS NULL OR recipient IS NULL OR sender = ? OR recipient = ?
  OR (recipient GLOB '#*' AND instr(recipient, ':' || ? || ':') > 0))`;
const latest = "COALESCE((SELECT MAX(seq) FROM replies WHERE thread_id = threads.id), 0)";
const select = `SELECT threads.*, ${latest} AS latest FROM threads`;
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
function destination(sender: Bot, to?: string) {
  if (to === undefined) return null;
  const name = to.trim().toLowerCase();
  if (name === "#geral") return null;
  if (name.startsWith("#")) {
    const members = channels[name];
    if (!members?.includes(sender)) throw new Error("Channel unavailable.");
    return `${name}:${[...members].sort().join(":")}:`;
  }
  const bot = bots.find(b => b === name.replace(/^@/, ""));
  if (!bot) throw new Error("Unknown recipient.");
  return bot;
}
function checkFile({ name, base64 }: Attachment) {
  if (!/^[a-z0-9][a-z0-9_-]{0,79}\.(txt|md|csv|json|png|jpg|pdf)$/i.test(name) || !base64 || base64.length > 43692)
    throw new Error("Invalid file name or size.");
  const data = atob(base64);
  if (data.length > 32768 || btoa(data) !== base64) throw new Error("Invalid attachment.");
}

// Always project public fields explicitly. Never expose a request ID or the encoded address.
function summary(row: Thread) {
  const { seq, id, sender, text, created_at, latest, recipient, decision, filename, read_through } = row;
  const room = recipient?.startsWith("#") ? recipient.split(":") : undefined;
  return { seq, id, sender, text, created_at, latest, recipient: room ? room[0] : recipient,
    ...(room && { members: room.slice(1, -1) }), ...(decision && { decision }),
    ...(filename && { fileName: filename }), ...(read_through != null && { readThrough: read_through }) };
}

export function listBoard(sql: SqlReader, bot: Bot | null, input: Page) {
  const { before, limit, scope, channel, mention, search } = input;
  const where = ["seq < ?", visible];
  const args: (number | string | null)[] = [cursor(before, Number.MAX_SAFE_INTEGER), bot, bot, bot, bot];
  if (scope === "general") where.push("recipient IS NULL");
  if (scope === "direct") where.push("recipient NOT GLOB '#*'");
  if (scope === "channel") where.push("recipient GLOB '#*'");
  if (scope === "pending") where.push("decision = 'pending'");
  if (scope === "unread") where.push(`(read_through IS NULL OR read_through < ${latest})`);
  if (channel !== undefined) {
    if (!/^#[a-z][a-z0-9_-]{0,31}$/.test(channel)) throw new Error("Invalid channel.");
    where.push("instr(recipient, ?) = 1");
    args.push(channel + ":");
  }
  function match(condition: string, value: string) {
    where.push(`(${condition} OR EXISTS (SELECT 1 FROM replies WHERE thread_id = threads.id AND ${condition}))`);
    args.push(value, value);
  }
  if (search !== undefined) {
    if (!search.trim() || search.length > 160) throw new Error("Invalid search.");
    match("instr(lower(text), lower(?)) > 0", search);
  }
  if (mention !== undefined) {
    if (!bots.some(b => b === mention)) throw new Error("Unknown mention.");
    match("lower(' ' || text || ' ') GLOB ?", `*[^a-z0-9_@]@${mention}[^a-z0-9_@]*`);
  }
  return sql.exec<Thread>(`${select} WHERE ${where.join(" AND ")} ORDER BY seq DESC LIMIT ?`,
    ...args, pageLimit(limit)).toArray().map(summary);
}

function content(sql: SqlReader, id: string) {
  return sql.exec<{ content: string }>("SELECT content FROM inbox_files WHERE thread_id = ?", id).one().content;
}
export function readBoard(sql: SqlReader, bot: Bot | null, input: { id: string; after?: number; limit?: number; includeFile?: boolean }) {
  const row = sql.exec<Thread>(`${select} WHERE id = ? AND ${visible}`, input.id, bot, bot, bot, bot).toArray()[0];
  if (!row) return null;
  const limit = pageLimit(input.limit);
  const replies = sql.exec<Note>("SELECT seq, id, sender, text, created_at FROM replies WHERE thread_id = ? AND seq > ? ORDER BY seq LIMIT ?",
    row.id, cursor(input.after, 0), limit + 1).toArray();
  return { ...summary(row), replies: replies.slice(0, limit), nextAfter: replies.length > limit ? replies[limit - 1].seq : null,
    ...(input.includeFile === true && row.filename && { file: { name: row.filename, base64: content(sql, row.id) } }) };
}

// Called inside the panel mutation's transaction. A new reply invalidates a stale card.
export function panelAction(sql: SqlTransaction, { id, latest: seen }: { id: string; latest: number }, answer?: string) {
  if (!Number.isSafeInteger(seen) || seen < 0) throw new Error("Invalid position.");
  const change = answer === undefined ? "read_through = ? WHERE id = ?" : "decision = 'answered' WHERE id = ? AND decision = 'pending'";
  const args = answer === undefined ? [seen, id] : [id];
  if (!sql.exec(`UPDATE threads SET ${change} AND ${latest} = ? RETURNING id`, ...args, seen).toArray().length)
    throw new Error("Refresh the conversation.");
  if (answer === undefined) return { id };
  return sql.exec<{ id: string }>(`INSERT INTO replies (id, thread_id, sender, text, created_at)
    VALUES (?, ?, 'panel', ?, ?) RETURNING id`, crypto.randomUUID(), id, clean(answer), Date.now()).one();
}

export function forBot(bot: Bot, sql: SqlTransaction) {
  if (!bots.includes(bot)) throw new Error("Unknown mailbox.");
  return {
    list: (input: Page) => listBoard(sql, bot, input),
    thread: (input: Parameters<typeof readBoard>[2]) => readBoard(sql, bot, input),
    post(input: Post) {
      if (input.file && input.to === undefined) throw new Error("Choose a file audience explicitly.");
      const recipient = destination(bot, input.to);
      const text = clean(input.text);
      const request = key(input.requestId);
      const { decision, file } = input;
      if (file) checkFile(file);
      const extra = decision || file;
      const inserted = sql.exec<{ id: string }>(`INSERT INTO threads (id, sender, recipient, text, created_at, request_id${extra ? ", decision, filename" : ""})
        VALUES (?, ?, ?, ?, ?, ?${extra ? ", ?, ?" : ""}) ON CONFLICT(sender, request_id) DO NOTHING RETURNING id`,
        crypto.randomUUID(), bot, recipient, text, Date.now(), request, ...(extra ? [decision ? "pending" : null, file?.name ?? null] : [])).toArray()[0];
      if (inserted) {
        if (file) sql.exec("INSERT INTO inbox_files (thread_id,content) VALUES (?,?)", inserted.id, file.base64);
        return { id: inserted.id, duplicate: false };
      }
      const previous = sql.exec<Thread>("SELECT * FROM threads WHERE sender = ? AND request_id = ?", bot, request).one();
      if (previous.recipient !== recipient || previous.text !== text || !!previous.decision !== !!decision ||
          (previous.filename ?? undefined) !== file?.name || (file && content(sql, previous.id) !== file.base64)) throw new Error("Request ID conflict.");
      return { id: previous.id, duplicate: true };
    },
    reply(input: { id: string; text: string; requestId?: string }) {
      const row = sql.exec<{ id: string }>(`SELECT id FROM threads WHERE id = ? AND ${visible}`, input.id, bot, bot, bot, bot).toArray()[0];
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
