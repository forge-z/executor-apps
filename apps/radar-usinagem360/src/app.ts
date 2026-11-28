/**
 * App nativo: uma mutação `collect` (agendada via appCron, sem entradas arbitrárias) e uma
 * consulta `latest` (lote do dia BRT atual, paginação segura). Jev é opcional (0 ou 1 conta).
 */

import {
  defineApp,
  router,
  query,
  mutation,
  appCron,
  object,
  string,
  number,
  defineProvider,
  secrets,
  bearer,
  header,
  ProviderError,
  type MutationContext,
  type QueryContext,
} from "apps";
import { runCollect } from "./collect.js";
import { brtDate } from "./dates.js";
import {
  checkJevHealth,
  createJevCaller,
  runJevShadow,
  selectJevAccount,
} from "./jev.js";
import {
  beginRun,
  failRun,
  failureStreaks,
  jevBudget,
  priorLotUrls,
  publishRun,
  readLatest,
  recordFailures,
  reserveDailyShadow,
  completeShadow,
  type SqlLike,
} from "./store.js";
import { FETCH, JEV } from "./config.js";
import type { OutRow } from "./batch.js";
import { runShadowStage, shadowAccounts } from "./shadow.js";

export const SCHEDULE = {
  expression: "45 9 * * 2-6",
  timezone: "America/Sao_Paulo",
} as const;

const jev = defineProvider({
  name: "TypeSafe Jev",
  hosts: ["api.typesafe.ai"],
  auth: {
    apiKey: secrets({
      label: "Chave Jev",
      fields: object({
        token: string({
          minLength: 1,
          description: "Chave da [TypeSafe](https://console.typesafe.ai/).",
        }),
      }),
      request: ({ token }) => bearer(token),
    }),
  },
  health: async (ctx) => {
    try {
      await checkJevHealth(ctx);
    } catch (err) {
      const code = err instanceof Error ? err.message : "unavailable";
      // Mapa seguro: nunca repassa corpo/cabeçalhos da resposta.
      if (code === "401" || code === "unauthorized")
        throw new ProviderError({ reason: "unauthorized", status: 401 });
      if (code === "429" || code === "rate_limited")
        throw new ProviderError({ reason: "rate_limited", status: 429 });
      throw new ProviderError({ reason: "unavailable" });
    }
  },
});

const exa = defineProvider({
  name: "Exa (Radar Usinagem360)",
  hosts: ["api.exa.ai"],
  auth: {
    apiKey: secrets({
      label: "Chave Exa",
      fields: object({
        token: string({
          minLength: 1,
          description:
            "Chave em [Exa API Keys](https://dashboard.exa.ai/api-keys).",
        }),
      }),
      request: ({ token }) => header("x-api-key", token),
    }),
  },
});

const treg = defineProvider({
  name: "Treg Firecrawl (Radar Usinagem360)",
  hosts: ["treg.to"],
  auth: {
    apiKey: secrets({
      label: "Token Treg",
      fields: object({
        token: string({
          minLength: 1,
          description:
            "Token de API [Treg](https://treg.to/) autorizado a usar somente firecrawl.web.scrape neste app.",
        }),
      }),
      request: ({ token }) => header("X-Treg-Token", token),
    }),
  },
});

const requirements = {
  sql: true,
  app: { accounts: { jev: jev.many(), exa: exa.many(), treg: treg.many() } },
} as const;

type Ctx = MutationContext<typeof requirements, "app">;
type QCtx = QueryContext<typeof requirements, "app">;

function sqlOf(ctx: { sql: unknown }): SqlLike {
  return ctx.sql as SqlLike;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function collect(ctx: Ctx) {
  const sql = sqlOf(ctx);
  const startedAtMs = Date.now();
  const dateBrt = brtDate(startedAtMs);
  const runId = `${dateBrt}-${crypto.randomUUID()}`;
  if (!beginRun(sql, { runId, dateBrt, startedAtMs }))
    return { ok: false, run_id: runId, error: "run_duplicado" };
  try {
    const signal = ctx.signal;
    const priorUrls = priorLotUrls(sql, dateBrt);
    const doc = await runCollect({
      fetch: (input, init) => ctx.fetch(input, init),
      now: () => Date.now(),
      sleep,
      signal,
      priorUrls,
      streaks: failureStreaks(sql, dateBrt),
    });

    const falhas = Array.isArray(doc.falhas)
      ? (doc.falhas as Array<{ source_id?: unknown }>)
      : [];
    const failedSources = falhas
      .map((f) => String(f.source_id ?? ""))
      .filter(Boolean);
    if (doc.ready !== true) {
      recordFailures(sql, dateBrt, failedSources);
      failRun(sql, {
        runId,
        error: "coleta_sem_cobertura",
        finishedAtMs: Date.now(),
      });
      return {
        ok: false,
        run_id: runId,
        date_brt: dateBrt,
        error: "coleta_sem_cobertura",
        falhas: failedSources.length,
      };
    }

    // Jev opcional (modo sombra). Sem chave: lote público segue normal com diagnóstico.
    const accounts = ctx.app.accounts.jev;
    const choice = selectJevAccount(accounts);
    if (choice.status === "ok") {
      const jevStartedAt = Date.now();
      const deadlineMs = Math.min(
        startedAtMs + FETCH.totalTimeoutMs,
        jevStartedAt + JEV.totalTimeoutMs,
      );
      const budgetSignal = AbortSignal.timeout(
        Math.max(1, deadlineMs - jevStartedAt),
      );
      // Histórico de publicados não está disponível neste artefato: dedup só contra o mesmo lote.
      const shadow = await runJevShadow({
        day: doc.date_brt,
        items: (doc.items ?? []) as OutRow[],
        semData: (doc.sem_data ?? []) as OutRow[],
        posts: [],
        budget: jevBudget(sql),
        call: createJevCaller({
          fetch: (u, i) => ctx.fetch(u, i),
          account: choice.account,
          signal: AbortSignal.any([signal, budgetSignal]),
        }),
        deadlineMs,
        now: () => Date.now(),
      });
      doc.items = shadow.items;
      doc.sem_data = shadow.semData;
      doc.jev = { ...shadow.meta, published_history: "indisponivel" };
      doc.cost_usd = shadow.meta.cost_usd;
      if (doc.counts && typeof doc.counts === "object")
        Object.assign(doc.counts, {
          flagged_jev: shadow.meta.counts.flagged_total ?? 0,
        });
    } else {
      doc.jev = {
        jev_shadow: "skipped",
        error: choice.status,
        published_history: "indisponivel",
      };
    }

    const shadow = shadowAccounts(ctx.app.accounts.exa, ctx.app.accounts.treg);
    const finishedAtMs = Date.now();
    const res = publishRun(sql, {
      runId,
      startedAtMs,
      doc: { ...doc, atena_shadow: shadow.initial },
      finishedAtMs,
    });
    recordFailures(sql, doc.date_brt, failedSources);
    if (shadow.status === "ok" && !res.duplicate) {
      try {
        if (reserveDailyShadow(sql, runId)) {
          await runShadowStage({
            sql,
            runId,
            doc,
            promoted: res.promoted,
            deps: {
              fetch: (input, init) => ctx.fetch(input, init),
              now: () => Date.now(),
              priorUrls,
              signal,
              exa: ctx.app.accounts.exa[0],
              treg: ctx.app.accounts.treg[0],
            },
          });
        }
      } catch {
        try {
          completeShadow(sql, runId, {
            meta: { state: "falhou", motivo: "erro_interno" },
            rows: [],
          });
        } catch {
          /* Lote oficial já persistido. */
        }
      }
    }
    const counts = (doc.counts ?? {}) as Record<string, unknown>;
    return {
      ok: true,
      run_id: runId,
      date_brt: doc.date_brt,
      promoted: res.promoted,
      items: Number(counts.items ?? 0),
      falhas: falhas.length,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    failRun(sql, { runId, error: "fatal", detail, finishedAtMs: Date.now() });
    return { ok: false, run_id: runId, error: "fatal" };
  }
}

const collectTool = mutation(
  {
    description:
      "Executa a pré-coleta do dia BRT (origens de catálogo; Jev opcional em modo sombra).",
    input: object({}),
  },
  async (ctx: Ctx) => collect(ctx),
);

const latestTool = query(
  {
    description:
      "Lê o lote bom do dia BRT atual (ou data/execução indicada), com paginação limitada.",
    input: object({
      date_brt: string({ description: "AAAA-MM-DD (BRT)" }).optional(),
      run_id: string().optional(),
      list: string({
        description:
          "items | sem_data | fontes_para_agente | descartados | atena_shadow",
      }).optional(),
      limit: number({ description: "1–50" }).optional(),
      offset: number().optional(),
    }),
  },
  async (ctx: QCtx, input) =>
    readLatest(ctx.sql, {
      today: brtDate(Date.now()),
      dateBrt: input.date_brt,
      runId: input.run_id,
      list: input.list,
      limit: input.limit,
      offset: input.offset,
    }),
);

export const TOOLS = { collect: collectTool, latest: latestTool };
export const app = defineApp(requirements, {
  tools: router(TOOLS),
  schedules: { noticias: appCron(SCHEDULE, collectTool, {}) },
});

export default app;
