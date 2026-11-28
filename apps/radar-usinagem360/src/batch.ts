/** dedup.prepare_candidate_batch: une URLs canônicas do mesmo lote e limpa títulos antes do Jev e da saída. */

import { canonicalLink, cleanStoryTitle, curl } from "./text.js";

export interface OutRow {
  link: string;
  titulo: string;
  data: string | null;
  fontes: string[];
  nota: number;
  is_national: boolean;
  source_ids?: string[];
  date_only?: boolean;
  data_incerta?: boolean;
  categoria?: string;
  jev_dup?: Record<string, unknown>;
  [key: string]: unknown;
}

function mergeCandidate(prev: OutRow, row: OutRow): void {
  const fontes = [...(prev.fontes ?? [])];
  for (const n of row.fontes ?? []) if (!fontes.includes(n)) fontes.push(n);
  prev.fontes = fontes;
  if (String(row.titulo ?? "").length > String(prev.titulo ?? "").length)
    prev.titulo = row.titulo;
  const ids = (prev.source_ids ?? []).map(String).filter(Boolean);
  for (const sid of row.source_ids ?? [])
    if (sid && !ids.includes(sid)) ids.push(sid);
  if (ids.length) prev.source_ids = ids;
  if (!prev.data && row.data) {
    prev.data = row.data;
    if ("date_only" in row) prev.date_only = Boolean(row.date_only);
    if ("data_incerta" in row) prev.data_incerta = row.data_incerta;
  }
  if (typeof row.nota === "number" && row.nota > (prev.nota || 0))
    prev.nota = row.nota;
  if (row.is_national) prev.is_national = true;
  if (row.categoria && !prev.categoria) prev.categoria = row.categoria;
}

function collapse(rows: readonly OutRow[]): OutRow[] {
  const order: string[] = [];
  const grouped = new Map<string, OutRow>();
  const loose: OutRow[] = [];
  for (const raw of rows) {
    const row: OutRow = {
      ...raw,
      fontes: [...(raw.fontes ?? [])],
      ...(raw.source_ids ? { source_ids: [...raw.source_ids] } : {}),
    };
    row.titulo = cleanStoryTitle(String(row.titulo ?? ""), {
      sources: row.fontes.map(String),
      url: String(row.link ?? ""),
    });
    const link = canonicalLink(String(row.link ?? ""));
    if (link) row.link = link;
    const key = curl(row.link ?? "");
    if (!key) {
      loose.push(row);
      continue;
    }
    const prev = grouped.get(key);
    if (prev) {
      mergeCandidate(prev, row);
      continue;
    }
    grouped.set(key, row);
    order.push(key);
  }
  return [...order.map((k) => grouped.get(k)!), ...loose];
}

export function prepareCandidateBatch(
  items: readonly OutRow[],
  semData: readonly OutRow[],
): [OutRow[], OutRow[]] {
  const kept = collapse(items);
  const seen = new Set(kept.map((r) => curl(String(r.link ?? ""))));
  seen.delete("");
  const semKept: OutRow[] = [];
  for (const row of collapse(semData)) {
    const key = curl(String(row.link ?? ""));
    if (key && seen.has(key)) {
      const target = kept.find((it) => curl(String(it.link ?? "")) === key);
      if (target) mergeCandidate(target, row);
      continue;
    }
    semKept.push(row);
    if (key) seen.add(key);
  }
  return [kept, semKept];
}
