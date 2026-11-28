/** Texto e URL: port de triage.py (canonical_url, normalize_title...) e jev/dedup.py (canonical_link, clean_story_title). */

import { TRACKING_PARAMS } from "./config.js";

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  hellip: "…",
  laquo: "«",
  raquo: "»",
  aacute: "á",
  eacute: "é",
  iacute: "í",
  oacute: "ó",
  uacute: "ú",
  agrave: "à",
  acirc: "â",
  ecirc: "ê",
  ocirc: "ô",
  atilde: "ã",
  otilde: "õ",
  ccedil: "ç",
  uuml: "ü",
  ouml: "ö",
  auml: "ä",
  Aacute: "Á",
  Eacute: "É",
  Iacute: "Í",
  Oacute: "Ó",
  Uacute: "Ú",
  Atilde: "Ã",
  Otilde: "Õ",
  Ccedil: "Ç",
  Acirc: "Â",
  Ecirc: "Ê",
  Ocirc: "Ô",
  szlig: "ß",
  deg: "°",
  ordm: "º",
  ordf: "ª",
  reg: "®",
  trade: "™",
  copy: "©",
  euro: "€",
  bull: "•",
  middot: "·",
};

/** Subconjunto de html.unescape: entidades numéricas e as nomeadas comuns (lacuna: tabela HTML5 completa). */
export function unescapeHtml(value: string): string {
  return value.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);?/gi,
    (whole, body: string) => {
      if (body[0] === "#") {
        const code =
          body[1] === "x" || body[1] === "X"
            ? parseInt(body.slice(2), 16)
            : parseInt(body.slice(1), 10);
        if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff)
          return whole;
        try {
          return String.fromCodePoint(code);
        } catch {
          return whole;
        }
      }
      const named = NAMED_ENTITIES[body];
      return named ?? whole;
    },
  );
}

export function foldText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[^\x00-\x7f]/g, "")
    .toLowerCase();
}

export function normalizeTitle(value: string): string {
  return foldText(value)
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function cleanText(value: string | null | undefined): string {
  return unescapeHtml((value ?? "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function filteredQuery(search: string, drop: (key: string) => boolean): string {
  if (!search || search === "?") return "";
  const params = new URLSearchParams(search);
  const kept = new URLSearchParams();
  for (const [key, value] of params)
    if (!drop(key.toLowerCase())) kept.append(key, value);
  return kept.toString();
}

function hasEmptyPath(raw: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*(?:[?#]|$)/i.test(raw);
}

/** triage.canonical_url: host minúsculo, porta não padrão, sem utm_ e tracking_params, sem barra final e sem fragmento. */
export function canonicalUrl(
  raw: string,
  tracking: readonly string[] = TRACKING_PARAMS,
  base = "",
): string {
  if (!raw || typeof raw !== "string") return "";
  const text = unescapeHtml(raw.trim());
  let url: URL;
  try {
    url = base ? new URL(text, base) : new URL(text);
  } catch {
    return "";
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname)
    return "";
  const set = new Set(tracking.map((t) => t.toLowerCase()));
  const query = filteredQuery(
    url.search,
    (k) => k.startsWith("utm_") || set.has(k),
  );
  const absolute = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  let path = absolute && hasEmptyPath(text) ? "" : url.pathname;
  if (path !== "/" && path.endsWith("/")) path = path.replace(/\/+$/, "");
  const host = url.port ? `${url.hostname}:${url.port}` : url.hostname;
  return `${url.protocol}//${host}${path}${query ? `?${query}` : ""}`;
}

const DEDUP_TRACKING = new Set(TRACKING_PARAMS);

/** dedup.canonical_link: igual ao canonical_url, com caminho decodificado; texto inválido volta como veio. */
export function canonicalLink(raw: string): string {
  const text = (raw ?? "").trim();
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return text;
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname)
    return text;
  let path = hasEmptyPath(text) ? "" : url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    /* mantém codificado */
  }
  if (path.length > 1 && path.endsWith("/")) path = path.replace(/\/+$/, "");
  const query = filteredQuery(
    url.search,
    (k) => k.startsWith("utm_") || DEDUP_TRACKING.has(k),
  );
  const host = url.port ? `${url.hostname}:${url.port}` : url.hostname;
  return `${url.protocol}//${host}${path}${query ? `?${query}` : ""}`;
}

/** dedup.curl: chave de comparação sem esquema e sem www. */
export function curl(raw: string): string {
  const link = canonicalLink(raw ?? "");
  if (!link) return "";
  return link.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/+$/, "");
}

/** difflib.SequenceMatcher(None, a, b).ratio() sem heurística de junk (títulos < 200 caracteres). */
export function seqRatio(a: string, b: string): number {
  const total = a.length + b.length;
  if (!total) return 1;
  return (2 * matchingChars(a, 0, a.length, b, 0, b.length)) / total;
}

function matchingChars(
  a: string,
  alo: number,
  ahi: number,
  b: string,
  blo: number,
  bhi: number,
): number {
  let bestI = alo,
    bestJ = blo,
    bestSize = 0;
  let prev = new Map<number, number>();
  for (let i = alo; i < ahi; i++) {
    const next = new Map<number, number>();
    for (let j = blo; j < bhi; j++) {
      if (a[i] !== b[j]) continue;
      const k = (prev.get(j - 1) ?? 0) + 1;
      next.set(j, k);
      if (k > bestSize) {
        bestI = i - k + 1;
        bestJ = j - k + 1;
        bestSize = k;
      }
    }
    prev = next;
  }
  if (!bestSize) return 0;
  return (
    bestSize +
    matchingChars(a, alo, bestI, b, blo, bestJ) +
    matchingChars(a, bestI + bestSize, ahi, b, bestJ + bestSize, bhi)
  );
}

export function titleSimilarity(a: string, b: string): number {
  const left = normalizeTitle(a),
    right = normalizeTitle(b);
  if (!left || !right) return 0;
  if (left === right) return 1;
  return seqRatio(left, right);
}

/** dedup.sim (mesma normalização de dedup.norm). */
export function dedupSim(a: string, b: string): number {
  return titleSimilarity(a, b);
}

// ---------------------------------------------------------------- clean_story_title

const RELATIVE_PREFIX = new RegExp(
  String.raw`^(?:[A-ZÁÉÍÓÚÂÊÔÃÕÇ0-9][\p{L}\p{N}_.&'’/-]*(?:\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ0-9][\p{L}\p{N}_.&'’/-]*){0,5}\s+)?` +
    String.raw`há\s+\d+\s+(?:minutos?|horas?|dias?)(?![\p{L}\p{N}_])\s*[-–—|:]*\s*`,
  "iu",
);
const SITE_SEPS = [" | ", " - ", " – ", " — "];
const SITE_TAGLINE =
  /\s+-\s+[A-Z0-9][A-Za-z0-9&.]*\s+-\s+\S+(?:\s+\S+){2,}\s*$/;

function titleTokens(value: string): Set<string> {
  return new Set(foldText(value ?? "").match(/[a-z0-9]+/g) ?? []);
}

function sameSet(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}

function nameCores(value: string): string[] {
  const raw = String(value ?? "");
  return [raw, raw.replace(/\s*\([^)]*\)/g, " "), ...raw.split(/\s*[—–-]\s*/)];
}

function suffixIsSite(
  suffix: string,
  sources: readonly string[],
  url: string,
): boolean {
  const suf = titleTokens(suffix);
  if (!suf.size) return false;
  const coreSuffix = titleTokens(suffix.replace(/\s*\([^)]*\)/g, " "));
  for (const name of sources) {
    for (const core of nameCores(name)) {
      const tokens = titleTokens(core);
      if (!tokens.size) continue;
      if (
        sameSet(tokens, suf) ||
        (tokens.size >= 2 && sameSet(tokens, coreSuffix))
      )
        return true;
    }
  }
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    host = "";
  }
  if (host.startsWith("www.")) host = host.slice(4);
  if (!host) return false;
  const compact = foldText(suffix).replace(/[^a-z0-9]+/g, "");
  const label = host.split(".")[0] ?? "";
  return (
    compact.length >= 6 &&
    (compact === label || compact === host.replace(/\./g, ""))
  );
}

function isCapsSection(label: string): boolean {
  const text = label.trim();
  if (!text || text.length > 32 || text.split(/\s+/).length > 4) return false;
  const letters = [...text].filter((ch) => /\p{L}/u.test(ch)).length;
  return (
    letters >= 2 && text === text.toUpperCase() && text !== text.toLowerCase()
  );
}

function stripCapsSection(input: string): string {
  let text = input;
  while (text.includes(" | ")) {
    const at = text.indexOf(" | ");
    const label = text.slice(0, at);
    const rest = text.slice(at + 3).trim();
    if (!rest || !isCapsSection(label) || rest.split(/\s+/).length < 3) break;
    if (![...rest].some((ch) => /\p{Ll}/u.test(ch))) break;
    text = rest;
  }
  return text;
}

function stripEdges(text: string, chars: string): string {
  let s = 0,
    e = text.length;
  while (s < e && chars.includes(text[s]!)) s++;
  while (e > s && chars.includes(text[e - 1]!)) e--;
  return text.slice(s, e);
}

export function cleanStoryTitle(
  title: string,
  options: { sources?: readonly string[]; url?: string } = {},
): string {
  let text = (title ?? "").replace(/\s+/g, " ").trim();
  text = stripCapsSection(text);
  text = text.replace(RELATIVE_PREFIX, "").trim();
  text = stripCapsSection(text);
  const tagline = SITE_TAGLINE.exec(text);
  if (tagline && tagline.index >= 12)
    text = text.slice(0, tagline.index).trim();
  const names = (options.sources ?? []).map(String).filter((n) => n.trim());
  for (const sep of SITE_SEPS) {
    const at = text.lastIndexOf(sep);
    if (at < 0) continue;
    const left = text.slice(0, at).trim();
    const right = text.slice(at + sep.length).trim();
    if (!left || !right) continue;
    const words = right.split(/\s+/).length;
    const shortPipe =
      sep === " | " && right.length <= 80 && words >= 1 && words <= 4;
    if (shortPipe || suffixIsSite(right, names, options.url ?? "")) {
      text = left;
      break;
    }
  }
  return stripEdges(text.trim(), " -|");
}
