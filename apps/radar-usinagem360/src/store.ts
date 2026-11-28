/**
 * Persistência em ctx.sql (SQLite do app). Leituras usam só SELECT com bindings; escritas em
 * transaction(fn) síncrona. LIMIT/OFFSET sempre com CAST(? AS INTEGER).
 */

import { addDays } from "./dates.js";
import { canonicalUrl } from "./text.js";
import { FAILURES, PRIOR_LOT_DAYS, TRACKING_PARAMS } from "./config.js";

export type SqlValue = string | number | null | ArrayBuffer;
export interface CursorLike {
  toArray(): Record<string, SqlValue>[];
  one(): Record<string, SqlValue>;
  readonly rowsWritten: number;
}
export interface SqlReaderLike {
  exec(query: string, ...bindings: SqlValue[]): CursorLike;
}
export interface SqlLike extends SqlReaderLike {
  transaction<T>(work: (tx: SqlReaderLike) => T): T;
}

export const LISTS = [
  "items",
  "sem_data",
  "fontes_para_agente",
  "descartados",
] as const;
export type ListName = (typeof LISTS)[number] | "atena_shadow";
export const MAX_PAGE = 50;
const MAX_OFFSET = 5_000;

export function beginRun(
  sql: SqlLike,
  run: { runId: string; dateBrt: string; startedAtMs: number },
): boolean {
  const cur = sql.exec(
    "INSERT OR IGNORE INTO runs (run_id, date_brt, started_at_ms, status) VALUES (?, ?, ?, 'running')",
    run.runId,
    run.dateBrt,
    run.startedAtMs,
  );
  // ctx.sql conta também linhas de índice em rowsWritten: qualquer valor > 0 é inserção nova.
  return cur.rowsWritten > 0;
}

type Doc = Record<string, unknown> & { date_brt: string };

export function publishRun(
  sql: SqlLike,
  input: {
    runId: string;
    startedAtMs: number;
    doc: Doc;
    finishedAtMs?: number;
  },
) {
  const { runId, startedAtMs, doc } = input;
  return sql.transaction((tx) => {
    const existing = tx
      .exec("SELECT status FROM runs WHERE run_id = ?", runId)
      .toArray()[0];
    if (existing?.status === "ok") return { duplicate: true, promoted: false };
    if (!existing) {
      tx.exec(
        "INSERT INTO runs (run_id, date_brt, started_at_ms, status) VALUES (?, ?, ?, 'running')",
        runId,
        doc.date_brt,
        startedAtMs,
      );
    }
    tx.exec("DELETE FROM run_rows WHERE run_id = ?", runId);
    const meta: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(doc))
      if (!(LISTS as readonly string[]).includes(k)) meta[k] = v;
    for (const list of LISTS) {
      const rows = Array.isArray(doc[list])
        ? (doc[list] as Array<Record<string, unknown>>)
        : [];
      rows.forEach((row, idx) => {
        const link =
          typeof row.link === "string"
            ? row.link
            : typeof row.url === "string"
              ? row.url
              : null;
        tx.exec(
          "INSERT INTO run_rows (run_id, list, idx, link, row_json) VALUES (?, ?, ?, ?, ?)",
          runId,
          list,
          idx,
          link,
          JSON.stringify(row),
        );
      });
    }
    tx.exec(
      "UPDATE runs SET status = 'ok', finished_at_ms = ?, meta_json = ?, error = NULL WHERE run_id = ?",
      input.finishedAtMs ?? startedAtMs,
      JSON.stringify(meta),
      runId,
    );
    const good = tx
      .exec(
        "SELECT started_at_ms FROM last_good WHERE date_brt = ?",
        doc.date_brt,
      )
      .toArray()[0];
    if (good && Number(good.started_at_ms) > startedAtMs)
      return { duplicate: false, promoted: false };
    tx.exec(
      "INSERT INTO last_good (date_brt, run_id, started_at_ms) VALUES (?, ?, ?) ON CONFLICT(date_brt) DO UPDATE SET run_id = excluded.run_id, started_at_ms = excluded.started_at_ms",
      doc.date_brt,
      runId,
      startedAtMs,
    );
    return { duplicate: false, promoted: true };
  });
}

/** Reserva no máximo uma etapa cobrável por data BRT; cobrança incerta não é repetida. */
export function reserveDailyShadow(sql: SqlLike, runId: string): boolean {
  return sql.transaction((tx) => {
    const row = tx
      .exec(
        "SELECT r.date_brt, r.meta_json, g.run_id AS good FROM runs r LEFT JOIN last_good g ON g.date_brt = r.date_brt WHERE r.run_id = ? AND r.status = 'ok'",
        runId,
      )
      .toArray()[0];
    if (typeof row?.meta_json !== "string") return false;
    const meta = JSON.parse(row.meta_json) as Record<string, unknown>;
    const state = meta.atena_shadow as
      { state?: string; reserved?: boolean } | undefined;
    if (state?.state !== "pendente" || state.reserved) return false;
    const prior =
      row.good === runId
        ? tx
            .exec(
              "SELECT run_id FROM runs WHERE date_brt = ? AND status = 'ok' AND json_extract(meta_json, '$.atena_shadow.reserved') = 1 LIMIT 1",
              row.date_brt,
            )
            .toArray()[0]
        : undefined;
    const next =
      row.good !== runId
        ? { state: "nao_executado" }
        : prior
          ? { state: "limite_diario", run_id: prior.run_id }
          : { ...state, reserved: true };
    meta.atena_shadow = next;
    const updated = tx.exec(
      "UPDATE runs SET meta_json = ? WHERE run_id = ? AND status = 'ok' AND meta_json = ?",
      JSON.stringify(meta),
      runId,
      row.meta_json,
    );
    return updated.rowsWritten > 0 && next.state === "pendente";
  });
}

/** Completa somente uma execução publicada com marcador pendente, sem promover novamente. */
export function completeShadow(
  sql: SqlLike,
  runId: string,
  outcome: {
    meta: Record<string, unknown>;
    rows: Array<Record<string, unknown>>;
  },
): boolean {
  return sql.transaction((tx) => {
    const row = tx
      .exec("SELECT status, meta_json FROM runs WHERE run_id = ?", runId)
      .toArray()[0];
    if (row?.status !== "ok" || typeof row.meta_json !== "string") return false;
    const meta = JSON.parse(row.meta_json) as Record<string, unknown>;
    if (
      !meta.atena_shadow ||
      typeof meta.atena_shadow !== "object" ||
      (meta.atena_shadow as Record<string, unknown>).state !== "pendente"
    )
      return false;
    meta.atena_shadow = {
      ...outcome.meta,
      ...((meta.atena_shadow as Record<string, unknown>).reserved === true
        ? { reserved: true }
        : {}),
    };
    const updated = tx.exec(
      "UPDATE runs SET meta_json = ? WHERE run_id = ? AND status = 'ok' AND meta_json = ?",
      JSON.stringify(meta),
      runId,
      row.meta_json,
    );
    if (updated.rowsWritten <= 0) return false;
    outcome.rows.forEach((item, idx) => {
      tx.exec(
        "INSERT INTO run_rows (run_id, list, idx, link, row_json) VALUES (?, 'atena_shadow', ?, ?, ?)",
        runId,
        idx,
        typeof item.link === "string" ? item.link : null,
        JSON.stringify(item),
      );
    });
    return true;
  });
}

export function failRun(
  sql: SqlLike,
  input: {
    runId: string;
    error: string;
    detail?: string;
    finishedAtMs?: number;
  },
): void {
  const error = input.detail
    ? `${input.error}: ${input.detail}`.slice(0, 400)
    : input.error;
  sql.exec(
    "UPDATE runs SET status = 'failed', error = ?, finished_at_ms = ? WHERE run_id = ? AND status = 'running'",
    error,
    input.finishedAtMs ?? null,
    input.runId,
  );
}

function attemptSummary(row: Record<string, SqlValue> | undefined) {
  if (!row) return null;
  return {
    run_id: String(row.run_id),
    status: String(row.status),
    started_at_ms: Number(row.started_at_ms),
    finished_at_ms:
      row.finished_at_ms === null ? null : Number(row.finished_at_ms),
    error:
      row.error === null || row.error === undefined ? null : String(row.error),
  };
}

export interface ReadInput {
  today: string;
  dateBrt?: string;
  runId?: string;
  list?: string;
  limit?: number;
  offset?: number;
}

function page(
  reader: SqlReaderLike,
  runId: string,
  list: ListName,
  limit: number,
  offset: number,
) {
  const total = Number(
    reader
      .exec(
        "SELECT COUNT(*) AS n FROM run_rows WHERE run_id = ? AND list = ?",
        runId,
        list,
      )
      .one().n,
  );
  const rows = reader
    .exec(
      "SELECT row_json FROM run_rows WHERE run_id = ? AND list = ? ORDER BY idx LIMIT CAST(? AS INTEGER) OFFSET CAST(? AS INTEGER)",
      runId,
      list,
      limit,
      offset,
    )
    .toArray()
    .map((r) => JSON.parse(String(r.row_json)) as Record<string, unknown>);
  return {
    rows,
    page: {
      list,
      limit,
      offset,
      total,
      next_offset: offset + rows.length < total ? offset + rows.length : null,
    },
  };
}

/** Leitura do lote: dia BRT atual por padrão; sem lote bom do dia, ready=false e nenhum item antigo. */
export function readLatest(reader: SqlReaderLike, input: ReadInput) {
  const date = input.dateBrt ?? input.today;
  const list: ListName =
    input.list === "atena_shadow" ||
    (LISTS as readonly string[]).includes(input.list ?? "")
      ? (input.list as ListName)
      : "items";
  const limit = Math.min(
    MAX_PAGE,
    Math.max(1, Math.trunc(Number.isFinite(input.limit) ? input.limit! : 25)),
  );
  const offset = Math.min(
    MAX_OFFSET,
    Math.max(0, Math.trunc(Number.isFinite(input.offset) ? input.offset! : 0)),
  );
  const latest = attemptSummary(
    reader
      .exec(
        "SELECT run_id, status, started_at_ms, finished_at_ms, error FROM runs WHERE date_brt = ? ORDER BY started_at_ms DESC, run_id DESC LIMIT 1",
        date,
      )
      .toArray()[0],
  );
  let runId: string | null = null;
  if (input.runId) {
    const row = reader
      .exec(
        "SELECT run_id, status FROM runs WHERE run_id = ? AND date_brt = ?",
        input.runId,
        date,
      )
      .toArray()[0];
    if (row?.status === "ok") runId = String(row.run_id);
  } else {
    const good = reader
      .exec("SELECT run_id FROM last_good WHERE date_brt = ?", date)
      .toArray()[0];
    if (good) runId = String(good.run_id);
  }
  const base = {
    date_brt: date,
    hoje_brt: input.today,
    ultima_tentativa: latest,
  };
  if (!runId) {
    const prev = reader
      .exec(
        "SELECT date_brt, run_id FROM last_good WHERE date_brt < ? ORDER BY date_brt DESC LIMIT 1",
        date,
      )
      .toArray()[0];
    const motivo = input.runId
      ? "run_id_sem_lote_valido"
      : !latest
        ? "sem_execucao"
        : latest.status === "running"
          ? "coleta_em_andamento"
          : "ultima_tentativa_falhou";
    return {
      ...base,
      ready: false,
      run_id: null,
      motivo,
      ultimo_lote_valido: prev
        ? { date_brt: String(prev.date_brt), run_id: String(prev.run_id) }
        : null,
      lote: null,
      rows: [] as Record<string, unknown>[],
      page: { list, limit, offset, total: 0, next_offset: null },
    };
  }
  const metaRow = reader
    .exec("SELECT meta_json FROM runs WHERE run_id = ?", runId)
    .one();
  const lote = JSON.parse(String(metaRow.meta_json)) as Record<string, unknown>;
  return {
    ...base,
    ready: lote.ready !== false,
    run_id: runId,
    motivo: null,
    lote,
    ...page(reader, runId, list, limit, offset),
  };
}

/** URLs canônicas de items e sem_data dos lotes bons de D-1 a D-3 (prior_lote_known). */
export function priorLotUrls(reader: SqlReaderLike, day: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (let n = 1; n <= PRIOR_LOT_DAYS; n++) {
    const good = reader
      .exec("SELECT run_id FROM last_good WHERE date_brt = ?", addDays(day, -n))
      .toArray()[0];
    if (!good) continue;
    const rows = reader
      .exec(
        "SELECT link FROM run_rows WHERE run_id = ? AND list IN ('items', 'sem_data') ORDER BY list, idx LIMIT CAST(? AS INTEGER)",
        String(good.run_id),
        500,
      )
      .toArray();
    for (const r of rows) {
      if (typeof r.link !== "string" || !r.link.trim()) continue;
      const canon = canonicalUrl(r.link.trim(), TRACKING_PARAMS);
      if (canon && !seen.has(canon)) {
        seen.add(canon);
        out.push(canon);
      }
    }
  }
  return out;
}

/** update_failure_history: substitui a lista do dia e poda além de history_days. */
export function recordFailures(
  sql: SqlLike,
  day: string,
  sourceIds: readonly string[],
): void {
  sql.transaction((tx) => {
    tx.exec("DELETE FROM source_failures WHERE date_brt = ?", day);
    for (const sid of [...new Set(sourceIds)].sort())
      tx.exec(
        "INSERT INTO source_failures (date_brt, source_id) VALUES (?, ?)",
        day,
        sid,
      );
    tx.exec(
      "DELETE FROM source_failures WHERE date_brt < ?",
      addDays(day, -FAILURES.historyDays),
    );
    return null;
  });
}

/** Dias consecutivos de falha terminando em `day` (inclusive). */
export function failureStreaks(
  reader: SqlReaderLike,
  day: string,
): Record<string, number> {
  const rows = reader
    .exec(
      "SELECT date_brt, source_id FROM source_failures WHERE date_brt >= ? AND date_brt <= ? ORDER BY date_brt LIMIT CAST(? AS INTEGER)",
      addDays(day, -FAILURES.historyDays),
      day,
      5000,
    )
    .toArray();
  const byDay = new Map<string, Set<string>>();
  for (const r of rows) {
    const d = String(r.date_brt);
    if (!byDay.has(d)) byDay.set(d, new Set());
    byDay.get(d)!.add(String(r.source_id));
  }
  const out: Record<string, number> = {};
  for (const sid of byDay.get(day) ?? []) {
    let n = 0,
      cursor = day;
    while (byDay.get(cursor)?.has(sid)) {
      n++;
      cursor = addDays(cursor, -1);
    }
    out[sid] = n;
  }
  return out;
}

export interface ShadowSourceControl {
  blockedReason: string | null;
  blockedUntilMs: number;
  zeroRounds: number;
  pausedUntilMs: number;
}

export type ShadowSourceControls = Record<string, ShadowSourceControl>;

const integer = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
};

/** Estado persistido da camada sombra; leitura completa porque o inventário é pequeno. */
export function readShadowSourceStates(
  reader: SqlReaderLike,
): ShadowSourceControls {
  const rows = reader
    .exec(
      "SELECT source_id, blocked_reason, blocked_until_ms, zero_rounds, paused_until_ms FROM shadow_source_state ORDER BY source_id LIMIT CAST(? AS INTEGER)",
      1000,
    )
    .toArray();
  const out: ShadowSourceControls = {};
  for (const row of rows) {
    const id = String(row.source_id ?? "");
    if (!id) continue;
    out[id] = {
      blockedReason:
        row.blocked_reason === null || row.blocked_reason === undefined
          ? null
          : String(row.blocked_reason),
      blockedUntilMs: integer(row.blocked_until_ms),
      zeroRounds: integer(row.zero_rounds),
      pausedUntilMs: integer(row.paused_until_ms),
    };
  }
  return out;
}

/** Upsert transacional dos controles; linha vazia é removida e estado antigo é podado. */
export function writeShadowSourceStates(
  sql: SqlLike,
  states: ShadowSourceControls,
  nowMs: number,
): void {
  sql.transaction((tx) => {
    for (const [sourceId, state] of Object.entries(states)) {
      const id = sourceId.slice(0, 100);
      if (!id) continue;
      const blockedUntilMs = integer(state.blockedUntilMs);
      const zeroRounds = integer(state.zeroRounds);
      const pausedUntilMs = integer(state.pausedUntilMs);
      const blockedReason = blockedUntilMs
        ? String(state.blockedReason ?? "acesso_negado").slice(0, 64)
        : null;
      if (!blockedUntilMs && !zeroRounds && !pausedUntilMs) {
        tx.exec("DELETE FROM shadow_source_state WHERE source_id = ?", id);
        continue;
      }
      tx.exec(
        "INSERT INTO shadow_source_state (source_id, blocked_reason, blocked_until_ms, zero_rounds, paused_until_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(source_id) DO UPDATE SET blocked_reason = excluded.blocked_reason, blocked_until_ms = excluded.blocked_until_ms, zero_rounds = excluded.zero_rounds, paused_until_ms = excluded.paused_until_ms, updated_at_ms = excluded.updated_at_ms",
        id,
        blockedReason,
        blockedUntilMs,
        zeroRounds,
        pausedUntilMs,
        Math.trunc(nowMs),
      );
    }
    tx.exec(
      "DELETE FROM shadow_source_state WHERE updated_at_ms < ? AND blocked_until_ms < ? AND paused_until_ms < ?",
      Math.trunc(nowMs) - 30 * 24 * 60 * 60 * 1000,
      Math.trunc(nowMs),
      Math.trunc(nowMs),
    );
    return null;
  });
}

export type ClaimResult =
  | { state: "cached"; resp: Record<string, unknown> }
  | { state: "pending" }
  | { state: "over_cap" }
  | { state: "claimed" };

export interface JevBudget {
  /**
   * Numa só transação: devolve a resposta em cache; ou recusa se já existe pedido pendente/incerto
   * para a mesma chave; ou recusa acima do teto; ou grava a reserva e o marcador pendente da chave.
   */
  claim(day: string, key: string, estUsd: number, capUsd: number): ClaimResult;
  /** Sucesso: troca a reserva pelo custo real e grava a resposta. */
  complete(
    day: string,
    key: string,
    estUsd: number,
    usd: number,
    tokens: number,
    resp: unknown,
  ): void;
  /** Falha: a estimativa conta como gasta e o marcador fica (resultado incerto não é reenviado no dia). */
  abandon(day: string, key: string, estUsd: number): void;
  spent(day: string): number;
}

const PENDING = '{"_pending":true}';

/** Orçamento Jev por dia BRT com reivindicação durável por chave; cache separado de credenciais. */
export function jevBudget(sql: SqlLike): JevBudget {
  return {
    claim(day, key, estUsd, capUsd) {
      return sql.transaction((tx): ClaimResult => {
        const cached = tx
          .exec(
            "SELECT resp_json FROM jev_cache WHERE date_brt = ? AND k = ?",
            day,
            key,
          )
          .toArray()[0];
        if (cached) {
          const text = String(cached.resp_json);
          return text === PENDING
            ? { state: "pending" }
            : {
                state: "cached",
                resp: JSON.parse(text) as Record<string, unknown>,
              };
        }
        const row = tx
          .exec(
            "SELECT reserved_usd, spent_usd FROM jev_spend WHERE date_brt = ?",
            day,
          )
          .toArray()[0];
        const used = row ? Number(row.reserved_usd) + Number(row.spent_usd) : 0;
        if (used + estUsd > capUsd) return { state: "over_cap" };
        tx.exec(
          "INSERT INTO jev_spend (date_brt, reserved_usd) VALUES (?, ?) ON CONFLICT(date_brt) DO UPDATE SET reserved_usd = reserved_usd + excluded.reserved_usd",
          day,
          estUsd,
        );
        tx.exec(
          "INSERT INTO jev_cache (date_brt, k, resp_json) VALUES (?, ?, ?)",
          day,
          key,
          PENDING,
        );
        return { state: "claimed" };
      });
    },
    complete(day, key, estUsd, usd, tokens, resp) {
      sql.transaction((tx) => {
        tx.exec(
          "UPDATE jev_spend SET reserved_usd = MAX(0, reserved_usd - ?), spent_usd = spent_usd + ?, input_tokens = input_tokens + ?, calls = calls + 1 WHERE date_brt = ?",
          estUsd,
          usd,
          Math.trunc(tokens),
          day,
        );
        tx.exec(
          "UPDATE jev_cache SET resp_json = ? WHERE date_brt = ? AND k = ?",
          JSON.stringify(resp),
          day,
          key,
        );
        return null;
      });
    },
    abandon(day, _key, estUsd) {
      sql.transaction((tx) => {
        tx.exec(
          "UPDATE jev_spend SET reserved_usd = MAX(0, reserved_usd - ?), spent_usd = spent_usd + ?, calls = calls + 1 WHERE date_brt = ?",
          estUsd,
          estUsd,
          day,
        );
        return null;
      });
    },
    spent(day) {
      const row = sql
        .exec("SELECT spent_usd FROM jev_spend WHERE date_brt = ?", day)
        .toArray()[0];
      return row ? Number(row.spent_usd) : 0;
    },
  };
}
