import type { SqlReader, Sql } from "apps";
import { MAX_PAGES_PER_SESSION, MAX_STORED_HTML_BYTES, SESSION_TTL_MS } from "./limits.js";

export type SessionRow = {
  id: string;
  tab_id: string;
  ref_key: string;
  created_at: number;
  last_seen_at: number;
  expires_at: number;
  closed: number;
  current_position: number;
  revision: number;
};
export type PageRow = {
  id: string;
  session_id: string;
  url: string;
  title: string;
  revision: number;
  html: string;
  fetched_at: number;
};
export type CurrentRow = PageRow & { method: string; position: number };
export type NavigationWrite =
  | { ok: true; page: PageRow; position: number; revision: number }
  | { ok: false; status: "too_large" | "invalid_session" | "stale_reference" };

function capUtf8(value: string, maxBytes: number): string {
  const bytes = new TextEncoder().encode(value);
  if (bytes.byteLength <= maxBytes) return value;
  // Discard any incomplete final character instead of adding a 3-byte replacement.
  return new TextDecoder().decode(bytes.subarray(0, maxBytes), { stream: true });
}

export function validSessionId(sessionId: string): boolean {
  return sessionId.length > 0 && sessionId.length <= 128;
}

export function activeSession(sql: SqlReader, sessionId: string, now = Date.now()): SessionRow | undefined {
  if (!validSessionId(sessionId)) return;
  const row = sql.exec<SessionRow>("SELECT * FROM sessions WHERE id = ?", sessionId).toArray()[0];
  return row && row.closed === 0 && row.expires_at > now ? row : undefined;
}

export function createSession(sql: Sql, now = Date.now()): SessionRow {
  const row: SessionRow = {
    id: crypto.randomUUID(),
    tab_id: crypto.randomUUID(),
    ref_key: crypto.randomUUID(),
    created_at: now,
    last_seen_at: now,
    expires_at: now + SESSION_TTL_MS,
    closed: 0,
    current_position: -1,
    revision: 0,
  };
  sql.exec(
    "INSERT INTO sessions (id, tab_id, ref_key, created_at, last_seen_at, expires_at, closed, current_position, revision) VALUES (?, ?, ?, ?, ?, ?, 0, -1, 0)",
    row.id, row.tab_id, row.ref_key, row.created_at, row.last_seen_at, row.expires_at,
  );
  return row;
}

export function currentPage(sql: SqlReader, session: SessionRow): CurrentRow | undefined {
  return sql.exec<CurrentRow>(
    `SELECT p.*, h.method, h.position FROM history h
     JOIN pages p ON p.id = h.page_id
     WHERE h.session_id = ? AND h.position = ?`,
    session.id, session.current_position,
  ).toArray()[0];
}

export function pageCount(sql: SqlReader, sessionId: string): number {
  return sql.exec<{ count: number }>("SELECT count(*) AS count FROM pages WHERE session_id = ?", sessionId).one().count;
}

export function appendNavigation(
  sql: Sql,
  sessionId: string,
  page: { url: string; title: string; html: string },
  method: string,
  expectedRevision?: number,
  now = Date.now(),
): NavigationWrite {
  return sql.transaction(tx => {
    const session = activeSession(tx, sessionId, now);
    if (!session) return { ok: false as const, status: "invalid_session" as const };
    if (expectedRevision !== undefined && session.revision !== expectedRevision) {
      return { ok: false as const, status: "stale_reference" as const };
    }
    if (pageCount(tx, sessionId) >= MAX_PAGES_PER_SESSION) return { ok: false as const, status: "too_large" as const };
    const position = session.current_position + 1;
    const revision = session.revision + 1;
    const row: PageRow = {
      id: crypto.randomUUID(),
      session_id: sessionId,
      url: page.url,
      title: page.title,
      revision,
      html: capUtf8(page.html, MAX_STORED_HTML_BYTES),
      fetched_at: now,
    };
    tx.exec("DELETE FROM history WHERE session_id = ? AND position >= ?", sessionId, position);
    tx.exec(
      "INSERT INTO pages (id, session_id, url, title, revision, html, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      row.id, row.session_id, row.url, row.title, row.revision, row.html, row.fetched_at,
    );
    tx.exec("INSERT INTO history (session_id, position, page_id, method, url) VALUES (?, ?, ?, ?, ?)",
      sessionId, position, row.id, method, row.url);
    tx.exec("UPDATE sessions SET current_position = ?, revision = ?, last_seen_at = ?, expires_at = ? WHERE id = ?",
      position, revision, now, now + SESSION_TTL_MS, sessionId);
    return { ok: true as const, page: row, position, revision };
  });
}

export function moveBack(sql: Sql, sessionId: string, now = Date.now()):
  | { ok: true; page: CurrentRow; revision: number }
  | { ok: false; status: "invalid_session" | "unsupported_action" } {
  return sql.transaction(tx => {
    const session = activeSession(tx, sessionId, now);
    if (!session) return { ok: false as const, status: "invalid_session" as const };
    if (session.current_position <= 0) return { ok: false as const, status: "unsupported_action" as const };
    const position = session.current_position - 1;
    const revision = session.revision + 1;
    tx.exec("UPDATE sessions SET current_position = ?, revision = ?, last_seen_at = ?, expires_at = ? WHERE id = ?",
      position, revision, now, now + SESSION_TTL_MS, sessionId);
    const updated = activeSession(tx, sessionId, now);
    if (!updated) return { ok: false as const, status: "invalid_session" as const };
    const page = currentPage(tx, updated);
    return page ? { ok: true as const, page, revision } : { ok: false as const, status: "invalid_session" as const };
  });
}

export function touchSession(sql: SqlReader, sessionId: string, now = Date.now()): void {
  sql.exec("UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?", now, now + SESSION_TTL_MS, sessionId);
}

function refHash(value: string, seed: number): string {
  let hash = seed >>> 0;
  for (let index = 0; index < value.length; index++) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 16777619) >>> 0;
  }
  return hash.toString(36).padStart(7, "0");
}

export function makeRef(session: SessionRow, revision: number, index: number): string {
  const material = `${session.tab_id}.${session.ref_key}.${revision}.${index}`;
  return `e${refHash(material, 2166136261)}${refHash(material, 259398953)}`;
}

export function parseRef(session: SessionRow, revision: number, ref: string, elementCount: number): number | undefined {
  if (!/^e[a-z0-9]{14}$/u.test(ref)) return;
  for (let index = 0; index < elementCount; index++) {
    if (makeRef(session, revision, index) === ref) return index;
  }
}

export type ListedSession = {
  id: string;
  tabId: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  currentUrl: string | null;
  revision: number;
  pageCount: number;
};

export function listSessions(sql: SqlReader, now = Date.now()): ListedSession[] {
  return sql.exec<ListedSession>(
    `SELECT s.id, s.tab_id AS tabId, s.created_at AS createdAt, s.last_seen_at AS lastSeenAt,
            s.expires_at AS expiresAt, p.url AS currentUrl, s.revision,
            (SELECT count(*) FROM pages WHERE session_id = s.id) AS pageCount
     FROM sessions s
     LEFT JOIN history h ON h.session_id = s.id AND h.position = s.current_position
     LEFT JOIN pages p ON p.id = h.page_id
     WHERE s.closed = 0 AND s.expires_at > ? ORDER BY s.created_at DESC LIMIT 100`, now,
  ).toArray();
}
