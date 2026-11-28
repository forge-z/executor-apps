import { parse as parseHtml, serialize } from "parse5";
import { SOURCES, sourceOrigins, type SourceDef } from "./inventory.js";
import {
  brtParts,
  brtWallToMs,
  parsePublication,
  type Stamp,
} from "./dates.js";
import { parseHtmlListing, publicationStamp, pageTitles } from "./parsers.js";
import { cleanStoryTitle, curl, dedupSim } from "./text.js";
import {
  passesIndustryFilter,
  scoreTextCategory,
  type Item,
} from "./select.js";
import {
  SHADOW,
  createShadowNet,
  exaSearchBody,
  exaContentsBody,
  tregScrapeBody,
  parseFirecrawl,
  parseExaContents,
  parseExaSearch,
  type Account,
  type Fetcher,
  type Page,
} from "./shadow-net.js";
import { SELECTION } from "./config.js";
import { completeShadow, type SqlLike } from "./store.js";

export function classifyDate(
  s: Stamp,
  w: { startMs: number; endMs: number },
): string {
  if (!s.dateOnly)
    return s.ms >= w.startMs && s.ms <= w.endMs ? "em_janela" : "fora_janela";
  const p = brtParts(s.ms),
    end = brtWallToMs(p.y, p.m, p.d + 1) - 1;
  return end < w.startMs || s.ms > w.endMs
    ? "fora_janela"
    : s.ms >= w.startMs && end <= w.endMs
      ? "em_janela"
      : "data_ambigua_janela";
}
export function markdownPublicationLabel(
  text: string,
): { stamp: Stamp; label: string } | null {
  const t = text.slice(0, SHADOW.contentChars);
  if (/\b(?:updated|modified|atualizad[oa]|modificad[oa])\b/i.test(t))
    return null;
  const matches = [
    ...t.matchAll(
      /(?:^|\n)\s*(?:#{1,6}\s*)?(publicado(?:\s+em)?|published(?:\s+on)?)(?:\s*:\s*|\s+)([^\n]+)/gi,
    ),
  ];
  if (matches.length !== 1) return null;
  const label = matches[0][2].trim();
  if (label.length > 80 || /\||\b(?:ago|há)\b/i.test(label)) return null;
  if (
    /^published/i.test(matches[0][1]) &&
    /^(\d{1,2})\/(\d{1,2})\//.test(label)
  ) {
    const m = /^(\d{1,2})\/(\d{1,2})\//.exec(label)!;
    if (+m[1] <= 12 && +m[2] <= 12) return null;
  }
  let stamp = parsePublication(label);
  const en = /^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/.exec(label);
  if (!stamp && en) {
    const months = [
      "january",
      "february",
      "march",
      "april",
      "may",
      "june",
      "july",
      "august",
      "september",
      "october",
      "november",
      "december",
    ];
    const m = months.indexOf(en[1].toLowerCase()) + 1;
    if (m)
      stamp = parsePublication(
        `${en[3]}-${String(m).padStart(2, "0")}-${en[2].padStart(2, "0")}`,
      );
  }
  return stamp ? { stamp, label: label.slice(0, 80) } : null;
}
// Only article entities identifying this page can supply JSON-LD publication dates.
function articlePublication(
  html: string,
  url: string,
  sourceId: string,
): { stamp: Stamp | null; conflict: boolean } {
  type Node = {
    tagName?: string;
    attrs?: { name: string; value: string }[];
    childNodes?: Node[];
    value?: string;
  };
  const doc = parseHtml(html);
  const stamps: Stamp[] = [];
  const add = (v: unknown) => {
    if (typeof v === "string") {
      const s = parsePublication(v);
      if (s) stamps.push(s);
    }
  };
  const canonical = (raw: unknown): string | null => {
    if (typeof raw !== "string" || !raw.trim() || /[\x00-\x20\\]/.test(raw))
      return null;
    try {
      const u = new URL(raw, url);
      if (
        !["http:", "https:"].includes(u.protocol) ||
        u.username ||
        u.password ||
        /%(?:2f|5c|25)/i.test(u.pathname)
      )
        return null;
      // A fragment can identify a different entity on this very page.
      if (u.hash) return null;
      u.pathname = u.pathname.replace(/\/+$/, "") || "/";
      return u.href;
    } catch {
      return null;
    }
  };
  const target = canonical(url);
  const walkJson = (v: unknown): void => {
    if (Array.isArray(v)) {
      for (const x of v) walkJson(x);
      return;
    }
    if (!v || typeof v !== "object") return;
    const r = v as Record<string, unknown>;
    const types = Array.isArray(r["@type"]) ? r["@type"] : [r["@type"]];
    const main = r.mainEntityOfPage;
    const mainId =
      main && typeof main === "object" && !Array.isArray(main)
        ? (main as Record<string, unknown>)["@id"]
        : main;
    if (
      types.some(
        (t) =>
          typeof t === "string" &&
          /^(?:https?:\/\/schema\.org\/)?(?:Article|NewsArticle|ReportageNewsArticle|AnalysisNewsArticle|OpinionNewsArticle|Report|BlogPosting|NewsMediaOrganizationArticle)$/i.test(
            t,
          ),
      ) &&
      [r.url, r["@id"], mainId].some(
        (id) => target !== null && canonical(id) === target,
      )
    )
      add(r.datePublished);
    for (const child of Object.values(r))
      if (child && typeof child === "object") walkJson(child);
  };
  const visit = (n: Node): void => {
    const attr = (name: string) =>
      n.attrs?.find((a) => a.name === name)?.value ?? "";
    if (
      n.tagName === "meta" &&
      (attr("property") || attr("name") || attr("itemprop")).toLowerCase() ===
        "article:published_time"
    )
      add(attr("content"));
    if (
      n.tagName === "script" &&
      attr("type").toLowerCase().includes("ld+json")
    ) {
      try {
        walkJson(
          JSON.parse((n.childNodes ?? []).map((c) => c.value ?? "").join("")),
        );
      } catch {
        /* Ignore invalid JSON-LD. */
      }
    }
    for (const c of n.childNodes ?? []) visit(c);
    // Keep only the documented BNDES DOM path for the core parser fallback.
    if (n.childNodes)
      n.childNodes = n.childNodes.filter(
        (c) => !["script", "meta", "time"].includes(c.tagName ?? ""),
      );
  };
  visit(doc as unknown as Node);
  if (sourceId === "bndes") {
    const bndes = publicationStamp(serialize(doc), {
      structuredOnly: false,
      sourceId,
    });
    if (bndes) stamps.push(bndes);
  }
  const first = stamps[0] ?? null;
  const conflict =
    !!first &&
    stamps.some((s) => s.ms !== first.ms || s.dateOnly !== first.dateOnly);
  return { stamp: conflict ? null : first, conflict };
}
export function exaQuery(s: SourceDef): string {
  return `${s.nome} notícias ${s.topic_scope.includes("Usinagem") ? "usinagem máquinas ferramentas" : "manufatura indústria"}`;
}
export function sourceValidator(s: SourceDef): (url: string) => string | null {
  const origins = sourceOrigins(s),
    endpoint = new URL(s.endpoint);
  return (raw) => {
    try {
      if (!raw || raw.length > 2048 || /[\x00-\x20\\]/.test(raw)) return null;
      const u = new URL(raw, s.endpoint);
      if (
        u.protocol !== "https:" ||
        u.username ||
        u.password ||
        !origins.includes(u.origin)
      )
        return null;
      if (
        /\.(?:pdf|docx?|xlsx?|pptx?|zip|png|jpe?g|webp|svg|xml|rss)(?:$)/i.test(
          u.pathname,
        ) ||
        /\/lmsdev(?:\/|$)/i.test(u.pathname)
      )
        return null;
      const path = u.pathname.replace(/\/+$/, ""),
        base = endpoint.pathname.replace(/\/+$/, "");
      if (!path || path === base) return null;
      if (
        s.allowed_paths?.length &&
        !s.allowed_paths.some((p) => {
          const q = p.replace(/\/+$/, "");
          return path.startsWith(q + "/");
        })
      )
        return null;
      if (s.link_pattern && !new RegExp(s.link_pattern).test(u.href))
        return null;
      if (
        !s.allowed_paths?.length &&
        path.split("/").filter(Boolean).length < (s.tipo === "busca" ? 1 : 2)
      )
        return null;
      if (
        /%(?:2f|5c|25)/i.test(u.pathname) ||
        [...u.searchParams.keys()].some((k) =>
          /^(?:access_token|api_key|password|secret|signature|token|auth|key)$/i.test(
            k,
          ),
        )
      )
        return null;
      u.hash = "";
      return u.href;
    } catch {
      return null;
    }
  };
}
export function shadowAccounts(
  exa: readonly Account[],
  treg: readonly Account[],
) {
  const ausentes = [
    ...(!exa.length ? ["exa"] : []),
    ...(!treg.length ? ["treg"] : []),
  ];
  const multiplas = [
    ...(exa.length > 1 ? ["exa"] : []),
    ...(treg.length > 1 ? ["treg"] : []),
  ];
  return ausentes.length || multiplas.length
    ? {
        status: "nao_configurado",
        initial: { state: "nao_configurado", ausentes, multiplas },
      }
    : { status: "ok", initial: { state: "pendente" } };
}
type Row = Record<string, unknown>;
type Deps = {
  fetch: Fetcher;
  exa: Account;
  treg: Account;
  now?: () => number;
  priorUrls?: string[];
  maxOps?: number;
  signal?: AbortSignal;
  deadlineMs?: number;
};
type Candidate = {
  link: string;
  title: string;
  published: string | null;
  recovery: boolean;
};
type Evidence = {
  provedor: "treg" | "exa";
  metodo: "html_publicationStamp" | "markdown_rotulo";
  url: string;
  data: string;
  date_only: boolean;
  util: boolean;
  chamadas: number;
  trecho?: string;
};
type ScoredRow = {
  kind: "candidato";
  source_id: string;
  tipo: "recuperacao" | "nova";
  link: string;
  titulo: string;
  status: string;
  index_published: string | null;
  evidencia: Evidence | null;
};
const records = (v: unknown): Row[] =>
  Array.isArray(v)
    ? v.filter(
        (x): x is Row =>
          x !== null && typeof x === "object" && !Array.isArray(x),
      )
    : [];
const text = (v: unknown) => (typeof v === "string" ? v : "");
const has = (list: unknown, value: string) =>
  Array.isArray(list) && list.includes(value);
const denied =
  /(?<!\d)(?:401|403|429|451)(?!\d)|denied|negad|paywall|robots|interstitial|rate.?limit|bloque|origem_nao_permitida|cancel/i;
function dayEnd(stamp: Stamp) {
  const p = brtParts(stamp.ms);
  return brtWallToMs(p.y, p.m, p.d + 1) - 1;
}
function inCutoff(
  stamp: Stamp,
  w: { startMs: number; endMs: number },
  cutoff: number,
): string {
  const state = classifyDate(stamp, w);
  if (state !== "em_janela") return state;
  if (stamp.ms > cutoff) return "posterior_ao_corte";
  if (stamp.dateOnly && dayEnd(stamp) > cutoff) return "data_ambigua_corte";
  return state;
}
export async function runShadow(
  doc: Row,
  deps: Deps,
): Promise<{ meta: Row; rows: ScoredRow[] }> {
  const now = deps.now ?? Date.now,
    started = now();
  const w = doc.window as Row | undefined;
  const startMs = Date.parse(text(w?.start)),
    endMs = Date.parse(text(w?.end));
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs)
    throw new Error("janela_invalida");
  const computed = Date.parse(text(w?.computed_at)),
    generated = Date.parse(text(doc.generated_at));
  const cutoff = Math.min(
    ...[computed, generated, endMs].filter(Number.isFinite),
  );
  const budget = AbortSignal.timeout(
    Math.max(
      0,
      Math.min(SHADOW.timeoutMs, (deps.deadlineMs ?? Infinity) - started),
    ),
  );
  const signal = deps.signal ? AbortSignal.any([deps.signal, budget]) : budget;
  const net = createShadowNet({
    fetch: deps.fetch,
    signal,
    exa: deps.exa,
    treg: deps.treg,
    maxCalls: deps.maxOps,
  });
  const core = records(doc.items),
    undated = records(doc.sem_data),
    drops = records(doc.descartados);
  const known = new Set([
    ...core.map((x) => curl(text(x.link))),
    ...(deps.priorUrls ?? []).map(curl),
  ]);
  const coreTitles = core.map((x) => text(x.titulo)).filter(Boolean);
  const blocked = new Set(
    records(doc.falhas)
      .filter((r) => denied.test(text(r.kind) + " " + text(r.detail)))
      .map((r) => text(r.source_id)),
  );
  const entries = records(doc.fontes_para_agente).slice(0, 500);
  const maxOps = Math.min(
    deps.maxOps ?? SHADOW.maxProviderCalls,
    SHADOW.maxProviderCalls,
  );
  const exhausted = () => net.tally.exa + net.tally.treg >= maxOps;
  const pages = new Map<string, Promise<Page>>();
  function page(
    stage: "treg" | "exa_contents",
    url: string,
    listing: boolean,
    valid: (s: string) => unknown,
  ) {
    const key = [stage, listing ? "listing" : "article", url].join("\n");
    let p = pages.get(key);
    if (!p) {
      p = (async () => {
        const result = await net.post(
          stage,
          key,
          stage === "treg"
            ? tregScrapeBody(url, listing)
            : exaContentsBody(url, listing),
        );
        if ("json" in result)
          return stage === "treg"
            ? parseFirecrawl(result.json, url, valid)
            : parseExaContents(result.json, url);
        return {
          ok: false,
          error: result.error,
          ...("denied" in result && result.denied
            ? { denied: true as const }
            : {}),
        };
      })();
      pages.set(key, p);
    }
    return p;
  }
  async function collectSource(entry: Row) {
    const at = now();
    const id = text(entry.source_id).slice(0, 100),
      source = SOURCES.find((s) => s.id === id);
    const m = {
      id,
      motivo: text(entry.motivo).slice(0, 64),
      resultado: "sem_candidatos",
      conhecidos: 0,
      datados: 0,
      analisados: 0,
      exa_retornados: 0,
      ms: 0,
      erro: null as string | null,
    };
    const rows: ScoredRow[] = [];
    const finish = (resultado?: string) => {
      if (resultado) m.resultado = resultado;
      m.ms = Math.max(0, now() - at);
      return { m, rows };
    };
    if (!source || source.bucket === "excluded")
      return finish("fonte_desconhecida");
    if (source.note?.includes("context_only")) return finish("context_only");
    if (source.tipo === "documento" || entry.tipo === "documento")
      return finish("documento_fora_do_escopo");
    if (
      blocked.has(id) ||
      denied.test(text(entry.motivo)) ||
      /403 recorrente/i.test(source.note ?? "")
    )
      return finish("acesso_negado_conhecido");
    if (signal.aborted || exhausted())
      return finish(signal.aborted ? "cancelado" : "orcamento_esgotado");
    const valid = sourceValidator(source),
      seen = new Set<string>();
    let eligible = 0,
      stopped = false;
    const add = (
      list: Candidate[],
      url: string,
      title: string,
      published: string | null = null,
      recovery = false,
    ) => {
      if (list.length >= SHADOW.maxCandidates) return;
      const link = valid(url);
      if (!link) return;
      const key = curl(link);
      if (seen.has(key)) return;
      seen.add(key);
      if (!recovery && known.has(key)) {
        m.conhecidos++;
        return;
      }
      list.push({ link, title, published, recovery });
    };
    const error = (result: Extract<Page, { ok: false }>) => {
      m.erro = result.error;
      if (result.denied) {
        m.resultado = "acesso_negado";
        stopped = true;
      }
    };
    function listCandidates(p: Extract<Page, { ok: true }>) {
      const out: Candidate[] = [];
      if (p.html)
        for (const x of parseHtmlListing(p.html, source!.endpoint, {
          allowed_paths: source!.allowed_paths,
          link_pattern: source!.link_pattern,
          max_links: 60,
        }))
          add(out, x.url, x.title);
      for (const match of p.markdown.matchAll(
        /\[([^\]\n]{8,200})\]\(([^\s)]+)\)/g,
      ))
        add(out, match[2], match[1]);
      for (const u of p.links) add(out, u, "");
      return out;
    }
    const preflight = async (url: string) => {
      const p = await net.preflight(url);
      if (signal.aborted) return "cancelado";
      return p === "origem_nao_verificada" ? "robots_indisponivel" : p;
    };
    async function readArticles(list: Candidate[], phaseCap: number) {
      for (const c of list.slice(0, phaseCap)) {
        if (
          stopped ||
          signal.aborted ||
          exhausted() ||
          eligible >= SHADOW.maxArticles ||
          m.analisados >= SHADOW.maxCandidates
        )
          break;
        m.analisados++;
        const clean = (title: string) =>
          cleanStoryTitle(title.slice(0, 500), {
            sources: [source!.nome],
            url: c.link,
          }).slice(0, 200);
        const row: ScoredRow = {
          kind: "candidato",
          source_id: id,
          tipo: c.recovery ? "recuperacao" : "nova",
          link: c.link,
          titulo: clean(c.title),
          status: "sem_data",
          index_published: c.published,
          evidencia: null,
        };
        rows.push(row);
        const access = await preflight(c.link);
        if (access !== "permitido") {
          row.status = access;
          if (access !== "robots_bloqueado") {
            stopped = true;
            m.resultado = access;
          }
          continue;
        }
        let provider: "treg" | "exa" = "treg",
          calls = 1,
          description = "";
        let stamp: Stamp | null = null,
          conflict = false,
          excerpt: string | undefined,
          method: Evidence["metodo"] = "html_publicationStamp";
        const inspect = (
          p: Extract<Page, { ok: true }>,
          from: "treg" | "exa",
        ) => {
          const title =
            (p.html ? pageTitles(p.html).find(Boolean) : undefined) || p.title;
          if (title) row.titulo = clean(title);
          if (p.markdown) description = p.markdown.slice(0, 2_000);
          const result = p.html
            ? articlePublication(p.html, c.link, id)
            : { stamp: null, conflict: false };
          const htmlStamp = result.stamp;
          conflict ||= result.conflict;
          const label =
            htmlStamp || conflict ? null : markdownPublicationLabel(p.markdown);
          if (htmlStamp || label) {
            stamp = htmlStamp ?? label!.stamp;
            excerpt = label?.label;
            method = label ? "markdown_rotulo" : "html_publicationStamp";
            provider = from;
          }
        };
        const scraped = await page("treg", c.link, false, valid);
        if (scraped.ok) inspect(scraped, "treg");
        else error(scraped);
        if (
          !stopped &&
          !stamp &&
          !conflict &&
          !signal.aborted &&
          !exhausted()
        ) {
          calls++;
          const ex = await page("exa_contents", c.link, false, valid);
          if (ex.ok) inspect(ex, "exa");
          else error(ex);
        }
        if (stopped) {
          row.status = "acesso_negado";
          continue;
        }
        const date = stamp as Stamp | null;
        if (date) {
          m.datados++;
          row.status = inCutoff(date, { startMs, endMs }, cutoff);
          row.evidencia = {
            provedor: provider,
            metodo: method,
            url: c.link,
            data: new Date(date.ms).toISOString(),
            date_only: date.dateOnly,
            util: false,
            chamadas: calls,
            ...(excerpt ? { trecho: excerpt } : {}),
          };
        } else if (m.erro === "limite" || signal.aborted)
          row.status = signal.aborted ? "cancelado" : "orcamento_esgotado";
        if (row.status === "em_janela") {
          const score = scoreTextCategory(row.titulo, description);
          const item: Item = {
            link: c.link,
            titulo: row.titulo,
            description,
            dataMs: date?.ms ?? null,
            source_ids: [id],
            primary_source_id: id,
            fontes: [source!.nome],
            nota: score.score,
            categoria: score.category,
            is_national: source!.is_national,
            canonical: curl(c.link),
            title_norm: row.titulo,
            date_only: date?.dateOnly ?? false,
            data_incerta: false,
            date_via_page: true,
          };
          if (
            !row.titulo ||
            score.score < 0 ||
            (score.score === 0 && !source!.topic_scope.includes("Usinagem")) ||
            !passesIndustryFilter(item)
          )
            row.status = "fora_escopo";
          else if (
            coreTitles.some(
              (t) => dedupSim(t, row.titulo) >= SELECTION.titleSimilarity,
            )
          )
            row.status = "duplicata_core";
          else {
            eligible++;
            row.evidencia!.util = true;
          }
        }
      }
    }
    const recovery: Candidate[] = [];
    for (const r of undated)
      if (has(r.source_ids, id))
        add(recovery, text(r.link), text(r.titulo), null, true);
    for (const r of drops)
      if (
        r.motivo === "sem_data" &&
        (has(r.source_ids, id) || r.source === source.nome)
      )
        add(recovery, text(r.link), text(r.title ?? r.titulo), null, true);
    await readArticles(recovery, SHADOW.maxArticles);
    const need = () =>
      !stopped &&
      !signal.aborted &&
      !exhausted() &&
      eligible < SHADOW.maxArticles &&
      m.analisados < SHADOW.maxCandidates;
    if (need()) {
      const access = await preflight(source.endpoint);
      if (access !== "permitido") {
        m.resultado = access;
        stopped = true;
      }
    }
    if (need() && source.tipo !== "busca") {
      const p = await page(
        "treg",
        source.endpoint,
        true,
        (u) => new URL(u).origin === new URL(source.endpoint).origin,
      );
      if (p.ok) await readArticles(listCandidates(p), SHADOW.maxArticles);
      else error(p);
      if (need() && eligible === 0) {
        const ex = await page("exa_contents", source.endpoint, true, valid);
        if (ex.ok) await readArticles(listCandidates(ex), SHADOW.maxArticles);
        else error(ex);
      }
    }
    if (need() && (source.tipo === "busca" || eligible === 0)) {
      const domain = new URL(source.endpoint).hostname.replace(/^www\./, "");
      const r = await net.post(
        "exa_search",
        id,
        exaSearchBody(
          exaQuery(source),
          domain,
          new Date(startMs).toISOString(),
          new Date(endMs).toISOString(),
        ),
      );
      if ("json" in r) {
        const hits = parseExaSearch(r.json),
          found: Candidate[] = [];
        m.exa_retornados = hits.length;
        for (const h of hits) add(found, h.url, h.title, h.published);
        await readArticles(found, SHADOW.maxCandidates);
      } else
        error({
          ok: false,
          error: r.error,
          ...("denied" in r && r.denied ? { denied: true as const } : {}),
        });
    }
    if (signal.aborted) return finish("cancelado");
    if (stopped) return finish();
    if (eligible) return finish("concluido");
    if (exhausted() || m.erro === "limite") return finish("orcamento_esgotado");
    if (
      m.erro &&
      m.erro !== "exa_conteudo_indisponivel" &&
      m.erro !== "resposta_sem_conteudo"
    )
      return finish("provedor_indisponivel");
    return finish(rows.length ? "sem_candidato_elegivel" : "sem_candidatos");
  }
  const slots: Array<Awaited<ReturnType<typeof collectSource>>> = [];
  let at = 0;
  await Promise.all(
    Array.from(
      { length: Math.min(SHADOW.concurrency, entries.length) },
      async () => {
        for (;;) {
          const i = at++;
          if (i >= entries.length) break;
          slots[i] = await collectSource(entries[i]);
        }
      },
    ),
  );
  // Deterministic precedence is the ordering from the core, not provider completion order.
  const accepted = new Map<string, string>();
  const rows = slots.flatMap((x) => x.rows).slice(0, SHADOW.maxRows);
  for (const row of rows) {
    const key = curl(row.link);
    if (
      row.status === "em_janela" &&
      (accepted.has(key) ||
        [...accepted.values()].some(
          (t) => dedupSim(t, row.titulo) >= SELECTION.titleSimilarity,
        ))
    ) {
      row.status = "duplicata_shadow";
      row.evidencia!.util = false;
    }
    if (row.status === "em_janela") accepted.set(key, row.titulo);
  }
  const novas = rows.filter(
      (r) => r.status === "em_janela" && r.tipo === "nova",
    ).length,
    recuperadas = accepted.size - novas;
  const c = net.tally,
    fontes = slots.map((x) => x.m);
  const partial =
    signal.aborted ||
    slots.reduce((n, x) => n + x.rows.length, 0) > rows.length ||
    fontes.some((f) =>
      [
        "cancelado",
        "orcamento_esgotado",
        "robots_indisponivel",
        "provedor_indisponivel",
      ].includes(f.resultado),
    );
  return {
    meta: {
      schema: 1,
      state: partial ? "parcial" : "concluido",
      fontes,
      tempo_total_ms: Math.max(0, now() - started),
      contagens: { candidatos: rows.length, novas, recuperadas },
      chamadas: { ops_total: c.exa + c.treg, exa: c.exa, treg: c.treg },
      custo: {
        ...c,
        treg_micro_conhecido: Math.round(c.treg_usd_conhecido * 1_000_000),
      },
    },
    rows,
  };
}
export async function runShadowStage(args: {
  sql: SqlLike;
  runId: string;
  doc: Row;
  promoted: boolean;
  deps: Deps;
}): Promise<string> {
  if (!args.promoted) {
    completeShadow(args.sql, args.runId, {
      meta: { state: "nao_executado" },
      rows: [],
    });
    return "nao_executado";
  }
  try {
    const out = await runShadow(args.doc, args.deps);
    completeShadow(args.sql, args.runId, out);
    return String(out.meta.state);
  } catch {
    completeShadow(args.sql, args.runId, {
      meta: { state: "falhou", motivo: "erro_interno" },
      rows: [],
    });
    return "falhou";
  }
}
