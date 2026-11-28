/**
 * HTTP das fontes: só origens HTTPS vetadas por fonte, redirect manual (seguido apenas para a
 * mesma lista de origens), sem credenciais, teto de bytes e prazo. Uma única retentativa após 4 s
 * para 5xx ou timeout; erro de rede genérico, 403/429 e demais 4xx encerram.
 */

import { FETCH } from "./config.js";

export const RETRY_DELAY_MS = 4_000;
const MAX_REDIRECTS = 3;

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface FetcherDeps {
  fetch: FetchLike;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface GetOptions {
  allowedOrigins: readonly string[];
  /** Instante (mesmo relógio de `now`) após o qual nenhuma tentativa começa. */
  deadlineMs: number;
  maxBytes?: number;
  accept?: string;
}

export type GetResult =
  | {
      ok: true;
      status: number;
      body: string;
      finalUrl: string;
      retried?: string;
    }
  | {
      ok: false;
      kind: string;
      detail: string;
      status?: number;
      retried?: string;
    };

type Attempt = GetResult & { retryable?: boolean };

function originOf(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.username || u.password) return null;
    return u.origin;
  } catch {
    return null;
  }
}

async function readCapped(
  res: Response,
  maxBytes: number,
): Promise<string | null> {
  const declared = Number(res.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder("utf-8").decode(all);
}

function classifyError(error: unknown): {
  kind: string;
  detail: string;
  retryable: boolean;
} {
  const name =
    error && typeof error === "object" && "name" in error
      ? String((error as { name: unknown }).name)
      : "";
  if (name === "TimeoutError" || name === "AbortError")
    return {
      kind: "timeout",
      detail: "tempo esgotado na leitura HTTP",
      retryable: true,
    };
  return {
    kind: "rede",
    detail: `erro de conexão (${name || "Error"})`,
    retryable: false,
  };
}

export function createFetcher(deps: FetcherDeps) {
  const timeoutMs = deps.timeoutMs ?? FETCH.timeoutMs;

  async function attempt(url: string, opts: GetOptions): Promise<Attempt> {
    const allowed = new Set(opts.allowedOrigins);
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const budgetMs = opts.deadlineMs - deps.now();
      if (budgetMs <= 0)
        return {
          ok: false,
          kind: "prazo_esgotado",
          detail: "prazo total da coleta esgotado",
        };
      if (deps.signal?.aborted)
        return {
          ok: false,
          kind: "cancelado",
          detail: "invocação cancelada pelo host",
        };
      const origin = originOf(current);
      if (!origin || !allowed.has(origin)) {
        return hop === 0
          ? {
              ok: false,
              kind: "origem_nao_permitida",
              detail: "URL fora das origens HTTPS vetadas da fonte",
            }
          : {
              ok: false,
              kind: "redirect_bloqueado",
              detail: "redirect para origem não vetada não foi seguido",
            };
      }
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(new DOMException("timeout", "TimeoutError")),
        Math.max(1, Math.min(timeoutMs, budgetMs)),
      );
      const onAbort = () => controller.abort(deps.signal?.reason);
      deps.signal?.addEventListener("abort", onAbort, { once: true });
      let res: Response;
      try {
        res = await deps.fetch(current, {
          method: "GET",
          // Sem `credentials`: Workers não têm cookies/credenciais ambientes e o campo não é suportado em todos os hosts.
          redirect: "manual",
          signal: controller.signal,
          headers: {
            "user-agent": FETCH.userAgent,
            accept: opts.accept ?? FETCH.accept,
            "accept-language": FETCH.acceptLanguage,
          },
        });
      } catch (error) {
        clearTimeout(timer);
        deps.signal?.removeEventListener("abort", onAbort);
        const c =
          controller.signal.aborted && !deps.signal?.aborted
            ? {
                kind: "timeout",
                detail: "tempo esgotado na leitura HTTP",
                retryable: true,
              }
            : classifyError(error);
        return {
          ok: false,
          kind: c.kind,
          detail: c.detail,
          retryable: c.retryable,
        };
      }
      try {
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get("location");
          await res.body?.cancel().catch(() => undefined);
          if (!location)
            return {
              ok: false,
              kind: `http_${res.status}`,
              detail: `HTTP ${res.status} sem Location`,
              status: res.status,
            };
          try {
            current = new URL(location, current).toString();
          } catch {
            return {
              ok: false,
              kind: "redirect_bloqueado",
              detail: "Location inválido",
            };
          }
          continue;
        }
        if (res.status >= 400) {
          await res.body?.cancel().catch(() => undefined);
          return {
            ok: false,
            kind: `http_${res.status}`,
            detail: `HTTP ${res.status}`,
            status: res.status,
            retryable: res.status >= 500 && res.status < 600,
          };
        }
        const body = await readCapped(res, opts.maxBytes ?? FETCH.maxBytes);
        if (body === null)
          return {
            ok: false,
            kind: "corpo_grande",
            detail: "resposta acima do teto de bytes",
            status: res.status,
          };
        return { ok: true, status: res.status, body, finalUrl: current };
      } catch (error) {
        const c = classifyError(error);
        return {
          ok: false,
          kind: c.kind,
          detail: c.detail,
          retryable: c.retryable,
        };
      } finally {
        clearTimeout(timer);
        deps.signal?.removeEventListener("abort", onAbort);
      }
    }
    return {
      ok: false,
      kind: "redirect_bloqueado",
      detail: "redirects demais",
    };
  }

  async function get(url: string, opts: GetOptions): Promise<GetResult> {
    const remaining = opts.deadlineMs - deps.now();
    if (remaining <= 0)
      return {
        ok: false,
        kind: "prazo_esgotado",
        detail: "prazo total da coleta esgotado",
      };
    const first = await attempt(url, opts);
    if (first.ok || !first.retryable) return strip(first);
    if (deps.signal?.aborted) return strip(first);
    if (opts.deadlineMs - deps.now() <= RETRY_DELAY_MS) return strip(first);
    await deps.sleep(RETRY_DELAY_MS);
    if (deps.signal?.aborted || opts.deadlineMs - deps.now() <= 0)
      return strip(first);
    const second = await attempt(url, opts);
    if (second.ok) return { ...strip(second), retried: first.kind };
    // Python re-levanta o primeiro erro: motivo e detalhe da primeira tentativa.
    return { ...strip(first), retried: first.kind };
  }

  return { get };
}

function strip(a: Attempt): GetResult {
  const { retryable: _r, ...rest } = a as Attempt & { retryable?: boolean };
  return rest as GetResult;
}
