export const SHADOW = {
  concurrency: 6,
  maxProviderCalls: 24,
  maxTregCalls: 4,
  maxExaCalls: 20,
  maxArticles: 3,
  maxCandidates: 10,
  maxRows: 500,
  contentChars: 40_000,
  maxBytes: 700_000,
  timeoutMs: 120_000,
  requestMs: 8_000,
  tregCapUsd: 0.01,
  maxExaUsd: 0.03,
  maxTregUsd: 0.02,
} as const;
export interface Account {
  headers(): Record<string, string>;
}
export type Fetcher = (input: string, init: RequestInit) => Promise<Response>;
export type Stage = "exa_search" | "exa_contents" | "treg";
const UA = "Usinagem360-Radar";
const allowedStatus = (code: number) =>
  code === 401 || code === 403 || code === 429 || code === 451;
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
const str = (v: unknown) => (typeof v === "string" ? v : "");
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export function blockedPage(text: string): boolean {
  return /(?:^|<title[^>]*>|<h1[^>]*>|\n#{1,6}\s+)(?:\s*)(?:just a moment|access denied|verify you are human|captcha|subscribe to (?:continue|read)|assinantes têm acesso)|(?:cf-chl-|attention required! \| cloudflare|habilite o javascript para continuar|assine para (?:continuar|ler)|article is (?:only )?available to subscribers|["']isAccessibleForFree["']\s*:\s*false)/i.test(
    text.slice(0, 100_000),
  );
}
export function exaSearchBody(
  query: string,
  host: string,
  start: string,
  end: string,
) {
  return {
    query,
    category: "news",
    includeDomains: [host],
    startPublishedDate: start,
    endPublishedDate: end,
    numResults: 10,
  };
}
export function exaContentsBody(url: string, listing: boolean) {
  return {
    urls: [url],
    text: { maxCharacters: SHADOW.contentChars },
    maxAgeHours: listing ? 1 : 24,
  };
}
export function tregScrapeBody(url: string, listing: boolean) {
  return {
    url,
    formats: listing ? ["markdown", "html", "links"] : ["markdown", "html"],
    onlyMainContent: !listing,
    parsers: [],
    maxAge: 0,
  };
}
export interface Hit {
  url: string;
  title: string;
  published: string | null;
}
export function parseExaSearch(v: unknown): Hit[] {
  return arr(obj(v).results)
    .slice(0, 10)
    .map(obj)
    .flatMap((r) => {
      const url = str(r.url),
        title = str(r.title),
        stamp = str(r.publishedDate);
      return url && url.length <= 2048
        ? [
            {
              url,
              title: title.slice(0, 500),
              published:
                /^\d{4}-\d{2}-\d{2}T/.test(stamp) &&
                Number.isFinite(Date.parse(stamp)) &&
                stamp.length <= 40
                  ? stamp
                  : null,
            },
          ]
        : [];
    });
}
export type Page =
  | { ok: true; html: string; markdown: string; links: string[]; title: string }
  | { ok: false; error: string; denied?: true };
const denied = (error: string): Page => ({ ok: false, error, denied: true });
function targetStatus(code: number): Page | null {
  return allowedStatus(code)
    ? denied("acesso_negado")
    : code >= 300
      ? { ok: false, error: `alvo_http_${code}` }
      : null;
}
function sameUrl(a: string, b: string): boolean {
  try {
    const ua = new URL(a),
      ub = new URL(b);
    ua.hash = "";
    ub.hash = "";
    return ua.href === ub.href;
  } catch {
    return false;
  }
}
export function parseFirecrawl(
  v: unknown,
  request: string,
  within: (url: string) => unknown,
): Page {
  const root = obj(v),
    d = obj(root.data),
    m = obj(d.metadata);
  const status = targetStatus(Number(m.statusCode));
  if (status) return status;
  const label = str(root.code) + " " + str(root.error).slice(0, 400);
  if (
    /forbidden|captcha|robots|paywall|blocked|rate.limit|access.denied/i.test(
      label,
    )
  )
    return denied("acesso_negado");
  const final = str(m.url || m.finalURL);
  if (final && (!sameUrl(final, request) || !within(final)))
    return denied("redirect_fora_escopo");
  if (m.sourceURL && !sameUrl(str(m.sourceURL), request))
    return denied("metadata_divergente");
  const html = str(d.html),
    markdown = str(d.markdown).slice(0, SHADOW.contentChars),
    title = str(m.title).slice(0, 500);
  if (blockedPage(html) || blockedPage(markdown) || blockedPage(title))
    return denied("acesso_negado");
  const links = arr(d.links).slice(0, 150).map(str).filter(Boolean);
  if (root.success !== true || !(html || markdown || links.length))
    return { ok: false, error: "resposta_sem_conteudo" };
  return { ok: true, html, markdown, links, title };
}
export function parseExaContents(v: unknown, request: string): Page {
  const root = obj(v);
  for (const status of arr(root.statuses).map(obj)) {
    const e = obj(status.error),
      code = Number(e.httpStatusCode);
    if (
      allowedStatus(code) ||
      /robots|captcha|paywall|forbidden|blocked/i.test(str(e.tag))
    )
      return denied("acesso_negado");
    if (status.status === "error")
      return { ok: false, error: "exa_conteudo_indisponivel" };
  }
  const r = obj(arr(root.results)[0]);
  if (r.url && !sameUrl(str(r.url), request))
    return denied("metadata_divergente");
  const markdown = str(r.text).slice(0, SHADOW.contentChars),
    title = str(r.title).slice(0, 500);
  if (blockedPage(markdown) || blockedPage(title))
    return denied("acesso_negado");
  if (!r.url || !markdown) return { ok: false, error: "resposta_sem_conteudo" };
  return { ok: true, html: "", markdown, links: [], title };
}

type Rule = { allow: boolean; value: string };
type Robots = { agents: string[]; rules: Rule[] }[];
export function parseRobots(body: string): Robots {
  const groups: Robots = [];
  let g: Robots[number] | undefined;
  let readRule = false;
  for (const raw of body.split(/\r?\n/)) {
    const m = /^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i.exec(raw.split("#", 1)[0]);
    if (!m) continue;
    const key = m[1].toLowerCase(),
      val = m[2];
    if (key === "user-agent" && val) {
      if (!g || readRule) {
        g = { agents: [], rules: [] };
        groups.push(g);
        readRule = false;
      }
      g.agents.push(val.toLowerCase());
    } else if (g && (key === "allow" || key === "disallow")) {
      readRule = true;
      if (val) g.rules.push({ allow: key === "allow", value: val });
    }
  }
  return groups;
}
const unescapeAscii = (s: string) =>
  s.replace(/%[0-9a-f]{2}/gi, (match) => {
    const ch = String.fromCharCode(parseInt(match.slice(1), 16));
    return /[A-Za-z0-9._~-]/.test(ch) ? ch : match.toUpperCase();
  });
export function robotsAllows(
  groups: Robots,
  path: string,
  agent = UA,
): boolean {
  const normalized = unescapeAscii(path);
  const name = agent.toLowerCase();
  const match = (s: string) => name.startsWith(s) && s !== "*";
  const exact = groups.filter((g) => g.agents.some(match));
  const applicable = exact.length
    ? exact
    : groups.filter((g) => g.agents.includes("*"));
  let winner: { allow: boolean; len: number } | null = null;
  for (const { rules } of applicable)
    for (const r of rules) {
      if (
        r.value.length > 1024 ||
        (r.value.match(/\*/g) ?? []).length > 8 ||
        !r.value.startsWith("/")
      ) {
        if (!r.allow) return false;
        continue;
      }
      const pattern = unescapeAscii(r.value);
      const end = pattern.endsWith("$");
      const pieces = (end ? pattern.slice(0, -1) : pattern).split("*");
      if (!normalized.startsWith(pieces[0])) continue;
      if (pieces.length === 1 && end && normalized !== pieces[0]) continue;
      let at = pieces[0].length;
      let valid = true;
      for (let i = 1; i < pieces.length; i++) {
        const piece = pieces[i];
        const last = end && i === pieces.length - 1;
        const found = last
          ? normalized.endsWith(piece)
            ? normalized.length - piece.length
            : -1
          : normalized.indexOf(piece, at);
        if (found < at) {
          valid = false;
          break;
        }
        at = found + piece.length;
      }
      if (!valid) continue;
      const len = pieces.join("").length;
      if (!winner || len > winner.len || (len === winner.len && r.allow))
        winner = { allow: r.allow, len };
    }
  return winner?.allow ?? true;
}

export async function readBytesCapped(
  response: Response,
  cap: number,
  signal?: AbortSignal,
): Promise<string | null> {
  signal?.throwIfAborted();
  if (!response.body) return "";
  if (Number(response.headers.get("content-length") ?? 0) > cap) {
    void response.body.cancel().catch(() => {});
    return null;
  }
  const reader = response.body.getReader();
  const abort = () => {
    void reader.cancel().catch(() => {});
  };
  signal?.addEventListener("abort", abort, { once: true });
  let total = 0,
    value = "";
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const x = await reader.read();
      signal?.throwIfAborted();
      if (x.done) return value + decoder.decode();
      total += x.value.byteLength;
      if (total > cap) {
        abort();
        return null;
      }
      value += decoder.decode(x.value, { stream: true });
    }
  } finally {
    signal?.removeEventListener("abort", abort);
    reader.releaseLock();
  }
}

export function createShadowNet(args: {
  fetch: Fetcher;
  signal: AbortSignal;
  exa: Account;
  treg: Account;
  maxCalls?: number;
}) {
  const tally = {
    exa: 0,
    treg: 0,
    exa_usd_conhecido: 0,
    treg_usd_conhecido: 0,
    exa_chamadas_sem_custo: 0,
    treg_chamadas_sem_custo: 0,
  };
  const used = new Set<string>(),
    stopped = new Set<"exa" | "treg">();
  const robots = new Map<string, Promise<Robots | null>>();
  const directPages = new Map<
    string,
    Promise<
      | "permitido"
      | "acesso_negado"
      | "robots_bloqueado"
      | "origem_nao_verificada"
    >
  >();
  const signalOf = (scope?: AbortSignal) =>
    AbortSignal.any(
      scope
        ? [args.signal, scope, AbortSignal.timeout(SHADOW.requestMs)]
        : [args.signal, AbortSignal.timeout(SHADOW.requestMs)],
    );
  async function once(url: string, signal: AbortSignal) {
    return args.fetch(url, {
      redirect: "manual",
      signal,
      headers: { "user-agent": UA },
    });
  }
  async function robot(
    origin: string,
    scope?: AbortSignal,
  ): Promise<Robots | null> {
    try {
      const s = signalOf(scope),
        r = await once(`${origin}/robots.txt`, s);
      if (r.status === 404 || r.status === 410) {
        void r.body?.cancel().catch(() => {});
        return [];
      }
      if (!r.ok) {
        void r.body?.cancel().catch(() => {});
        return null;
      }
      const body = await readBytesCapped(r, 300_000, s);
      if (body === null || /^\s*</.test(body)) return null;
      return parseRobots(body);
    } catch {
      return null;
    }
  }
  async function verify(
    url: string,
    scope?: AbortSignal,
  ): Promise<
    "permitido" | "acesso_negado" | "robots_bloqueado" | "origem_nao_verificada"
  > {
    if (args.signal.aborted) return "origem_nao_verificada";
    const u = new URL(url);
    let cached = robots.get(u.origin);
    if (!cached) {
      cached = robot(u.origin, scope);
      robots.set(u.origin, cached);
    }
    const rules = await cached;
    if (!rules) return "origem_nao_verificada";
    // Respect both the actual preflight product token and generic/downstream crawlers.
    if (
      ![UA, "Firecrawl", "ExaBot", "GPTBot"].every((agent) =>
        robotsAllows(rules, u.pathname + u.search, agent),
      )
    )
      return "robots_bloqueado";
    try {
      const s = signalOf(scope),
        r = await once(url, s);
      if (allowedStatus(r.status)) {
        void r.body?.cancel().catch(() => {});
        return "acesso_negado";
      }
      if (!r.ok) {
        void r.body?.cancel().catch(() => {});
        return "origem_nao_verificada";
      }
      const body = await readBytesCapped(r, SHADOW.maxBytes, s);
      if (body !== null && blockedPage(body)) return "acesso_negado";
      if (body === null) return "origem_nao_verificada";
      return "permitido";
    } catch {
      return "origem_nao_verificada";
    }
  }
  async function post(
    stage: Stage,
    identity: string,
    body: unknown,
    scope?: AbortSignal,
  ) {
    const provider = stage === "treg" ? "treg" : "exa";
    const key = stage + "\n" + identity;
    if (
      args.signal.aborted ||
      tally.exa + tally.treg >= (args.maxCalls ?? SHADOW.maxProviderCalls) ||
      tally["exa_usd_conhecido"] >= SHADOW.maxExaUsd ||
      tally["treg_usd_conhecido"] >= SHADOW.maxTregUsd ||
      tally[provider] >=
        (provider === "exa" ? SHADOW.maxExaCalls : SHADOW.maxTregCalls)
    )
      return { error: "limite" } as const;
    if (stopped.has(provider))
      return { error: "provedor_indisponivel" } as const;
    if (used.has(key)) return { error: "ja_consultado" } as const;
    used.add(key);
    tally[provider]++;
    let cost: number | null = null;
    const s = signalOf(scope);
    try {
      const url =
        stage === "treg"
          ? "https://treg.to/call/firecrawl.web.scrape"
          : stage === "exa_search"
            ? "https://api.exa.ai/search"
            : "https://api.exa.ai/contents";
      const r = await args.fetch(url, {
        method: "POST",
        redirect: "manual",
        signal: s,
        headers: {
          ...args[provider].headers(),
          "content-type": "application/json",
          ...(provider === "treg"
            ? { "x-treg-route-max-cost": String(SHADOW.tregCapUsd) }
            : {}),
        },
        body: JSON.stringify(body),
      });
      if (provider === "treg") {
        const raw = r.headers.get("x-treg-cost-micro");
        if (raw && /^\d{1,12}$/.test(raw)) cost = Number(raw) / 1_000_000;
      }
      if (!r.ok) {
        if ([401, 402, 403, 429].includes(r.status)) stopped.add(provider);
        // Some upstream blocks arrive as structured 400/422, not HTTP 403.
        let block = allowedStatus(r.status);
        if (
          provider === "treg" &&
          !block &&
          [400, 422, 500, 502, 503].includes(r.status)
        ) {
          try {
            const error = obj(
              JSON.parse((await readBytesCapped(r, 16_384, s)) ?? "null"),
            );
            const label = (
              str(error.code) +
              " " +
              str(error.error) +
              " " +
              str(error.message)
            ).slice(0, 1500);
            block =
              /forbidden|captcha|robots(?:\b|_)|paywall|blocked|rate.limit|access.denied/i.test(
                label,
              ) || allowedStatus(Number(error.statusCode));
          } catch {
            /* Do not return upstream error bodies. */
          }
        } else void r.body?.cancel().catch(() => {});
        return { error: `provedor_http_${r.status}`, denied: block };
      }
      const text = await readBytesCapped(r, SHADOW.maxBytes, s);
      if (text === null) return { error: "resposta_grande" };
      const json: unknown = JSON.parse(text);
      if (provider === "exa") {
        const n = obj(obj(json).costDollars).total;
        if (typeof n === "number" && Number.isFinite(n) && n >= 0) cost = n;
      }
      return { json };
    } catch {
      return { error: s.aborted ? "timeout" : "provedor_indisponivel" };
    } finally {
      if (cost === null) tally[`${provider}_chamadas_sem_custo`]++;
      else tally[`${provider}_usd_conhecido`] += cost;
    }
  }
  return {
    post,
    tally,
    preflight(url: string, scope?: AbortSignal) {
      let p = directPages.get(url);
      if (!p) {
        p = verify(url, scope);
        directPages.set(url, p);
      }
      return p;
    },
  };
}
