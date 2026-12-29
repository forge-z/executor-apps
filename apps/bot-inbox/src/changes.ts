import type { SqlReader } from "apps";
import type { Bot } from "./board.js";

const sourcePattern = /^([a-z][a-z0-9_]{0,23})_[0-9a-f]{32}$/;
const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const eventPattern = new RegExp(`^(?:t_${uuid}|r_${uuid}_([1-9][0-9]{0,15}))$`);

function validEvent(id: string) {
  const match = typeof id === "string" && eventPattern.exec(id);
  return match && (!match[1] || Number.isSafeInteger(Number(match[1])));
}

export function readChanges(sql: SqlReader, bot: Bot, input: { source?: string; after?: number; attention?: true }) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid changes input.");
  const keys = Object.keys(input);
  const state = sql.exec<{ source: string; head: number }>(
    "SELECT source, head FROM inbox_heads WHERE bot = ?", bot).toArray()[0];
  if (!state || sourcePattern.exec(state.source)?.[1] !== bot || !Number.isSafeInteger(state.head) || state.head < 0) {
    throw new Error("Invalid mailbox state.");
  }
  const { source, head } = state;
  if (!keys.length) return { source, head };
  if (keys.length === 1 && keys[0] === "attention" && input.attention === true) return { source, head, wake: [] };
  const { after, attention } = input;
  if (keys.length !== (attention === true ? 3 : 2) || !keys.includes("source") || !keys.includes("after") || input.source !== source ||
    after === undefined || !Number.isSafeInteger(after) || after < 0 || after > head) {
    throw new Error("Invalid changes cursor.");
  }

  // Bound the page by the observed head even if another post commits between reads.
  const count = Math.min(16, head - after);
  const rows = count ? sql.exec<{ position: number; event_id: string }>(
    `SELECT position, event_id FROM inbox_events WHERE bot = ? AND position > ? AND position <= ?
     ORDER BY position LIMIT 16`, bot, after, head).toArray() : [];
  if (rows.length !== count || rows.some((row, i) => row.position !== after + i + 1 || !validEvent(row.event_id))) {
    throw new Error("Invalid mailbox events.");
  }
  const page = { source, head, after, ids: rows.map(row => row.event_id) };
  if (!attention) return page;
  // Match the event itself, not other replies in the same thread. Only inspect
  // the same visible prefix; the extra field never changes the cursor.
  const wake = count ? sql.exec<{ event_id: string }>(
    `SELECT e.event_id FROM inbox_events e
     JOIN threads t ON t.id = substr(e.event_id, 3, 36)
     LEFT JOIN replies r ON r.seq = CAST(substr(e.event_id, 40) AS INTEGER) AND r.thread_id = t.id
     WHERE e.bot = ? AND e.position > ? AND e.position <= ?
       AND (t.recipient IS NOT NULL AND t.recipient NOT GLOB '#*'
         OR lower(' ' || CASE substr(e.event_id, 1, 1) WHEN 't' THEN t.text ELSE r.text END || ' ') GLOB ?)
     ORDER BY e.position`, bot, after, after + count, `*[^a-z0-9_@]@${bot}[^a-z0-9_@]*`).toArray() : [];
  return { ...page, wake: wake.map(row => row.event_id) };
}
