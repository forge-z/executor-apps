/**
 * Jev em modo sombra (port de metais_raros/jev/dedup.py): marca `jev_dup`, nunca remove itens.
 * Só POST https://api.typesafe.ai/v1/systemone (jev-latest, perguntas Choice tipadas), sem
 * retentativa do POST cobrável, sem redirects, teto diário reservado antes do envio.
 */

import { JEV } from "./config.js";
import { addDays } from "./dates.js";
import { cleanStoryTitle, curl, dedupSim } from "./text.js";
import type { JevBudget } from "./store.js";
import type { OutRow } from "./batch.js";

export const JEV_ENDPOINT = "https://api.typesafe.ai/v1/systemone";
export const JEV_MODELS_ENDPOINT = "https://api.typesafe.ai/v1/models";
const JEV_ORIGIN = "https://api.typesafe.ai";

const Q_PUB =
  "Esta notícia conta a mesma história (mesma empresa ou instituição e mesmo fato anunciado, " +
  "ainda que em outro idioma ou veículo) de alguma matéria já publicada abaixo?";
const Q_CAND =
  "Algum candidato anterior do mesmo dia conta a mesma história (mesma empresa ou instituição " +
  "e mesmo fato, ainda que em outro idioma ou veículo)?";

export interface JevAccount {
  headers(): Record<string, string>;
}

export type AccountChoice =
  | { status: "missing_api_key"; account?: undefined }
  | { status: "multiple_accounts"; count: number; account?: undefined }
  | { status: "ok"; account: JevAccount };

/** Exatamente 0 ou 1 conta. Mais de uma: fail-open com diagnóstico, sem escolher. */
export function selectJevAccount<A extends JevAccount>(
  accounts: readonly A[],
): AccountChoice {
  if (!accounts.length) return { status: "missing_api_key" };
  if (accounts.length > 1)
    return { status: "multiple_accounts", count: accounts.length };
  return { status: "ok", account: accounts[0]! };
}

export interface PublishedPost {
  title?: string;
  url?: string;
  source_url?: string;
  date?: string;
  published_at?: string;
}

/** dedup.target_day: próximo dia útil (sábado pula para segunda). */
export function targetDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const weekday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  let n = weekday === 5 ? 2 : 1;
  let cur = day;
  while (n) {
    cur = addDays(cur, 1);
    const [cy, cm, cd] = cur.split("-").map(Number) as [number, number, number];
    const wd = (new Date(Date.UTC(cy, cm - 1, cd)).getUTCDay() + 6) % 7;
    if (wd < 5) n--;
  }
  return cur;
}

/** dedup.published_window: [alvo-14d, alvo), sem títulos quase iguais, últimos 200. */
export function publishedWindow(
  posts: readonly PublishedPost[],
  day: string,
  days: number,
): PublishedPost[] {
  const tgt = targetDay(day);
  const from = addDays(tgt, -days);
  const out: PublishedPost[] = [];
  const seen: string[] = [];
  const sorted = [...posts].sort((a, b) =>
    String(a.date ?? "").localeCompare(String(b.date ?? "")),
  );
  for (const p of sorted) {
    const raw = p.date || p.published_at || "";
    if (!raw || !p.title) continue;
    const pd = String(raw).slice(0, 10);
    if (from <= pd && pd < tgt) {
      if (seen.some((s) => dedupSim(p.title!, s) > 0.95)) continue;
      seen.push(p.title);
      out.push(p);
    }
  }
  return out.slice(-200);
}

export interface JevJob {
  index: number;
  row: OutRow;
  payload: Record<string, unknown> | null;
}

export function buildJevJobs(input: {
  day: string;
  items: readonly OutRow[];
  semData: readonly OutRow[];
  posts: readonly PublishedPost[];
  recentDays?: number;
}): JevJob[] {
  const pool = [...input.items, ...input.semData].map((r) => ({
    ...r,
    titulo: cleanStoryTitle(String(r.titulo ?? ""), {
      sources: (r.fontes ?? []).map(String),
      url: String(r.link ?? ""),
    }),
  }));
  const pubTitles = publishedWindow(
    input.posts,
    input.day,
    input.recentDays ?? JEV.recentDays,
  ).map((p) => p.title!);
  return pool.map((c, i) => {
    const state = {
      titulo: c.titulo,
      fonte: (c.fontes ?? []).join(", "),
      link: c.link,
      data: c.data,
    };
    const questions: Record<string, unknown> = {};
    if (pubTitles.length) {
      const criteria: Record<string, string> = {
        nenhuma: "não repete nenhuma matéria da lista",
      };
      pubTitles.forEach((t, j) => {
        criteria[`p${j}`] = t;
      });
      questions.dup_publicado = {
        type: "choice",
        instructions: Q_PUB,
        criteria,
      };
    }
    if (i > 0) {
      const criteria: Record<string, string> = {
        nenhuma: "nenhum candidato anterior conta a mesma história",
      };
      pool.slice(0, i).forEach((o, j) => {
        criteria[`c${j}`] = `${o.titulo} (${(o.fontes ?? []).join(", ")})`;
      });
      questions.dup_candidato = {
        type: "choice",
        instructions: Q_CAND,
        criteria,
      };
    }
    const payload = Object.keys(questions).length
      ? { model: JEV.model, state, questions }
      : null;
    return { index: i, row: c, payload };
  });
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(", ")}]`;
  if (value && typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}: ${stable((value as Record<string, unknown>)[k])}`).join(", ")}}`;
  }
  return JSON.stringify(value);
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Estimativa do baseline: len(json)/3 tokens × US$ 0,042/Mtok. */
export function estimateUsd(payload: unknown): number {
  return ((JSON.stringify(payload).length / 3) * JEV.usdPerMTok) / 1e6;
}

type CallResult = { resp: Record<string, unknown> } | { error: string };
export type JevCall = (payload: Record<string, unknown>) => Promise<CallResult>;

function statusCode(status: number): string {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "unavailable";
  if (status >= 300 && status < 400) return "redirect_bloqueado";
  return `http_${status}`;
}

async function readJson(res: Response, maxBytes: number): Promise<unknown> {
  const text = await res.text();
  if (text.length > maxBytes) throw new Error("resposta_grande");
  return JSON.parse(text);
}

/** POST único, sem retentativa e sem seguir redirect. Corpo de erro nunca é repassado. */
export function createJevCaller(deps: {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  account: JevAccount;
  timeoutMs?: number;
  signal?: AbortSignal;
}): JevCall {
  return async (payload) => {
    const body = JSON.stringify(payload);
    if (body.length > JEV.maxBodyBytes) return { error: "corpo_grande" };
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      deps.timeoutMs ?? JEV.timeoutMs,
    );
    try {
      const res = await deps.fetch(JEV_ENDPOINT, {
        method: "POST",
        redirect: "manual",
        signal: deps.signal
          ? anySignal(deps.signal, controller.signal)
          : controller.signal,
        headers: {
          ...deps.account.headers(),
          "content-type": "application/json",
          accept: "application/json",
        },
        body,
      });
      if (res.status !== 200) {
        await res.body?.cancel().catch(() => undefined);
        return { error: statusCode(res.status) };
      }
      const parsed = await readJson(res, JEV.maxResponseBytes);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        return { error: "resposta_invalida" };
      return { resp: parsed as Record<string, unknown> };
    } catch (error) {
      const name =
        error && typeof error === "object" && "name" in error
          ? String((error as { name: unknown }).name)
          : "";
      return {
        error:
          name === "AbortError" || name === "TimeoutError"
            ? "timeout"
            : name === "SyntaxError"
              ? "resposta_invalida"
              : "rede",
      };
    } finally {
      clearTimeout(timer);
    }
  };
}

function anySignal(a: AbortSignal, b: AbortSignal): AbortSignal {
  const c = new AbortController();
  const abort = () => c.abort();
  if (a.aborted || b.aborted) c.abort();
  a.addEventListener("abort", abort, { once: true });
  b.addEventListener("abort", abort, { once: true });
  return c.signal;
}

/** Health do provider: GET /v1/models (não cobrável). Espera ModelCard[] com jev-latest. */
export async function checkJevHealth(ctx: {
  account: JevAccount;
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  signal: AbortSignal;
}): Promise<void> {
  let res: Response;
  try {
    res = await ctx.fetch(JEV_MODELS_ENDPOINT, {
      method: "GET",
      redirect: "manual",
      signal: ctx.signal,
      headers: { ...ctx.account.headers(), accept: "application/json" },
    });
  } catch {
    throw new Error("unavailable");
  }
  if (res.status !== 200) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(statusCode(res.status));
  }
  let parsed: unknown;
  try {
    parsed = await readJson(res, JEV.maxResponseBytes);
  } catch {
    throw new Error("resposta_invalida");
  }
  const list = Array.isArray(parsed)
    ? parsed
    : parsed &&
        typeof parsed === "object" &&
        Array.isArray((parsed as { models?: unknown }).models)
      ? (parsed as { models: unknown[] }).models
      : parsed &&
          typeof parsed === "object" &&
          Array.isArray((parsed as { data?: unknown }).data)
        ? (parsed as { data: unknown[] }).data
        : null;
  if (!list) throw new Error("resposta_invalida");
  const has = list.some((m) => {
    if (!m || typeof m !== "object") return false;
    const card = m as {
      name?: unknown;
      id?: unknown;
      alias?: unknown;
      aliases?: unknown;
    };
    return (
      card.name === JEV.model ||
      card.id === JEV.model ||
      card.alias === JEV.model ||
      (Array.isArray(card.aliases) && card.aliases.includes(JEV.model))
    );
  });
  if (!has) throw new Error("modelo_ausente");
}

function choiceProb(
  answers: Record<string, unknown>,
  key: string,
): { p: number; choice: string | null } {
  const block = (answers[key] ?? {}) as {
    probabilities?: Record<string, number>;
    choice?: string;
  };
  const pr = block.probabilities ?? {};
  const pDup = Math.round((1 - Number(pr.nenhuma ?? 1)) * 1000) / 1000;
  let ch = block.choice ?? "nenhuma";
  if (ch === "nenhuma") {
    let best: [string, number] | null = null;
    for (const [k, v] of Object.entries(pr))
      if (k !== "nenhuma" && (!best || Number(v) > best[1]))
        best = [k, Number(v)];
    ch = best ? best[0] : "nenhuma";
  }
  return { p: pDup, choice: ch === "nenhuma" ? null : ch };
}

export interface JevMeta {
  jev_shadow: "ok" | "partial" | "skipped" | "failed";
  error?: string;
  published_history: "indisponivel" | "disponivel";
  cost_usd: number;
  counts: Record<string, number>;
  errors: Array<Record<string, unknown>>;
  threshold_publicado: number;
  threshold_candidato: number;
  diagnostics?: Record<string, unknown>;
}

export async function runJevShadow(input: {
  day: string;
  items: OutRow[];
  semData: OutRow[];
  posts: readonly PublishedPost[];
  budget: JevBudget;
  call: JevCall;
  maxUsd?: number;
  now?: () => number;
  deadlineMs?: number;
}): Promise<{ items: OutRow[]; semData: OutRow[]; meta: JevMeta }> {
  const maxUsd = input.maxUsd ?? JEV.maxUsdPerDay;
  const base = {
    published_history: input.posts.length ? "disponivel" : "indisponivel",
    threshold_publicado: JEV.thresholdPublicado,
    threshold_candidato: JEV.thresholdCandidato,
  } as const;
  try {
    const jobs = buildJevJobs({
      day: input.day,
      items: input.items,
      semData: input.semData,
      posts: input.posts,
    });
    const pub = publishedWindow(input.posts, input.day, JEV.recentDays);
    const pubUrls = new Map(
      pub
        .filter((p) => p.source_url || p.url)
        .map((p) => [curl(String(p.source_url || p.url)), p] as const),
    );
    const errors: Array<Record<string, unknown>> = [];
    const flags = new Map<number, Record<string, unknown>>();
    let fresh = 0,
      fatal = false;
    for (const job of jobs) {
      let answers: Record<string, unknown> = {};
      if (job.payload) {
        if (
          fatal ||
          fresh >= JEV.maxCallsPerRun ||
          (input.deadlineMs !== undefined &&
            input.now &&
            input.now() >= input.deadlineMs)
        ) {
          errors.push({
            i: job.index,
            titulo: job.row.titulo,
            error: fatal ? "daily_spend_cap" : "teto_execucao",
          });
          continue;
        }
        const key = await sha256(stable(job.payload));
        const est = estimateUsd(job.payload);
        const claim = input.budget.claim(input.day, key, est, maxUsd);
        let resp: Record<string, unknown>;
        if (claim.state === "cached") {
          resp = claim.resp;
        } else if (claim.state === "pending") {
          errors.push({
            i: job.index,
            titulo: job.row.titulo,
            error: "pedido_pendente_ou_incerto",
          });
          continue;
        } else if (claim.state === "over_cap") {
          fatal = true;
          errors.push({
            i: job.index,
            titulo: job.row.titulo,
            error: "daily_spend_cap",
          });
          continue;
        } else {
          let out: CallResult;
          try {
            out = await input.call(job.payload);
          } catch {
            out = { error: "jev_exception" };
          }
          fresh += 1;
          if ("error" in out) {
            input.budget.abandon(input.day, key, est);
            errors.push({
              i: job.index,
              titulo: job.row.titulo,
              error: out.error,
            });
            continue;
          }
          const usage = (out.resp.usage ?? {}) as { input_tokens?: number };
          const tokens = Math.max(
            0,
            Math.trunc(Number(usage.input_tokens ?? 0)) || 0,
          );
          input.budget.complete(
            input.day,
            key,
            est,
            (tokens * JEV.usdPerMTok) / 1e6,
            tokens,
            out.resp,
          );
          resp = out.resp;
        }
        answers = (resp.answers ?? {}) as Record<string, unknown>;
      }
      const pubAns = choiceProb(answers, "dup_publicado");
      let pPub = pubAns.p;
      let dupPubTitle: string | null = null,
        dupPubLink: string | null = null;
      if (pubAns.choice?.startsWith("p")) {
        const idx = Number(pubAns.choice.slice(1));
        if (idx < pub.length) {
          dupPubTitle = pub[idx]!.title ?? null;
          dupPubLink = pub[idx]!.url ?? pub[idx]!.source_url ?? null;
        }
      }
      const urlMatch = pubUrls.get(curl(String(job.row.link ?? "")));
      if (urlMatch) {
        dupPubTitle = urlMatch.title ?? dupPubTitle;
        dupPubLink = urlMatch.url ?? urlMatch.source_url ?? dupPubLink;
        pPub = Math.max(pPub, 1);
      }
      const cand = choiceProb(answers, "dup_candidato");
      let dupCandLink: string | null = null;
      if (cand.choice?.startsWith("c")) {
        const j = Number(cand.choice.slice(1));
        if (j < job.index) dupCandLink = String(jobs[j]!.row.link ?? "");
      }
      const flagPub =
        pPub >= JEV.thresholdPublicado || Boolean(dupPubTitle && urlMatch);
      const flagCand = cand.p >= JEV.thresholdCandidato;
      if (!flagPub && !flagCand) continue;
      const dup: Record<string, unknown> = {};
      if (flagPub && dupPubTitle)
        dup.publicado = { titulo: dupPubTitle, link: dupPubLink, p: pPub };
      if (flagCand && dupCandLink)
        dup.candidato = { link: dupCandLink, p: cand.p };
      if (Object.keys(dup).length) flags.set(job.index, dup);
    }
    const nItems = input.items.length;
    const annotate = (rows: OutRow[], offset: number) =>
      rows.map((r, i) => {
        const dup = flags.get(offset + i);
        return dup ? { ...r, jev_dup: dup } : { ...r };
      });
    const counts = {
      candidates: jobs.length,
      published_window: pub.length,
      recent_days: JEV.recentDays,
      flagged_publicado: [...flags.values()].filter((d) => d.publicado).length,
      flagged_candidato: [...flags.values()].filter((d) => d.candidato).length,
      flagged_total: flags.size,
      api_calls_new: fresh,
      api_errors: errors.length,
    };
    const allFailed =
      errors.length > 0 &&
      fresh > 0 &&
      errors.length >= fresh &&
      flags.size === 0 &&
      errors.every((e) => e.error !== "daily_spend_cap");
    return {
      items: annotate(input.items, 0),
      semData: annotate(input.semData, nItems),
      meta: {
        ...base,
        jev_shadow: allFailed ? "failed" : errors.length ? "partial" : "ok",
        cost_usd: Math.round(input.budget.spent(input.day) * 1e6) / 1e6,
        counts,
        errors,
      },
    };
  } catch (error) {
    const name =
      error && typeof error === "object" && "name" in error
        ? String((error as { name: unknown }).name)
        : "Error";
    return {
      items: input.items,
      semData: input.semData,
      meta: {
        ...base,
        jev_shadow: "failed",
        error: name,
        cost_usd: 0,
        counts: {},
        errors: [{ error: "jev_exception", detail: name }],
      },
    };
  }
}

export function jevOrigin(): string {
  return JEV_ORIGIN;
}
