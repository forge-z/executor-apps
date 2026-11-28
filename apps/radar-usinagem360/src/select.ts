/** Nota, filtros, fusão e seleção: port de score_text_category, merge_duplicates, is_known e select_items. */

import {
  KEYWORDS,
  NATIONAL_INDUSTRY_TERMS,
  NEGATIVE,
  SELECTION,
} from "./config.js";
import { foldText, titleSimilarity } from "./text.js";
import { isoBrt } from "./dates.js";

export interface Item {
  link: string;
  titulo: string;
  dataMs: number | null;
  fontes: string[];
  source_ids: string[];
  nota: number;
  is_national: boolean;
  description: string;
  canonical: string;
  title_norm: string;
  date_only: boolean;
  primary_source_id: string;
  data_incerta: boolean;
  categoria: string;
  date_via_page: boolean;
}

const SHORT_TERM = /^[a-z0-9]{1,4}$/;

export function termInText(term: string, textFolded: string): boolean {
  const needle = foldText(term).trim();
  if (!needle) return false;
  const compact = needle.replace(/[^a-z0-9]+/g, " ").trim();
  const token = compact.replace(/ /g, "");
  if (SHORT_TERM.test(token)) {
    return new RegExp(
      `(?<![a-z0-9])${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`,
    ).test(textFolded);
  }
  return (
    textFolded.includes(needle) ||
    textFolded.replace(/[^a-z0-9]+/g, " ").includes(compact)
  );
}

export function textHasAnyTerm(
  title: string,
  description: string,
  terms: readonly string[],
): boolean {
  const blob = foldText(`${title} ${description}`);
  const tokens = blob.replace(/[^a-z0-9]+/g, " ");
  for (const term of terms) {
    const text = SHORT_TERM.test(foldText(term)) ? tokens : blob;
    if (termInText(term, text)) return true;
  }
  return false;
}

export function scoreTextCategory(
  title: string,
  description: string,
): { score: number; category: string } {
  const blob = `${title} ${description}`;
  const folded = foldText(blob);
  const tokens = folded.replace(/[^a-z0-9]+/g, " ");
  let score = 0,
    category = "",
    best = -1;
  const hasNumber = /\d/.test(blob);
  for (const group of KEYWORDS) {
    if (group.requiresNumber && !hasNumber) continue;
    const money = new Set((group.moneyTerms ?? []).map((t) => foldText(t)));
    let matched = false,
      onlyMoney = true;
    for (const term of group.terms) {
      const text = SHORT_TERM.test(foldText(term)) ? tokens : folded;
      if (!termInText(term, text)) continue;
      matched = true;
      if (!money.has(foldText(term))) onlyMoney = false;
    }
    if (!matched) continue;
    if (
      money.size &&
      onlyMoney &&
      !textHasAnyTerm(title, description, NATIONAL_INDUSTRY_TERMS)
    )
      continue;
    score += group.weight;
    if (group.category && group.weight > best) {
      category = group.category;
      best = group.weight;
    }
  }
  for (const group of NEGATIVE)
    if (group.terms.some((t) => termInText(t, folded))) score -= group.weight;
  return { score, category };
}

export function passesIndustryFilter(item: Item): boolean {
  if (
    !(SELECTION.industryFilterSources as readonly string[]).includes(
      item.primary_source_id,
    )
  )
    return true;
  return textHasAnyTerm(item.titulo, item.description, NATIONAL_INDUSTRY_TERMS);
}

export function countsForNationalQuota(item: Item): boolean {
  if (!item.is_national) return false;
  const skip = foldText(item.primary_source_id || "").trim();
  const usable = NATIONAL_INDUSTRY_TERMS.filter(
    (t) => !skip || foldText(t).trim() !== skip,
  );
  if (!usable.length) return false;
  return textHasAnyTerm(item.titulo, item.description, usable);
}

function casefold(s: string): string {
  return s.toLowerCase();
}

function cmp(a: number | string, b: number | string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** item_sort_key: (-(nota+boost), -timestamp, título casefold, link). */
export function compareItems(a: Item, b: Item): number {
  const boost = SELECTION.priorityBoost;
  return (
    cmp(
      -(a.nota + (boost[a.primary_source_id] ?? 0)),
      -(b.nota + (boost[b.primary_source_id] ?? 0)),
    ) ||
    cmp(-(a.dataMs ?? 0) / 1000, -(b.dataMs ?? 0) / 1000) ||
    cmp(casefold(a.titulo), casefold(b.titulo)) ||
    cmp(a.link, b.link)
  );
}

export interface MergeDrop {
  item: Item;
  kept: Item;
}

/** merge_duplicates: União por URL canônica e similaridade de título ≥ limiar. */
export function mergeDuplicates(
  items: Item[],
  threshold = SELECTION.titleSimilarity,
): { merged: Item[]; drops: MergeDrop[] } {
  const parent = items.map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]!]!;
      x = parent[x]!;
    }
    return x;
  };
  const union = (a: number, b: number) => {
    const ra = find(a),
      rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };
  const byUrl = new Map<string, number>();
  items.forEach((it, i) => {
    if (!it.canonical) return;
    const prev = byUrl.get(it.canonical);
    if (prev !== undefined) union(prev, i);
    else byUrl.set(it.canonical, i);
  });
  for (let i = 0; i < items.length; i++) {
    if (!items[i]!.title_norm) continue;
    for (let j = i + 1; j < items.length; j++) {
      if (find(i) === find(j) || !items[j]!.title_norm) continue;
      if (titleSimilarity(items[i]!.titulo, items[j]!.titulo) >= threshold)
        union(i, j);
    }
  }
  const groups = new Map<number, number[]>();
  items.forEach((_, i) => {
    const r = find(i);
    groups.set(r, [...(groups.get(r) ?? []), i]);
  });
  const merged: Item[] = [];
  const drops: MergeDrop[] = [];
  for (const members of groups.values()) {
    const cluster = members.map((i) => items[i]!);
    cluster.sort(
      (a, b) =>
        cmp(a.dataMs === null ? 1 : 0, b.dataMs === null ? 1 : 0) ||
        cmp(-a.nota, -b.nota) ||
        cmp(-(a.dataMs ?? 0), -(b.dataMs ?? 0)) ||
        cmp(a.link, b.link),
    );
    const primary = cluster[0]!;
    const fontes: string[] = [],
      ids: string[] = [];
    for (const it of cluster) {
      for (const n of it.fontes) if (!fontes.includes(n)) fontes.push(n);
      for (const s of it.source_ids) if (!ids.includes(s)) ids.push(s);
    }
    const dated = cluster.find((it) => it.dataMs !== null) ?? primary;
    primary.fontes = fontes;
    primary.source_ids = ids;
    primary.is_national = cluster.some((it) => it.is_national);
    primary.nota = Math.max(...cluster.map((it) => it.nota));
    if (dated !== primary && primary.dataMs === null) {
      primary.dataMs = dated.dataMs;
      primary.date_only = dated.date_only;
      primary.date_via_page = dated.date_via_page;
    }
    if (!primary.categoria)
      primary.categoria = cluster.find((it) => it.categoria)?.categoria ?? "";
    merged.push(primary);
    for (const it of cluster.slice(1)) drops.push({ item: it, kept: primary });
  }
  return { merged, drops };
}

export interface KnownStory {
  url: string;
  title: string;
  title_norm: string;
  origem: string;
}

export function isKnown(
  item: Item,
  known: readonly KnownStory[],
  threshold = SELECTION.titleSimilarity,
): KnownStory | null {
  if (item.canonical) {
    const hit = known.find((s) => s.url && s.url === item.canonical);
    if (hit) return hit;
  }
  if (!item.title_norm) return null;
  for (const s of known) {
    if (!s.title_norm) continue;
    if (
      s.title_norm === item.title_norm ||
      titleSimilarity(item.titulo, s.title) >= threshold
    )
      return s;
  }
  return null;
}

export interface Selection {
  selected: Item[];
  notSelected: Array<{ item: Item; quota: string }>;
}

/** select_items com cota nacional (termo industrial), max_per_source, source_max e max_per_category. */
export function selectItems(items: Item[]): Selection {
  const ordered = [...items].sort(compareItems);
  const selected: Item[] = [];
  const counts = new Map<string, number>();
  const cat = new Map<string, number>();
  const caps = SELECTION.maxPerCategory;
  const limitFor = (sid: string) =>
    SELECTION.sourceMax[sid] ?? SELECTION.maxPerSource;
  const blocker = (it: Item): string => {
    if (
      (counts.get(it.primary_source_id) ?? 0) >= limitFor(it.primary_source_id)
    ) {
      return it.primary_source_id in SELECTION.sourceMax
        ? "source_max"
        : "max_per_source";
    }
    if (
      it.categoria &&
      caps[it.categoria] !== undefined &&
      (cat.get(it.categoria) ?? 0) >= caps[it.categoria]!
    )
      return "max_per_category";
    return "";
  };
  const add = (it: Item) => {
    selected.push(it);
    counts.set(
      it.primary_source_id,
      (counts.get(it.primary_source_id) ?? 0) + 1,
    );
    if (it.categoria) cat.set(it.categoria, (cat.get(it.categoria) ?? 0) + 1);
  };
  for (const it of ordered) {
    if (!countsForNationalQuota(it) || selected.includes(it) || blocker(it))
      continue;
    add(it);
    if (selected.filter(countsForNationalQuota).length >= SELECTION.minNational)
      break;
  }
  const reasons = new Map<Item, string>();
  for (const it of ordered) {
    if (selected.includes(it)) continue;
    if (selected.length >= SELECTION.maxItems) {
      reasons.set(it, "max_items");
      continue;
    }
    const why = blocker(it);
    if (why) {
      reasons.set(it, why);
      continue;
    }
    add(it);
  }
  const final = selected.slice(0, SELECTION.maxItems);
  const notSelected = ordered
    .filter((it) => !final.includes(it))
    .map((it) => ({ item: it, quota: reasons.get(it) ?? "max_items" }));
  return { selected: final, notSelected };
}

export function itemOutput(item: Item) {
  const out: Record<string, unknown> = {
    link: item.link,
    titulo: item.titulo,
    data: item.dataMs === null ? null : isoBrt(item.dataMs),
    fontes: [...item.fontes],
    nota: item.nota,
    is_national: item.is_national,
  };
  if (item.data_incerta) out.data_incerta = true;
  if (item.categoria) out.categoria = item.categoria;
  out.source_ids = [...item.source_ids];
  out.date_only = Boolean(item.date_only);
  return out;
}
