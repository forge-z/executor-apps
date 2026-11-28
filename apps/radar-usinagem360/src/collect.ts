/**
 * Pipeline nativo do lote `news_latest.json` (port de run_collect + triage.run + patches da
 * pré-coleta). Só HTTP às origens vetadas; nada de busca externa, navegador ou proxy.
 */

import {
  DROP_CAPS,
  FAILURES,
  FETCH,
  SELECTION,
  TRACKING_PARAMS,
} from "./config.js";
import {
  brtDate,
  collectionWindow,
  extractDateFromBlob,
  inWindow,
  isoBrt,
} from "./dates.js";
import { createFetcher, RETRY_DELAY_MS, type FetchLike } from "./http.js";
import {
  SOURCES,
  REFUSED,
  sourceForAgent,
  sourceOrigins,
  type SourceDef,
} from "./inventory.js";
import {
  listingCheck,
  okumaYearUrl,
  pageTitles,
  parseAnfaveaListing,
  parseDnSolutionsListing,
  parseFeed,
  parseHtmlListing,
  parseJsonFeed,
  parseOkumaCards,
  parseSecoToolsListing,
  publicationStamp,
  type RawRow,
} from "./parsers.js";
import {
  countsForNationalQuota,
  isKnown,
  itemOutput,
  mergeDuplicates,
  passesIndustryFilter,
  scoreTextCategory,
  selectItems,
  type Item,
  type KnownStory,
} from "./select.js";
import { canonicalUrl, cleanText, normalizeTitle } from "./text.js";
import { prepareCandidateBatch, type OutRow } from "./batch.js";

export interface CollectDeps {
  fetch: FetchLike;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  signal?: AbortSignal;
  /** URLs canônicas dos lotes de D-1 a D-3. */
  priorUrls?: readonly string[];
  /** Dias consecutivos de falha até ontem, por fonte. */
  streaks?: Readonly<Record<string, number>>;
  /** Teto total da coleta (ms). Padrão fetch.total_timeout_seconds = 240 s. */
  totalDeadlineMs?: number;
}

interface Drop {
  title: string;
  link: string;
  source: string;
  motivo: string;
  [k: string]: unknown;
}
interface Failure {
  source_id: string;
  fonte: string;
  kind: string;
  detail: string;
}

interface SourceResult {
  source: SourceDef;
  items: Item[];
  failure: Failure | null;
  warnings: string[];
  drops: Drop[];
  coletados: number;
  datedViaPage: number;
}

const PORTAL_SPEC = {
  items: "results",
  title: "titulo",
  url: "url",
  date: "data_publicacao",
  description: "lead",
};
const NOT_NEWS = /\/(training|courses|solutions|products)\//i;

function isSlugTitle(title: string, link: string): boolean {
  let path = "";
  try {
    path = new URL(link).pathname;
  } catch {
    return false;
  }
  let slug = path.replace(/\/+$/, "").split("/").pop() ?? "";
  try {
    slug = decodeURIComponent(slug);
  } catch {
    /* mantém */
  }
  slug = slug.replace(/\.html?$/i, "");
  const text = title.trim();
  return Boolean(
    text &&
    /^[\x00-\x7f]*$/.test(text) &&
    text === text.toLowerCase() &&
    /\d|[-_]/.test(slug) &&
    normalizeTitle(text) === normalizeTitle(slug.replace(/[-_]/g, " ")),
  );
}

function rowToItem(row: RawRow, source: SourceDef): Item {
  const titulo = cleanText(row.title);
  const stamp = extractDateFromBlob(row.date_raw);
  const { score, category } = scoreTextCategory(titulo, row.description);
  return {
    link: row.url,
    titulo,
    dataMs: stamp ? stamp.ms : null,
    fontes: [source.nome],
    source_ids: [source.id],
    nota: score,
    is_national: source.is_national,
    description: row.description,
    canonical: canonicalUrl(row.url, TRACKING_PARAMS),
    title_norm: normalizeTitle(titulo),
    date_only: stamp ? stamp.dateOnly : false,
    primary_source_id: source.id,
    data_incerta: false,
    categoria: source.category || category,
    date_via_page: false,
  };
}

async function pool<T, R>(
  items: readonly T[],
  size: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.min(size, items.length) },
    async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    },
  );
  await Promise.all(workers);
  return out;
}

export async function runCollect(
  deps: CollectDeps,
): Promise<Record<string, unknown> & { date_brt: string }> {
  const startedAt = deps.now();
  const day = brtDate(startedAt);
  const window = collectionWindow(startedAt);
  const deadline = startedAt + (deps.totalDeadlineMs ?? FETCH.totalTimeoutMs);
  const detailDeadline = Math.min(
    deadline,
    startedAt + FETCH.detail.totalTimeoutMs,
  );
  const fetcher = createFetcher({
    fetch: deps.fetch,
    now: deps.now,
    sleep: deps.sleep,
    signal: deps.signal,
  });
  const streaks = deps.streaks ?? {};
  const avisos: string[] = [];

  const scriptSources = SOURCES.filter((s) => s.bucket === "script");
  const agentSources = SOURCES.filter((s) => s.bucket === "agent");
  for (const s of SOURCES.filter((x) => x.bucket === "excluded"))
    avisos.push(`fonte ${s.id} excluída da coleta (collection.exclude)`);

  async function collectSource(source: SourceDef): Promise<SourceResult> {
    const result: SourceResult = {
      source,
      items: [],
      failure: null,
      warnings: [],
      drops: [],
      coletados: 0,
      datedViaPage: 0,
    };
    const fail = (kind: string, detail: string) => {
      result.failure = {
        source_id: source.id,
        fonte: source.nome,
        kind,
        detail: detail.slice(0, 400),
      };
      return result;
    };
    if (source.parser === "gap")
      return fail(
        "parser_nativo_ausente",
        source.gap ?? "parser nativo não portado",
      );
    const origins = sourceOrigins(source);
    const res = await fetcher.get(source.endpoint, {
      allowedOrigins: origins,
      deadlineMs: deadline,
    });
    if (res.retried)
      result.warnings.push(
        `${source.id}: nova tentativa HTTP após ${RETRY_DELAY_MS / 1000} s (${res.retried} ×1)`,
      );
    if (!res.ok) return fail(res.kind, res.detail);
    const check = listingCheck(res.body, res.status);
    if (check === "interstitial")
      return fail(
        "interstitial",
        "HTTP retornou página de desafio em vez da listagem",
      );
    if (check === "sem_itens_reconheciveis")
      return fail(check, "HTTP retornou corpo vazio para a listagem");
    if (check) return fail(check, `HTTP ${res.status}`);
    let rows: RawRow[];
    if (source.parser === "rss")
      rows = parseFeed(res.body, res.finalUrl).slice(0, 200);
    else if (source.parser === "json_api")
      rows = parseJsonFeed(res.body, PORTAL_SPEC, res.finalUrl).filter(
        (r) =>
          !source.link_pattern || new RegExp(source.link_pattern).test(r.url),
      );
    else if (source.parser === "anfavea")
      rows = parseAnfaveaListing(
        res.body,
        source.endpoint,
        FETCH.crawlMaxLinks,
      );
    else if (source.parser === "dn_solutions")
      rows = parseDnSolutionsListing(
        res.body,
        source.endpoint,
        FETCH.crawlMaxLinks,
      );
    else if (source.parser === "okuma") {
      // Índice só tem meta refresh para o ano: uma requisição explícita ao alvo validado (nunca JS, nunca alvo absoluto).
      const target = okumaYearUrl(
        res.body,
        res.finalUrl,
        source.allowed_paths ?? [],
      );
      let page = { body: res.body, finalUrl: res.finalUrl };
      if (target) {
        const year = await fetcher.get(target, {
          allowedOrigins: origins,
          deadlineMs: deadline,
          accept: "text/html",
        });
        if (year.retried)
          result.warnings.push(
            `${source.id}: nova tentativa HTTP após ${RETRY_DELAY_MS / 1000} s (${year.retried} ×1)`,
          );
        if (!year.ok) return fail(year.kind, year.detail);
        page = year;
      }
      rows = parseOkumaCards(page.body, page.finalUrl, FETCH.crawlMaxLinks);
    } else if (source.parser === "seco")
      rows = parseSecoToolsListing(
        res.body,
        source.endpoint,
        FETCH.crawlMaxLinks,
      );
    else
      rows = parseHtmlListing(res.body, res.finalUrl, {
        allowed_paths: source.allowed_paths,
        link_pattern: source.link_pattern,
        max_links: FETCH.crawlMaxLinks,
      });
    result.coletados = rows.length;
    for (const row of rows) {
      const item = rowToItem(row, source);
      let path = "";
      try {
        path = new URL(item.link).pathname;
      } catch {
        path = "";
      }
      if (
        NOT_NEWS.test(path) ||
        ((path === "" || path === "/") && item.dataMs === null)
      ) {
        result.drops.push({
          title: item.titulo,
          link: item.link,
          source: source.nome,
          motivo: "nao_noticia",
        });
        continue;
      }
      result.items.push(item);
    }
    // Páginas de detalhe: só itens sem data (ou com título-slug), mesma origem vetada, teto por fonte.
    const listingOnly =
      source.parser === "anfavea" ||
      source.parser === "dn_solutions" ||
      source.parser === "okuma";
    const needDetail = listingOnly
      ? []
      : result.items
          .filter((it) => it.dataMs === null || isSlugTitle(it.titulo, it.link))
          .slice(0, FETCH.detail.maxItemsPerSource);
    await pool(needDetail, FETCH.detail.concurrency, async (it) => {
      const page = await fetcher.get(it.link, {
        allowedOrigins: origins,
        deadlineMs: detailDeadline,
        accept: "text/html",
      });
      if (page.retried)
        result.warnings.push(
          `${source.id}: nova tentativa HTTP após ${RETRY_DELAY_MS / 1000} s (${page.retried} ×1)`,
        );
      if (!page.ok) return;
      if (it.dataMs === null) {
        const stamp = publicationStamp(page.body, {
          structuredOnly: Boolean(source.structured_dates),
          sourceId: source.id,
        });
        if (stamp) {
          it.dataMs = stamp.ms;
          it.date_only = stamp.dateOnly;
          it.date_via_page = true;
          result.datedViaPage += 1;
        }
      }
      if (isSlugTitle(it.titulo, it.link)) {
        for (const value of pageTitles(page.body)) {
          const title = cleanText(value);
          if (title && !isSlugTitle(title, it.link)) {
            it.titulo = title;
            it.title_norm = normalizeTitle(title);
            const sc = scoreTextCategory(title, it.description);
            it.nota = sc.score;
            it.categoria = source.category || sc.category;
            break;
          }
        }
      }
    });
    result.items = result.items.filter((it) => {
      if (!isSlugTitle(it.titulo, it.link)) return true;
      result.drops.push({
        title: it.titulo,
        link: it.link,
        source: source.nome,
        motivo: "titulo_slug",
      });
      return false;
    });
    if (!result.items.length)
      return fail(
        "sem_itens_reconheciveis",
        "parser da listagem não encontrou itens reconhecíveis",
      );
    if (!result.items.some((it) => it.dataMs !== null)) {
      result.failure = {
        source_id: source.id,
        fonte: source.nome,
        kind: "sem_data",
        detail: listingOnly
          ? "sem data de publicação na listagem"
          : "sem data de publicação na listagem ou nos detalhes consultados",
      };
    }
    return result;
  }

  const fetched = await pool(scriptSources, FETCH.concurrency, async (s) => {
    try {
      return await collectSource(s);
    } catch (error) {
      const name =
        error && typeof error === "object" && "name" in error
          ? String((error as { name: unknown }).name)
          : "Error";
      return {
        source: s,
        items: [],
        failure: {
          source_id: s.id,
          fonte: s.nome,
          kind: "erro_parser",
          detail: `exceção ${name}`,
        },
        warnings: [],
        drops: [],
        coletados: 0,
        datedViaPage: 0,
      } satisfies SourceResult;
    }
  });

  const drops: Drop[] = [];
  let dated: Item[] = [];
  let undated: Item[] = [];
  for (const r of fetched) {
    avisos.push(...r.warnings);
    drops.push(...r.drops);
    for (const it of r.items) {
      if (it.dataMs === null) undated.push(it);
      else if (inWindow(it.dataMs, window)) dated.push(it);
      else
        drops.push({
          title: it.titulo,
          link: it.link,
          source: it.fontes[0] ?? "",
          motivo: "fora_janela",
          data: isoBrt(it.dataMs),
        });
    }
  }
  const dup = (d: { item: Item; kept: Item }) =>
    drops.push({
      title: d.item.titulo,
      link: d.item.link,
      source: d.item.fontes[0] ?? "",
      motivo: "duplicata",
      kept_link: d.kept.link,
      kept_source: d.kept.fontes[0] ?? "",
    });
  const m1 = mergeDuplicates(dated);
  dated = m1.merged;
  m1.drops.forEach(dup);
  const m2 = mergeDuplicates(undated);
  undated = m2.merged;
  m2.drops.forEach(dup);

  const before = dated.length + undated.length;
  const industry = (it: Item) => {
    if (passesIndustryFilter(it)) return true;
    drops.push({
      title: it.titulo,
      link: it.link,
      source: it.fontes[0] ?? "",
      motivo: "filtro_industrial",
    });
    return false;
  };
  dated = dated.filter(industry);
  undated = undated.filter(industry);
  const removed = before - dated.length - undated.length;
  if (removed)
    avisos.push(
      `filtro industrial removeu ${removed} item(ns) de ${[...SELECTION.industryFilterSources].sort().join(", ")}`,
    );

  const known: KnownStory[] = (deps.priorUrls ?? []).map((u) => ({
    url: canonicalUrl(u, TRACKING_PARAMS),
    title: "",
    title_norm: "",
    origem: "lote_anterior",
  }));
  const notKnown = (it: Item) => {
    const hit = isKnown(it, known);
    if (!hit) return true;
    drops.push({
      title: it.titulo,
      link: it.link,
      source: it.fontes[0] ?? "",
      motivo: "duplicata",
      kept_link: hit.url,
      kept_source: "lote D-1..D-3",
    });
    return false;
  };
  dated = dated.filter(notKnown);
  undated = undated.filter(notKnown);

  const { selected, notSelected } = selectItems(dated);
  for (const { item, quota } of notSelected)
    drops.push({
      title: item.titulo,
      link: item.link,
      source: item.fontes[0] ?? "",
      motivo: "nao_selecionado",
      quota,
    });
  const naCota = selected.filter(countsForNationalQuota).length;
  const nacionaisSel = selected.filter((it) => it.is_national).length;
  const faltando = Math.max(0, SELECTION.minNational - naCota);
  if (faltando) {
    avisos.push(
      `cota de nacionais não cumprida: faltaram ${faltando} (mínimo ${SELECTION.minNational}; ${naCota} com termo industrial, ${nacionaisSel} nacionais na shortlist, 0 vindos de sem_data com data_incerta)`,
    );
  }
  const semSorted = [...undated].sort(
    (a, b) =>
      b.nota - a.nota ||
      (a.titulo.toLowerCase() < b.titulo.toLowerCase()
        ? -1
        : a.titulo.toLowerCase() > b.titulo.toLowerCase()
          ? 1
          : 0) ||
      (a.link < b.link ? -1 : a.link > b.link ? 1 : 0),
  );
  for (const it of undated)
    drops.push({
      title: it.titulo,
      link: it.link,
      source: it.fontes[0] ?? "",
      motivo: "sem_data",
    });
  const semData = semSorted.slice(0, SELECTION.semDataLimit);

  const [items, semOut] = prepareCandidateBatch(
    selected.map(itemOutput) as OutRow[],
    semData.map(itemOutput) as OutRow[],
  );

  const failures = fetched
    .filter((r) => r.failure)
    .map((r) => {
      const streak = (streaks[r.source.id] ?? 0) + 1;
      return {
        ...r.failure!,
        consecutive_days: streak,
        marcada: streak >= FAILURES.consecutiveDays,
      };
    });
  const handoff = new Map<string, ReturnType<typeof sourceForAgent>>();
  for (const s of agentSources)
    handoff.set(s.id, sourceForAgent(s, "catalogo_agente", streaks[s.id] ?? 0));
  let dynamic = 0;
  for (const f of failures) {
    const src = scriptSources.find((s) => s.id === f.source_id);
    if (!src || handoff.has(f.source_id)) continue;
    handoff.set(f.source_id, sourceForAgent(src, f.kind, f.consecutive_days));
    dynamic += 1;
  }
  const fontesParaAgente = [...handoff.keys()]
    .sort()
    .map((k) => handoff.get(k)!);

  const porMotivo: Record<string, number> = {};
  const capped: Drop[] = [];
  const used: Record<string, number> = {};
  for (const d of drops) {
    porMotivo[d.motivo] = (porMotivo[d.motivo] ?? 0) + 1;
    const cap = DROP_CAPS[d.motivo] ?? 200;
    if ((used[d.motivo] ?? 0) < cap) {
      capped.push(d);
      used[d.motivo] = (used[d.motivo] ?? 0) + 1;
    }
  }
  const totais = Object.values(porMotivo).reduce((a, b) => a + b, 0);
  const truncado = capped.length < drops.length;
  if (truncado) avisos.push("descartados truncados no teto por motivo");

  const porFonte: Record<
    string,
    { coletados: number; no_lote: number; descartados: number; metodo: string }
  > = {};
  for (const r of fetched) {
    porFonte[r.source.id] = {
      coletados: r.coletados,
      no_lote: items.filter((it) => (it.source_ids ?? []).includes(r.source.id))
        .length,
      descartados: drops.filter((d) => d.source === r.source.nome).length,
      metodo: "http",
    };
  }

  const stats = {
    fontes_ativas: scriptSources.length,
    fontes_coleta_pulada: 0,
    fontes_excluidas: SOURCES.filter((s) => s.bucket === "excluded").length,
    fontes_ok: fetched.filter((r) => !r.failure).length,
    fontes_falha: failures.length,
    itens_brutos: fetched.reduce((a, r) => a + r.items.length, 0),
    itens_na_janela: dated.length,
    nacionais_na_janela: dated.filter((it) => it.is_national).length,
    itens_sem_data: undated.length,
    itens_selecionados: selected.length,
    nacionais_selecionados: nacionaisSel,
    nacionais_faltando: faltando,
    nacionais_de_sem_data: 0,
    cota_nacionais_cumprida: faltando === 0,
    vetadas_recusadas: REFUSED.length,
    itens_data_via_pagina: fetched.reduce((a, r) => a + r.datedViaPage, 0),
  };
  const { startMs: _s, endMs: _e, ...windowOut } = window;
  const finished = deps.now();
  return {
    schema_version: "1",
    routine: "noticias_precollect",
    date_brt: day,
    ready: stats.fontes_ok > 0 || items.length > 0 || semOut.length > 0,
    generated_at: isoBrt(finished),
    window: windowOut,
    items,
    sem_data: semOut,
    fontes_para_agente: fontesParaAgente,
    por_fonte: porFonte,
    descartados: capped,
    descartados_totais: totais,
    por_motivo: porMotivo,
    descartados_truncado: truncado,
    counts: {
      items: items.length,
      sem_data: semOut.length,
      flagged_jev: 0,
      ...stats,
      fontes_script: scriptSources.length,
      fontes_para_agente: fontesParaAgente.length,
      fontes_para_agente_dinamicas: dynamic,
    },
    cost_usd: 0,
    latency_s: { p50: null, p95: null },
    errors: [],
    avisos,
    jev: { jev_shadow: "skipped" },
    inputs: { published_posts: null, post_sources: [] },
    falhas: failures,
    vetadas_recusadas: REFUSED,
    stats: { ...stats, cost_usd_breakdown: { jev: 0, seletor: 0 } },
    tempo_total_ms: Math.round(finished - startedAt),
  };
}
