/** Parsers nativos: RSS/Atom (saxes), JSON (spec do triage.yaml) e HTML (parse5). Sem JavaScript da página. */

import { SaxesParser } from "saxes";
import { parse as parseHtml } from "parse5";
import { cleanText, unescapeHtml } from "./text.js";
import {
  brtDate,
  brtWallToMs,
  parsePublication,
  parsePublished,
  type Stamp,
} from "./dates.js";

export interface RawRow {
  title: string;
  url: string;
  date_raw: string;
  description: string;
}

// ---------------------------------------------------------------- RSS / Atom

interface FeedEntry {
  [field: string]: string;
}

function localName(name: string): string {
  return name.toLowerCase();
}

function resolve(url: string, base: string): string {
  try {
    return new URL(url.trim(), base).toString();
  } catch {
    return "";
  }
}

function entriesFromSax(xml: string): FeedEntry[] {
  const entries: FeedEntry[] = [];
  let current: FeedEntry | null = null;
  let depthInEntry = 0;
  let field: string | null = null;
  let buffer = "";
  const parser = new SaxesParser({ xmlns: false });
  parser.on("opentag", (tag) => {
    const name = localName(tag.name);
    if (!current && (name === "item" || name === "entry")) {
      current = {};
      depthInEntry = 0;
      return;
    }
    if (!current) return;
    depthInEntry += 1;
    if (depthInEntry === 1) {
      const attrs = tag.attributes as Record<string, string>;
      if (name === "link" && attrs.href) {
        const rel = (attrs.rel ?? "alternate").toLowerCase();
        if (rel === "alternate" && !current["link@href"])
          current["link@href"] = attrs.href;
      }
      field = name;
      buffer = "";
    }
  });
  const onText = (text: string) => {
    if (current && field && depthInEntry >= 1) buffer += text;
  };
  parser.on("text", onText);
  parser.on("cdata", onText);
  parser.on("closetag", (tag) => {
    const name = localName(tag.name);
    if (!current) return;
    if (depthInEntry === 0 && (name === "item" || name === "entry")) {
      entries.push(current);
      current = null;
      return;
    }
    if (depthInEntry === 1 && field) {
      if (!(field in current)) current[field] = buffer.trim();
      field = null;
    }
    depthInEntry -= 1;
  });
  parser.write(xml).close();
  return entries;
}

/** Feed RSS 2.0 / Atom. XML malformado devolve lista vazia (a fonte vira sem_itens_reconheciveis). */
export function parseFeed(xml: string, base: string): RawRow[] {
  let entries: FeedEntry[];
  try {
    entries = entriesFromSax(xml.trimStart());
  } catch {
    return [];
  }
  const rows: RawRow[] = [];
  for (const e of entries) {
    const link =
      e["link@href"] ||
      e.link ||
      (e.guid && /^https?:\/\//i.test(e.guid) ? e.guid : "") ||
      "";
    const url = link ? resolve(cleanText(link), base) : "";
    const title = cleanText(e.title ?? "");
    if (!url || !title) continue;
    rows.push({
      title,
      url,
      date_raw: (
        e.pubdate ||
        e["dc:date"] ||
        e.published ||
        e.updated ||
        e.date ||
        ""
      ).trim(),
      description: cleanText(
        e.description || e.summary || e.content || e["content:encoded"] || "",
      ),
    });
  }
  return rows;
}

// ---------------------------------------------------------------- JSON

export interface JsonSpec {
  items: string;
  title: string;
  url: string;
  date: string;
  description?: string;
}

function jsonPath(payload: unknown, path: string | undefined): unknown {
  if (!path) return payload;
  let cur: unknown = payload;
  for (const key of path.split(".")) {
    if (cur && typeof cur === "object" && !Array.isArray(cur))
      cur = (cur as Record<string, unknown>)[key];
    else return undefined;
  }
  return cur;
}

export function parseJsonFeed(
  text: string,
  spec: JsonSpec,
  base: string,
): RawRow[] {
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return [];
  }
  const list = jsonPath(payload, spec.items);
  if (!Array.isArray(list)) return [];
  const rows: RawRow[] = [];
  for (const row of list) {
    if (!row || typeof row !== "object") continue;
    const get = (k: string | undefined) => {
      const v = jsonPath(row, k);
      return typeof v === "string" ? v : "";
    };
    const url = resolve(get(spec.url), base);
    const title = cleanText(get(spec.title));
    if (!url || !title) continue;
    rows.push({
      title,
      url,
      date_raw: get(spec.date).trim(),
      description: cleanText(get(spec.description)),
    });
  }
  return rows;
}

// ---------------------------------------------------------------- HTML

interface HNode {
  nodeName: string;
  tagName?: string;
  attrs?: Array<{ name: string; value: string }>;
  childNodes?: HNode[];
  content?: HNode;
  value?: string;
  parentNode?: HNode | null;
}

function attr(node: HNode, name: string): string {
  return node.attrs?.find((a) => a.name === name)?.value ?? "";
}

function* walk(node: HNode): Generator<HNode> {
  yield node;
  for (const child of node.childNodes ?? []) yield* walk(child);
}

function textOf(node: HNode): string {
  let out = "";
  for (const n of walk(node))
    if (n.nodeName === "#text") out += ` ${n.value ?? ""}`;
  return out.replace(/\s+/g, " ").trim();
}

function documentOf(html: string): HNode {
  return parseHtml(html ?? "") as unknown as HNode;
}

const ASSET_PATH = /\.(pdf|jpe?g|png|gif|webp|svg|css|js|zip|xml|rss)$/i;

export interface ListingOptions {
  allowed_paths?: readonly string[];
  link_pattern?: string;
  max_links?: number;
}

function timeIn(node: HNode): string {
  for (const n of walk(node)) {
    if (n.tagName === "time") {
      const v = attr(n, "datetime").trim() || textOf(n);
      if (v) return v;
    }
  }
  return "";
}

/** Listagem HTML genérica: links da mesma origem dentro dos caminhos permitidos; data de <time> do mesmo cartão. */
export function parseHtmlListing(
  html: string,
  base: string,
  options: ListingOptions = {},
): RawRow[] {
  let baseUrl: URL;
  try {
    baseUrl = new URL(base);
  } catch {
    return [];
  }
  const doc = documentOf(html);
  const pattern = options.link_pattern
    ? new RegExp(options.link_pattern)
    : null;
  const allowed = (options.allowed_paths ?? []).map((p) =>
    p.replace(/\/+$/, ""),
  );
  const listingPath = baseUrl.pathname.replace(/\/+$/, "");
  const anchors: Array<{ node: HNode; url: URL }> = [];
  for (const n of walk(doc)) {
    if (n.tagName !== "a") continue;
    const href = attr(n, "href").trim();
    if (
      !href ||
      href.startsWith("#") ||
      /^(javascript|mailto|tel):/i.test(href)
    )
      continue;
    let url: URL;
    try {
      url = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") continue;
    if (url.hostname !== baseUrl.hostname) continue;
    const path = url.pathname.replace(/\/+$/, "");
    if (!path || path === listingPath || ASSET_PATH.test(path)) continue;
    if (
      allowed.length &&
      !allowed.some((p) => path.startsWith(p) && path.length > p.length)
    )
      continue;
    if (!allowed.length && path.split("/").filter(Boolean).length < 2) continue;
    if (pattern && !pattern.test(url.toString())) continue;
    anchors.push({ node: n, url });
  }
  const linkCount = (node: HNode) => {
    const set = new Set<string>();
    for (const n of walk(node)) if (n.tagName === "a") set.add(attr(n, "href"));
    return set.size;
  };
  const rows: RawRow[] = [];
  const seen = new Set<string>();
  const limit = Math.max(1, options.max_links ?? 40);
  for (const { node, url } of anchors) {
    url.hash = "";
    const key = url.toString();
    if (seen.has(key)) continue;
    const title = cleanText(textOf(node) || attr(node, "title"));
    if (title.length < 12) continue;
    let date = "";
    let cur: HNode | null | undefined = node.parentNode;
    for (
      let level = 0;
      cur && level < 3 && cur.nodeName !== "#document";
      level++
    ) {
      if (linkCount(cur) > 1 && level > 0) break;
      date = timeIn(cur);
      if (date) break;
      cur = cur.parentNode;
    }
    seen.add(key);
    rows.push({ title, url: key, date_raw: date, description: "" });
    if (rows.length >= limit) break;
  }
  return rows;
}

function hasClass(node: HNode, name: string): boolean {
  return attr(node, "class").split(/\s+/).includes(name);
}

function firstText(node: HNode, matches: (child: HNode) => boolean): string {
  for (const child of walk(node)) if (matches(child)) return textOf(child);
  return "";
}

export function parseAnfaveaListing(
  html: string,
  endpoint: string,
  maxLinks: number,
): RawRow[] {
  const origin = new URL(endpoint).origin;
  const rows: RawRow[] = [];
  const seen = new Set<string>();
  for (const card of walk(documentOf(html))) {
    if (!hasClass(card, "news-list-item")) continue;
    const literal =
      /^window\.location\s*=\s*(['"])(https:\/\/[^/\s'"@?#\\]+\/site\/imprensa-noticia\/[a-z0-9_-]+\/?)\1;?$/.exec(
        attr(card, "onclick").trim(),
      )?.[2];
    if (!literal) continue;
    const link = resolve(literal, endpoint);
    if (!link || new URL(link).origin !== origin || seen.has(link)) continue;
    const title = cleanText(firstText(card, (node) => node.tagName === "h4"));
    if (!title) continue;
    const date = /^(\d{2})\/(\d{2})\/(\d{2})$/.exec(
      firstText(card, (node) => hasClass(node, "news-list-date")),
    );
    const iso = date ? `20${date[3]}-${date[2]}-${date[1]}` : "";
    seen.add(link);
    rows.push({
      title,
      url: link,
      date_raw: parsePublication(iso) ? iso : "",
      description: "",
    });
    if (rows.length >= maxLinks) break;
  }
  return rows;
}

export function parseDnSolutionsListing(
  html: string,
  endpoint: string,
  maxLinks: number,
): RawRow[] {
  const detail = new URL("/eu/board/news/newsDetail.do", endpoint);
  const rows: RawRow[] = [];
  const seen = new Set<string>();
  for (const list of walk(documentOf(html))) {
    if (attr(list, "id") !== "list_body") continue;
    for (const anchor of walk(list)) {
      if (anchor.tagName !== "a") continue;
      const id = /^goDetail\('([0-9]+)'\);$/.exec(
        attr(anchor, "onclick").trim(),
      )?.[1];
      if (!id || seen.has(id)) continue;
      const title = cleanText(
        firstText(
          anchor,
          (node) => node.tagName === "strong" && hasClass(node, "tit"),
        ),
      );
      if (!title) continue;
      const date = firstText(
        anchor,
        (node) => node.tagName === "span" && hasClass(node, "date"),
      );
      const iso = /^\d{4}\.\d{2}\.\d{2}$/.test(date)
        ? date.replaceAll(".", "-")
        : "";
      const stamp = parsePublication(iso);
      detail.searchParams.set("boardSeq", id);
      seen.add(id);
      rows.push({
        title,
        url: detail.href,
        date_raw: stamp && brtDate(stamp.ms) === iso ? iso : "",
        description: "",
      });
      if (rows.length >= maxLinks) return rows;
    }
  }
  return rows;
}

// ---------------------------------------------------------------- Okuma JP

const META_REFRESH = /^\s*\d+\s*;\s*URL\s*=\s*(.+)$/i;
const OKUMA_NEWS_PATH = "/english/news/";

/** Caminho estritamente abaixo de algum prefixo permitido (fronteira de segmento: "/english/news/" não aceita "/english/newsletter/"). */
function deeperThanAllowed(
  path: string,
  allowedPaths: readonly string[],
): boolean {
  return allowedPaths.some((raw) => {
    const prefix = raw.endsWith("/") ? raw : `${raw}/`;
    return (
      prefix.startsWith("/") &&
      path.startsWith(prefix) &&
      path.length > prefix.length
    );
  });
}

/**
 * Alvo do `<meta http-equiv="refresh">` do índice da Okuma (ex.: `0; URL=./2026/`). Só referência relativa
 * (sem esquema, sem `//host`, sem barra invertida), resolvida contra `base`, mesma origem e caminho mais fundo
 * que algum `allowedPaths`. Qualquer outro caso: null. Função pura: não busca nada nem executa JS.
 */
export function okumaYearUrl(
  html: string,
  base: string,
  allowedPaths: readonly string[],
): string | null {
  let baseUrl: URL;
  try {
    baseUrl = new URL(base);
  } catch {
    return null;
  }
  let content: string | null = null;
  for (const n of walk(documentOf(html))) {
    if (
      n.tagName === "meta" &&
      attr(n, "http-equiv").trim().toLowerCase() === "refresh"
    ) {
      content = attr(n, "content");
      break;
    }
  }
  const m = content === null ? null : META_REFRESH.exec(content);
  if (!m) return null;
  let target = m[1]!.trim();
  const quoted = /^(['"])(.*)\1$/.exec(target);
  if (quoted) target = quoted[2]!.trim();
  if (!target || /[\s\\"'<>\x00-\x1f\x7f]/.test(target)) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("//"))
    return null;
  let url: URL;
  try {
    url = new URL(target, baseUrl);
  } catch {
    return null;
  }
  if (url.origin !== baseUrl.origin || url.username || url.password)
    return null;
  url.hash = "";
  return deeperThanAllowed(url.pathname, allowedPaths) ? url.toString() : null;
}

function firstDescendant(node: HNode, tag: string): HNode | undefined {
  for (const n of walk(node)) if (n !== node && n.tagName === tag) return n;
  return undefined;
}

/** Texto inline: nós de texto concatenados sem espaço extra (`68<sup>th</sup>` → `68th`); `<br>` vira espaço. */
function inlineText(node: HNode): string {
  let out = "";
  for (const n of walk(node)) {
    if (n.nodeName === "#text") out += n.value ?? "";
    else if (n.tagName === "br") out += " ";
  }
  return out;
}

/** Só os nós de texto diretos (o `<span class="label">` do `<dt>` não entra na data). */
function ownText(node: HNode): string {
  return (node.childNodes ?? [])
    .filter((c) => c.nodeName === "#text")
    .map((c) => c.value ?? "")
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/** Cartões `<dl><dt>24 Feb 2026<span class="label"></span></dt><dd><a href="...">Título</a></dd></dl>` da página do ano. */
export function parseOkumaCards(
  html: string,
  base: string,
  maxLinks: number,
): RawRow[] {
  let baseUrl: URL;
  try {
    baseUrl = new URL(base);
  } catch {
    return [];
  }
  const listingPath = baseUrl.pathname.replace(/\/+$/, "");
  const rows: RawRow[] = [];
  const seen = new Set<string>();
  for (const dl of walk(documentOf(html))) {
    if (dl.tagName !== "dl") continue;
    const dd = firstDescendant(dl, "dd");
    const anchor = dd && firstDescendant(dd, "a");
    if (!anchor) continue;
    const href = attr(anchor, "href").trim();
    if (!href) continue;
    let url: URL;
    try {
      url = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (
      url.protocol !== "https:" ||
      url.origin !== baseUrl.origin ||
      url.username ||
      url.password
    )
      continue;
    url.hash = "";
    const path = url.pathname;
    const trimmed = path.replace(/\/+$/, "");
    if (
      !path.startsWith(OKUMA_NEWS_PATH) ||
      path.length <= OKUMA_NEWS_PATH.length
    )
      continue;
    if (trimmed === listingPath || ASSET_PATH.test(trimmed)) continue;
    const key = url.toString();
    if (seen.has(key)) continue;
    const title = cleanText(inlineText(anchor));
    if (title.length < 12) continue;
    const dt = firstDescendant(dl, "dt");
    const date = dt ? ownText(dt) : "";
    seen.add(key);
    // parsePublished (com o formato só-dia 'D Mon YYYY'): é a mesma função que rowToItem usa via extractDateFromBlob.
    rows.push({
      title,
      url: key,
      date_raw: parsePublished(date) ? date : "",
      description: "",
    });
    if (rows.length >= maxLinks) break;
  }
  return rows;
}

// ---------------------------------------------------------------- Seco Tools

/**
 * Par título+link de artigo no HTML bruto (bloco `<noscript><div class="server-rendered">` ou payload escapado):
 * `<a ... href="/article/...">Título</a>`, aceitando `\"` e `<\/a>` e atributos extras antes/depois do href.
 */
const SECO_ARTICLE =
  /<a\b[^>]*?\shref\s*=\s*\\?(["'])((?:https?:\/\/[^\s"'\\<>/]+)?\/article\/[^\s"'\\<>]*)\\?\1[^>]*>((?:(?!<a\b)[\s\S]){0,2000}?)<\\?\/a\s*>/gi;

/** Listagem do Seco Tools: só pares de artigo do próprio host; sem data na listagem (itens vão para sem_data). */
export function parseSecoToolsListing(
  html: string,
  endpoint: string,
  maxLinks: number,
): RawRow[] {
  let base: URL;
  try {
    base = new URL(endpoint);
  } catch {
    return [];
  }
  const listingPath = base.pathname.replace(/\/+$/, "");
  const rows: RawRow[] = [];
  const seen = new Set<string>();
  for (const m of (html ?? "").matchAll(SECO_ARTICLE)) {
    let url: URL;
    try {
      url = new URL(unescapeHtml(m[2]!), base);
    } catch {
      continue;
    }
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.host !== base.host ||
      url.username ||
      url.password
    )
      continue;
    url.hash = "";
    const path = url.pathname.replace(/\/+$/, "");
    if (
      !path.startsWith("/article/") ||
      path === listingPath ||
      ASSET_PATH.test(path)
    )
      continue;
    const key = url.toString();
    if (seen.has(key)) continue;
    const title = cleanText(m[3]);
    if (title.length < 12) continue;
    seen.add(key);
    rows.push({ title, url: key, date_raw: "", description: "" });
    if (rows.length >= maxLinks) break;
  }
  return rows;
}

interface PageInfo {
  meta: Map<string, string>;
  scripts: string[];
  times: string[];
  h1: string;
  title: string;
  siemensDates: string[];
  bndesDates: string[];
}

function pageInfo(html: string): PageInfo {
  const info: PageInfo = {
    meta: new Map(),
    scripts: [],
    times: [],
    h1: "",
    title: "",
    siemensDates: [],
    bndesDates: [],
  };
  const doc = documentOf(html);
  for (const n of walk(doc)) {
    switch (n.tagName) {
      case "meta": {
        const key = (
          attr(n, "property") ||
          attr(n, "name") ||
          attr(n, "itemprop")
        ).toLowerCase();
        const content = attr(n, "content");
        if (key && content && !info.meta.has(key)) info.meta.set(key, content);
        break;
      }
      case "script":
        if (attr(n, "type").toLowerCase().includes("ld+json"))
          info.scripts.push(textOf(n));
        break;
      case "time": {
        const v = attr(n, "datetime").trim() || textOf(n);
        if (v) info.times.push(v);
        break;
      }
      case "h1":
        if (!info.h1) info.h1 = textOf(n);
        break;
      case "title":
        if (!info.title) info.title = textOf(n);
        break;
      case "span":
        if (
          attr(n, "class").split(/\s+/).includes("Date") &&
          attr(n, "data-original")
        )
          info.siemensDates.push(attr(n, "data-original"));
        break;
      case "li":
        if (isBndesDateItem(n)) info.bndesDates.push(cleanText(textOf(n)));
        break;
      default:
        break;
    }
  }
  return info;
}

function* walkJsonLd(node: unknown): Generator<Record<string, unknown>> {
  if (Array.isArray(node)) {
    for (const v of node) yield* walkJsonLd(v);
  } else if (node && typeof node === "object") {
    const rec = node as Record<string, unknown>;
    if ("@graph" in rec) yield* walkJsonLd(rec["@graph"]);
    yield rec;
  }
}

function* jsonLdPublished(scripts: string[]): Generator<string> {
  for (const s of scripts) {
    let payload: unknown;
    try {
      payload = JSON.parse(s);
    } catch {
      continue;
    }
    for (const rec of walkJsonLd(payload)) {
      const v = rec.datePublished;
      if (typeof v === "string" && v.trim()) yield v;
    }
  }
}

/** article_date.publication_stamp. structuredOnly: datePublished (JSON-LD) e depois article:published_time. */
export function publicationStamp(
  html: string,
  options: { structuredOnly: boolean; sourceId?: string },
): Stamp | null {
  let info: PageInfo;
  try {
    info = pageInfo(html);
  } catch {
    return null;
  }
  if (options.structuredOnly) {
    for (const raw of jsonLdPublished(info.scripts)) {
      const s = parsePublication(raw);
      if (s) return s;
    }
    return parsePublication(info.meta.get("article:published_time") ?? "");
  }
  for (const raw of info.times) {
    const s = parsePublication(raw);
    if (s) return s;
  }
  for (const key of [
    "article:published_time",
    "og:published_time",
    "datepublished",
  ]) {
    const s = parsePublication(info.meta.get(key) ?? "");
    if (s) return s;
  }
  const first = jsonLdPublished(info.scripts).next();
  if (!first.done) return parsePublication(first.value);
  if (info.meta.get("dc:type") === "c2_ct_press_release") {
    for (const raw of info.siemensDates) {
      const s = parsePublication(raw);
      if (s) return s;
    }
  }
  return options.sourceId === "bndes" ? bndesPostMeta(info.bndesDates) : null;
}

const hasToken = (node: HNode, token: string): boolean =>
  attr(node, "class").split(/\s+/).includes(token);

/** BNDES: li.post-meta-item.item-date direto em ul.post-meta, filho de div.post-content, fora de aside/nav/footer. */
function isBndesDateItem(li: HNode): boolean {
  if (!hasToken(li, "post-meta-item") || !hasToken(li, "item-date"))
    return false;
  const ul = li.parentNode;
  if (!ul || ul.tagName !== "ul" || !hasToken(ul, "post-meta")) return false;
  const box = ul.parentNode;
  if (!box || box.tagName !== "div" || !hasToken(box, "post-content"))
    return false;
  for (let a: HNode | null | undefined = li; a; a = a.parentNode) {
    if (a.tagName === "aside" || a.tagName === "nav" || a.tagName === "footer")
      return false;
  }
  return true;
}

/** "Publicado em DD/MM/YYYY às HH:mm" (horário de São Paulo). */
function bndesPostMeta(texts: string[]): Stamp | null {
  for (const text of texts) {
    const m =
      /^Publicado em (\d{2})\/(\d{2})\/(\d{4}) às (\d{2}):(\d{2})$/.exec(text);
    if (!m) continue;
    const [d, mo, y, hh, mm] = m.slice(1).map(Number) as [
      number,
      number,
      number,
      number,
      number,
    ];
    const probe = new Date(Date.UTC(y, mo - 1, d));
    if (
      probe.getUTCFullYear() !== y ||
      probe.getUTCMonth() !== mo - 1 ||
      probe.getUTCDate() !== d ||
      hh > 23 ||
      mm > 59
    )
      continue;
    return { ms: brtWallToMs(y, mo, d, hh, mm), dateOnly: false };
  }
  return null;
}

/** article_date.page_titles: og:title, h1, title. */
export function pageTitles(html: string): [string, string, string] {
  const info = pageInfo(html);
  return [info.meta.get("og:title") ?? "", info.h1, info.title];
}

const CHALLENGE =
  /^\s*(?:just a moment\b|attention required\b|access denied\b|(?:403 )?forbidden\b|verify (?:that )?you are human\b|checking your browser\b)/i;

/** script_sources.listing_check: status, corpo vazio ou página de desafio. */
export function listingCheck(body: string, status: number): string {
  if (status >= 400) return `http_${status}`;
  const text = (body ?? "").trim();
  if (!text) return "sem_itens_reconheciveis";
  const head = text.slice(0, 8000);
  if (CHALLENGE.test(text)) return "interstitial";
  const headings = head.matchAll(/<(title|h1)\b[^>]*>([\s\S]*?)<\/\1>/gi);
  for (const m of headings)
    if (CHALLENGE.test(cleanText(m[2] ?? ""))) return "interstitial";
  if (/cf-browser-verification|\/cdn-cgi\/challenge-platform\//i.test(head))
    return "interstitial";
  return "";
}
