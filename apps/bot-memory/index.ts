import {
  array, boolean, defineApp, jsonSchema, mutation, number, object, query, router, string,
  ProviderError, type Infer, type MutationContext, type QueryContext, type Schema, type SqlReader,
} from "apps";
import { always } from "apps/operations/approval";
import { choice, forgetOutput, listOutput, type ListedFact } from "./src/admin-schema.js";
import { embed, normalizeVector, openai, providerFailures, synthesize } from "./src/openai.js";

const requirements = { app: { accounts: { openai: openai.many() } } };
const capacity = 300;
const historyCapacity = 1000;
const defaultPageSize = 25;
const maxPageSize = 50;
// A fact with no word in common with the query is admitted only on a strong vector match.
// Cosine never excludes a fact that shares words with the query.
const minimumCosine = 0.65;
const semanticWeight = 0.5;
// Results scoring under half of the best one are dropped so weak matches do not pad the prompt.
const relativeFloor = 0.5;
const prefixWeight = 0.5;
const minimumPrefixLength = 4;
const keyPattern = /^[a-z0-9][a-z0-9_.-]{0,63}$/u;
// Function words, plus the memory-request verbs Pi Bot's recall trigger always carries ("você se lembra…").
const stopwords = new Set([
  "a ao aos as com da das de do dos e em na nas no nos o os ou para por que se um uma",
  "eu me mim meu minha meus minhas voce voces te ele ela eles elas nosso nossa nossos nossas seu sua seus suas",
  "isso isto esse essa este esta aquele aquela qual quais quem onde quando como foi era ser sou tem ter ha",
  "ja nao sim mais muito sobre ate sem so num numa pelo pela pelos pelas entre tambem entao la aqui",
  "lembra lembro lembrar lembrou",
  "the an of and in to is for i me my we our us you your it its this that these those what which who where",
  "when how why was were be been are am do does did have has had about on at with from by as or not no",
  "remember recall",
].join(" ").split(" "));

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
const recallOutput = object({
  status: choice(["invalid_input", "ok"]),
  mode: choice(["lexical", "semantic"]),
  embedding: choice([...embeddingStates, "used", "no_vectors"]),
  results: array(fact),
});
const reflectOutput = object({
  answer: string(),
  facts: array(object({ key: string(), revision: number() })),
  error: choice(providerFailures).optional(),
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

function words(text: string): Set<string> {
  const normalized = text.normalize("NFKD").toLocaleLowerCase("pt-BR").replace(/\p{M}/gu, "");
  const tokens = normalized.match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(tokens.filter(token => !stopwords.has(token)));
}

function matchWeight(token: string, tokens: Set<string>): number {
  if (tokens.has(token)) return 1;
  if (token.length < minimumPrefixLength) return 0;
  // Light morphology and abbreviated keys: limite/limites, backup/backups, pref/prefiro.
  for (const other of tokens) {
    if (other.length >= minimumPrefixLength && (other.startsWith(token) || token.startsWith(other))) return prefixWeight;
  }
  return 0;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function rank(rows: MemoryRow[], input: string, limit: number, queryVector?: number[]): Fact[] {
  const queryWords = [...words(input)];
  const scored = rows.map(row => {
    // The key is searched with the text; a word in both counts once.
    const tokens = words(row.key + " " + row.text);
    const vector = queryVector ? storedVector(row.embedding) : undefined;
    return {
      row,
      weights: queryWords.map(token => matchWeight(token, tokens)),
      cosine: queryVector && vector ? queryVector.reduce((sum, value, i) => sum + value * vector[i], 0) : undefined,
    };
  });
  // IDF over the current facts: a word many facts share (a key namespace, a common verb) weighs little.
  // Query words no fact contains carry no ranking signal and do not dilute the others.
  const idf = queryWords.map((_, i) => {
    const df = scored.filter(({ weights }) => weights[i] > 0).length;
    return df === 0 ? 0 : Math.log(1 + (rows.length - df + 0.5) / (df + 0.5));
  });
  const idfMass = idf.reduce((sum, value) => sum + value, 0);
  // Vectors from one model share a baseline similarity; only cosine above this query's median counts.
  const center = median(scored.flatMap(({ cosine }) => cosine === undefined ? [] : [cosine]));
  const matches = [];
  for (const { row, weights, cosine } of scored) {
    const lexical = idfMass > 0 ? weights.reduce((sum, weight, i) => sum + weight * idf[i], 0) / idfMass : 0;
    if (lexical === 0 && (cosine === undefined || cosine < minimumCosine)) continue;
    const semantic = cosine === undefined ? 0 : Math.max(0, cosine - center);
    matches.push({
      key: row.key, text: row.text, revision: row.revision,
      score: lexical + semanticWeight * semantic, cosine: cosine ?? 0,
    });
  }
  matches.sort((a, b) => b.score - a.score || b.cosine - a.cosine || (a.key < b.key ? -1 : 1));
  const floor = (matches[0]?.score ?? 0) * relativeFloor;
  return matches.filter(({ score }) => score >= floor).slice(0, limit)
    .map(({ key, text, revision }) => ({ key, text, revision }));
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
  }),
  output: recallOutput,
}, async (ctx: ReadContext, input): Promise<RecallResult> => {
  const text = input.query.trim();
  const limit = input.limit ?? defaultSearchLimit;
  if (!validLength(text, maxQueryLength) || !Number.isInteger(limit) || limit < 1 || limit > maxSearchLimit) {
    return { status: "invalid_input", mode: "lexical", embedding: "not_attempted", results: [] };
  }
  return searchMemory(ctx, text, limit);
});

async function searchMemory(
  ctx: ReadContext, text: string, limit: number, selected = selectAccount(ctx.app.accounts.openai),
): Promise<RecallResult> {
  let rows = readMemory(ctx.sql);
  const lexical = (embedding: RecallResult["embedding"]): RecallResult => ({
    status: "ok", mode: "lexical", embedding, results: rank(rows, text, limit),
  });
  if (!selected.account) return lexical(selected.reason);
  if (!rows.some(row => storedVector(row.embedding))) return lexical("no_vectors");

  const result = await embed(ctx, selected.account, text, recallEmbeddingBudgetMs);
  // A correction can commit while the provider is answering.
  rows = readMemory(ctx.sql);
  if (!result.ok) return lexical(result.reason);
  if (!rows.some(row => storedVector(row.embedding))) return lexical("no_vectors");
  return { status: "ok", mode: "semantic", embedding: "used", results: rank(rows, text, limit, result.vector) };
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
  const { results } = await searchMemory(ctx, text, limit, selected);
  if (!results.length) return { answer: "Não encontrei na memória fatos que correspondam à consulta.", facts: [] };

  const reply = await synthesize(ctx, selected.account, text, results.map(fact => fact.text), reflectChatBudgetMs);
  const facts = results.map(({ key, revision }) => ({ key, revision }));
  if (!reply.ok) return { answer: "", facts, error: reply.reason };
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
  description: "Backfill embeddings in key order, one provider call per fact, stopping at the first provider failure. Repeat while remaining is above 0.",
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
      counts.attempted++;
      const result = await embed(ctx, selected.account, row.text);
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
