import {
  array, boolean, defineApp, jsonSchema, mutation, number, object, query, router, string,
  ProviderError, type Infer, type MutationContext, type QueryContext, type Schema, type SqlReader,
} from "apps";
import { always } from "apps/operations/approval";
import { choice, forgetOutput, listOutput, type ListedFact } from "./src/admin-schema.js";
import { embed, normalizeVector, openai, providerFailures, synthesize } from "./src/openai.js";
import { rank as rankFacts, score as scoreFacts, selected as selectedMatches, type RankFact } from "./src/rank.js";

const requirements = { app: { accounts: { openai: openai.many() } } };
const capacity = 300;
const historyCapacity = 1000;
const defaultPageSize = 25;
const maxPageSize = 50;
const keyPattern = /^[a-z0-9][a-z0-9_.-]{0,63}$/u;

type ReadContext = QueryContext<typeof requirements>;
type WriteContext = MutationContext<typeof requirements>;
// Recall is on the bot's reply path: Pi Bot waits 3 s for describe + call through Executor.
// The query embedding gets a smaller share so a slow provider still leaves time to return lexical results.
const recallEmbeddingBudgetMs = 1_200;
const reflectChatBudgetMs = 8_000;
const maxQueryLength = 300;
const defaultSearchLimit = 3;
const maxSearchLimit = 5;
const defaultReindexBatch = 10;
const maxReindexBatch = 20;
const accountStates = ["missing_account", "multiple_accounts"] as const;
const embeddingStates = [...accountStates, ...providerFailures, "not_attempted"] as const;
const fact = object({ key: string(), text: string(), revision: number() });
type Fact = Infer<typeof fact>;
type MemoryRow = Fact & { embedding: string | null };

const retainOutput = object({
  status: choice(["invalid_input", "full", "unchanged", "stored", "forgotten", "stale_revision"]),
  key: jsonSchema({ type: ["string", "null"] }) as Schema<string | null>,
  embedding: choice([...embeddingStates, "stored", "superseded"]),
  revision: number().optional(),
});
const nullableNumber = jsonSchema({ type: ["number", "null"] }) as Schema<number | null>;
// With explain, numbers derived from the scoring only: never the query, its words or a vector.
const recalledFact = object({
  key: string(),
  text: string(),
  revision: number(),
  score: number().optional(),
  lexical: number().optional(),
  /** null when the fact or the query has no vector. */
  cosine: nullableNumber.optional(),
  semantic: number().optional(),
});
const recallOutput = object({
  status: choice(["invalid_input", "ok"]),
  mode: choice(["lexical", "semantic"]),
  embedding: choice([...embeddingStates, "used", "no_vectors"]),
  results: array(recalledFact),
  /** With explain: median cosine of the query over the facts with a vector, null when no cosine was computed. */
  center: nullableNumber.optional(),
  /** With explain: the relative floor, in score units. */
  floor: number().optional(),
});
const reflectOutput = object({
  answer: string(),
  facts: array(object({ key: string(), revision: number() })),
  error: choice(providerFailures).optional(),
  message: string().optional(),
});
const reindexOutput = object({
  status: choice(["invalid_input", "ok"]),
  embedding: choice([...embeddingStates, "used"]),
  attempted: number(),
  stored: number(),
  superseded: number(),
  remaining: number(),
  nextCursor: jsonSchema({ type: ["string", "null"] }) as Schema<string | null>,
});
type RetainResult = Infer<typeof retainOutput>;
type RecallResult = Infer<typeof recallOutput>;

function selectAccount(accounts: ReadContext["app"]["accounts"]["openai"]) {
  if (accounts.length === 1) return { account: accounts[0] } as const;
  const reason = accounts.length === 0 ? "missing_account" : "multiple_accounts";
  return { reason } as const;
}

function validLength(value: string, max: number): boolean {
  return value.length > 0 && value.length <= max * 2 && [...value].length <= max;
}

function storedVector(embedding: string | null): number[] | undefined {
  if (embedding === null) return;
  try {
    return normalizeVector(JSON.parse(embedding));
  } catch {
    return undefined;
  }
}

function withVectors(rows: MemoryRow[], queryVector?: number[]) {
  // Stored vectors are parsed only when the query has one, as before the scorer moved to src/rank.ts.
  return rows.map(row => ({ ...row, vector: queryVector ? storedVector(row.embedding) : undefined }));
}

function rank(rows: MemoryRow[], input: string, limit: number, queryVector?: number[]): RankFact[] {
  return rankFacts(withVectors(rows, queryVector), input, limit, queryVector);
}

/** The same results as rank(), each with its score components, plus the query's center and floor. */
function explainRank(rows: MemoryRow[], input: string, limit: number, queryVector?: number[]) {
  const scoring = scoreFacts(withVectors(rows, queryVector), input, queryVector);
  return {
    results: selectedMatches(scoring, limit).map(({ key, text, revision, score, lexical, cosine, semantic }) => ({
      key, text, revision, score, lexical, cosine: cosine ?? null, semantic,
    })),
    center: scoring.matches.some(({ cosine }) => cosine !== undefined) ? scoring.center : null,
    floor: scoring.floor,
  };
}

function readMemory(sql: SqlReader): MemoryRow[] {
  return sql.exec<MemoryRow>(
    "SELECT key, text, revision, embedding FROM memory ORDER BY key LIMIT ?", capacity,
  ).toArray();
}

function isForgotten(sql: SqlReader, key: string): boolean {
  return sql.exec("SELECT key FROM memory_tombstones WHERE key = ?", key).toArray().length > 0;
}

const retain = mutation({
  description: "Save an explicit memory fact. Reuse its key to correct the current text and keep the previous revision for human review.",
  input: object({
    key: string({ description: "ASCII key matching [a-z0-9][a-z0-9_.-]{0,63}." }),
    text: string({ description: "Explicit fact, 1–600 characters after trimming." }),
    expectedRevision: number({
      description: "Optional. The revision this write is based on; 0 means the key must not exist yet. A mismatch returns stale_revision and writes nothing.",
    }).optional(),
  }),
  output: retainOutput,
}, async (ctx: WriteContext, input): Promise<RetainResult> => {
  const { key, expectedRevision } = input;
  const text = input.text.trim();
  if (!keyPattern.test(key) || !validLength(text, 600) ||
      (expectedRevision !== undefined && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0))) {
    return { status: "invalid_input", key: null, embedding: "not_attempted" };
  }

  const saved = ctx.sql.transaction(tx => {
    if (isForgotten(tx, key)) return { status: "forgotten" } as const;
    const current = tx.exec<MemoryRow>("SELECT key, text, revision, embedding FROM memory WHERE key = ?", key).toArray()[0];
    if (expectedRevision !== undefined && (current?.revision ?? 0) !== expectedRevision) {
      return { status: "stale_revision" } as const;
    }
    if (current?.text === text) {
      return { status: "unchanged", hasVector: current.embedding !== null, revision: current.revision } as const;
    }
    if (current) {
      if (tx.exec<{ count: number }>("SELECT count(*) AS count FROM memory_history").one().count >= historyCapacity) {
        return { status: "full" } as const;
      }
      const revision = current.revision + 1;
      tx.exec("INSERT INTO memory_history (key, revision, text) VALUES (?, ?, ?)", key, current.revision, current.text);
      tx.exec("UPDATE memory SET text = ?, revision = ?, embedding = NULL WHERE key = ?", text, revision, key);
      return { status: "stored", revision } as const;
    }
    if (tx.exec<{ count: number }>("SELECT count(*) AS count FROM memory").one().count >= capacity) {
      return { status: "full" } as const;
    }
    tx.exec("INSERT INTO memory (key, text, revision) VALUES (?, ?, 1)", key, text);
    return { status: "stored", revision: 1 } as const;
  });

  const { status } = saved;
  if (status === "full" || status === "forgotten" || status === "stale_revision") {
    return { status, key, embedding: "not_attempted" };
  }
  const { revision } = saved;
  const selected = selectAccount(ctx.app.accounts.openai);
  if (!selected.account) return { status, key, embedding: selected.reason, revision };
  if (status === "unchanged") return { status, key, embedding: saved.hasVector ? "stored" : "not_attempted", revision };

  const result = await embed(ctx, selected.account, text);
  if (!result.ok) return { status, key, embedding: result.reason, revision };
  const updated = ctx.sql.exec(
    "UPDATE memory SET embedding = ? WHERE key = ? AND revision = ?",
    JSON.stringify(result.vector), key, revision,
  );
  return { status, key, embedding: updated.rowsWritten > 0 ? "stored" : "superseded", revision };
});

const recall = query({
  description: "Find current facts using lexical matching and optional OpenAI embeddings.",
  input: object({
    query: string({ description: "Search text, 1–300 characters after trimming." }),
    limit: number({ description: "Whole number from 1 to 5. Defaults to 3." }).optional(),
    explain: boolean({
      description: "Defaults to false. When true, each result adds score, lexical, cosine and semantic, and the reply adds center and floor.",
    }).optional(),
  }),
  output: recallOutput,
}, async (ctx: ReadContext, input): Promise<RecallResult> => {
  const text = input.query.trim();
  const limit = input.limit ?? defaultSearchLimit;
  if (!validLength(text, maxQueryLength) || !Number.isInteger(limit) || limit < 1 || limit > maxSearchLimit) {
    return { status: "invalid_input", mode: "lexical", embedding: "not_attempted", results: [] };
  }
  return searchMemory(ctx, text, limit, input.explain === true);
});

async function searchMemory(
  ctx: ReadContext, text: string, limit: number, explain: boolean, selected = selectAccount(ctx.app.accounts.openai),
): Promise<RecallResult> {
  let rows = readMemory(ctx.sql);
  // Without explain the reply carries `results` alone, exactly as before the option existed.
  const ranked = (queryVector?: number[]) => explain
    ? explainRank(rows, text, limit, queryVector)
    : { results: rank(rows, text, limit, queryVector) };
  const lexical = (embedding: RecallResult["embedding"]): RecallResult => ({
    status: "ok", mode: "lexical", embedding, ...ranked(),
  });
  if (!selected.account) return lexical(selected.reason);
  if (!rows.some(row => storedVector(row.embedding))) return lexical("no_vectors");

  const result = await embed(ctx, selected.account, text, recallEmbeddingBudgetMs);
  // A correction can commit while the provider is answering.
  rows = readMemory(ctx.sql);
  if (!result.ok) return lexical(result.reason);
  if (!rows.some(row => storedVector(row.embedding))) return lexical("no_vectors");
  return { status: "ok", mode: "semantic", embedding: "used", ...ranked(result.vector) };
}

const reflect = query({
  description: "Use only when the user explicitly asks for a short synthesis of recalled facts.",
  input: object({
    query: jsonSchema({
      type: "string",
      description: "Search text, 1–300 characters after trimming.",
      // Count the span between the first and last non-whitespace code points.
      pattern: `^\\s*\\S(?:[\\s\\S]{0,${maxQueryLength - 2}}\\S)?\\s*$`,
    }) as Schema<string>,
    limit: (jsonSchema({
      type: "integer", minimum: 1, maximum: maxSearchLimit,
      description: "Whole number from 1 to 5. Defaults to 3.",
    }) as Schema<number>).optional(),
  }),
  output: reflectOutput,
}, async (ctx: ReadContext, { query: input, limit = defaultSearchLimit }): Promise<Infer<typeof reflectOutput>> => {
  const selected = selectAccount(ctx.app.accounts.openai);
  if (!selected.account) throw new ProviderError({ reason: "unavailable" });

  const text = input.trim();
  const { results } = await searchMemory(ctx, text, limit, false, selected);
  if (!results.length) return { answer: "Não encontrei na memória fatos que correspondam à consulta.", facts: [] };

  const reply = await synthesize(ctx, selected.account, text, results.map(fact => fact.text), reflectChatBudgetMs);
  const facts = results.map(({ key, revision }) => ({ key, revision }));
  if (!reply.ok) return {
    answer: "", facts, error: reply.reason, ...(reply.evidence && { message: reply.evidence.message }),
  };
  return { answer: reply.answer, facts };
});

export const listMemory = query({
  description: "List a page of current memory facts in key order, with previous revisions for human review.",
  input: object({
    cursor: string({ description: "Start after this key. Use nextCursor from the preceding page." }).optional(),
    filter: string({ description: "Literal, case-sensitive key or text substring, up to 600 characters." }).optional(),
    limit: number({ description: "Whole number from 1 to 50. Defaults to 25." }).optional(),
  }),
  output: listOutput,
}, async (ctx: ReadContext, { cursor, filter = "", limit = defaultPageSize }): Promise<Infer<typeof listOutput>> => {
  if ((cursor !== undefined && !keyPattern.test(cursor)) || (filter !== "" && !validLength(filter, 600)) ||
      !Number.isInteger(limit) || limit < 1 || limit > maxPageSize) {
    return { status: "invalid_input", rows: [], nextCursor: null };
  }
  const page = ctx.sql.exec<Pick<ListedFact, "key" | "text" | "revision">>(
    `SELECT key, text, revision FROM memory
     WHERE key > ? AND (instr(key, ?) > 0 OR instr(text, ?) > 0)
     ORDER BY key LIMIT ?`, cursor ?? "", filter, filter, limit + 1,
  ).toArray();
  const hasMore = page.length > limit;
  if (hasMore) page.pop();
  const rows = page.map(row => ({
    ...row,
    history: ctx.sql.exec<ListedFact["history"][number]>(
      "SELECT revision, text FROM memory_history WHERE key = ? ORDER BY revision DESC", row.key,
    ).toArray(),
  }));
  return { status: "ok", rows, nextCursor: hasMore ? rows[limit - 1].key : null };
});

export const forgetMemory = mutation({
  description: "Permanently delete one reviewed fact and its history, and block future retains of its key. Requires human approval.",
  input: object({
    key: string({ description: "Exact key from admin.list." }),
    expectedRevision: number({ description: "Exact revision from admin.list." }),
  }),
  output: forgetOutput,
  approval: always(),
}, async (ctx: WriteContext, { key, expectedRevision }): Promise<Infer<typeof forgetOutput>> => {
  if (!keyPattern.test(key) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
    return { status: "invalid_input" };
  }
  return ctx.sql.transaction(tx => {
    const deleted = tx.exec("DELETE FROM memory WHERE key = ? AND revision = ?", key, expectedRevision);
    if (deleted.rowsWritten > 0) {
      tx.exec("DELETE FROM memory_history WHERE key = ?", key);
      tx.exec("INSERT INTO memory_tombstones (key) VALUES (?)", key);
      return { status: "forgotten" };
    }
    if (tx.exec("SELECT key FROM memory WHERE key = ?", key).toArray().length > 0) {
      return { status: "stale_revision" };
    }
    return { status: isForgotten(tx, key) ? "already_forgotten" : "not_found" };
  });
});

export const reindexMemory = mutation({
  description: "Backfill embeddings in key order. Skip superseded candidates and stop at the first provider failure. Continue while remaining is above 0 and embedding is used.",
  input: object({
    onlyMissing: boolean({ description: "Only facts without a usable vector. Defaults to true. Use false with nextCursor to re-embed every fact." }).optional(),
    limit: number({ description: `Whole number from 1 to ${maxReindexBatch}. Defaults to ${defaultReindexBatch}.` }).optional(),
    cursor: string({ description: "Start after this key. Use nextCursor from the preceding call." }).optional(),
  }),
  output: reindexOutput,
}, async (ctx: WriteContext, { onlyMissing = true, limit = defaultReindexBatch, cursor }): Promise<Infer<typeof reindexOutput>> => {
  const counts = { attempted: 0, stored: 0, superseded: 0 };
  if ((cursor !== undefined && !keyPattern.test(cursor)) || !Number.isInteger(limit) || limit < 1 || limit > maxReindexBatch) {
    return { status: "invalid_input", embedding: "not_attempted", ...counts, remaining: 0, nextCursor: null };
  }
  const candidates = readMemory(ctx.sql)
    .filter(row => row.key > (cursor ?? "") && (!onlyMissing || !storedVector(row.embedding)));
  const selected = selectAccount(ctx.app.accounts.openai);
  let embedding: Infer<typeof reindexOutput>["embedding"] = selected.account ? "used" : selected.reason;
  let processed = 0;
  if (selected.account) {
    for (const row of candidates.slice(0, limit)) {
      // Earlier requests can yield to corrections, forgets or another backfill.
      // Recheck synchronously before dispatch; the guarded UPDATE still covers in-flight changes.
      const current = ctx.sql.exec<MemoryRow>(
        `SELECT key, text, revision, embedding FROM memory WHERE key = ? AND revision = ?
         AND NOT EXISTS (SELECT 1 FROM memory_tombstones WHERE key = memory.key)`,
        row.key, row.revision,
      ).toArray()[0];
      if (!current || current.text !== row.text || (onlyMissing && storedVector(current.embedding))) {
        counts.superseded++;
        processed++;
        continue;
      }
      counts.attempted++;
      const result = await embed(ctx, selected.account, current.text);
      if (!result.ok) {
        embedding = result.reason;
        break;
      }
      // A correction or forget can commit while the provider is answering.
      const updated = ctx.sql.exec(
        "UPDATE memory SET embedding = ? WHERE key = ? AND revision = ?", JSON.stringify(result.vector), row.key, row.revision,
      );
      counts[updated.rowsWritten > 0 ? "stored" : "superseded"]++;
      processed++;
    }
  }
  const remaining = candidates.length - processed;
  // On a failure before any progress, keep the caller's cursor so a re-embed-all pass does not restart.
  const nextCursor = remaining === 0 ? null : processed > 0 ? candidates[processed - 1].key : cursor ?? null;
  return { status: "ok", embedding, ...counts, remaining, nextCursor };
});

export default defineApp(requirements, {
  tools: router({ retain, recall, reflect, admin: router({ list: listMemory, forget: forgetMemory, reindex: reindexMemory }) }),
});
