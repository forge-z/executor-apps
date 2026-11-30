// Recall scoring, free of the platform so tests and the ranking harness call the production code directly.

/** Weight of the normalised, query-centred cosine (see normalizedSemantic) next to the lexical score; both lie in [0, 1]. */
export const semanticWeight = 0.5;
/** Results scoring under half of the best one are dropped so weak matches do not pad the prompt. */
export const relativeFloor = 0.5;
/** A prefix match (limite/limites) counts this much of an exact word match. */
export const prefixWeight = 0.5;
/** Words shorter than this only match exactly. */
export const minimumPrefixLength = 4;
// Function words, plus the memory-request verbs Pi Bot's recall trigger always carries ("você se lembra…").
export const stopwords: ReadonlySet<string> = new Set([
  "a ao aos as com da das de do dos e em na nas no nos o os ou para por que se um uma",
  "eu me mim meu minha meus minhas voce voces te ele ela eles elas nosso nossa nossos nossas seu sua seus suas",
  "isso isto esse essa este esta aquele aquela qual quais quem onde quando como foi era ser sou tem ter ha",
  "ja nao sim mais muito sobre ate sem so num numa pelo pela pelos pelas entre tambem entao la aqui",
  "lembra lembro lembrar lembrou",
  "the an of and in to is for i me my we our us you your it its this that these those what which who where",
  "when how why was were be been are am do does did have has had about on at with from by as or not no",
  "remember recall",
].join(" ").split(" "));

export type RankFact = { key: string; text: string; revision: number };
/** A fact plus its unit-length embedding, when it has one and the query has one. */
export type RankRow = RankFact & { vector?: number[] };
export type ScoredFact = RankFact & {
  /** Per query word: 1 exact, prefixWeight for a prefix, 0 absent. */
  weights: number[];
  lexical: number;
  cosine: number | undefined;
  /** normalizedSemantic(cosine, center), before semanticWeight. */
  semantic: number;
  score: number;
};
export type Scoring = {
  queryWords: string[];
  /** Per query word: how many facts match it (exactly or by prefix). */
  df: number[];
  idf: number[];
  idfMass: number;
  /** Median cosine of this query over the facts that have a vector. */
  center: number;
  /** Candidates in rank order, before the floor and the limit. */
  matches: ScoredFact[];
  floor: number;
};

export function words(text: string): Set<string> {
  const normalized = text.normalize("NFKD").toLocaleLowerCase("pt-BR").replace(/\p{M}/gu, "");
  const tokens = normalized.match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(tokens.filter(token => !stopwords.has(token)));
}

export function matchWeight(token: string, tokens: Set<string>): number {
  if (tokens.has(token)) return 1;
  if (token.length < minimumPrefixLength) return 0;
  // Light morphology and abbreviated keys: limite/limites, backup/backups, pref/prefiro.
  for (const other of tokens) {
    if (other.length >= minimumPrefixLength && (other.startsWith(token) || token.startsWith(other))) return prefixWeight;
  }
  return 0;
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** BM25 idf of a query word that `df` of `total` facts contain. */
export function inverseDocumentFrequency(df: number, total: number): number {
  return Math.log(1 + (total - df + 0.5) / (df + 0.5));
}

/**
 * Cosine above the query's median, as a fraction of the most it can be above it: (cosine - center) / (1 - center),
 * clamped to [0, 1]. The raw margin only spans [0, 1 - center], so semanticWeight would otherwise mean less as the
 * median rises. A median within rounding of 1 leaves no range to divide by and contributes nothing.
 */
export function normalizedSemantic(cosine: number, center: number): number {
  const range = 1 - center;
  if (range <= 1e-9) return 0;
  return Math.min(1, Math.max(0, (cosine - center) / range));
}

/** Every component of the ranking, for callers that need to explain a result. */
export function score(rows: RankRow[], input: string, queryVector?: number[]): Scoring {
  const queryWords = [...words(input)];
  const scored = rows.map(row => {
    // The key is searched with the text; a word in both counts once.
    const tokens = words(row.key + " " + row.text);
    const { vector } = row;
    return {
      row,
      weights: queryWords.map(token => matchWeight(token, tokens)),
      cosine: queryVector && vector ? queryVector.reduce((sum, value, i) => sum + value * vector[i], 0) : undefined,
    };
  });
  // IDF over the current facts: a word many facts share (a key namespace, a common verb) weighs little.
  // A query word no fact contains keeps its (maximal) idf in the mass: matching one word of four is a quarter of
  // the evidence, not a full hit, so the semantic term can outrank it. Dividing every lexical score by the same
  // larger mass leaves lexical-only order and the relative floor unchanged.
  const df = queryWords.map((_, i) => scored.filter(({ weights }) => weights[i] > 0).length);
  const idf = df.map(count => inverseDocumentFrequency(count, rows.length));
  const idfMass = idf.reduce((sum, value) => sum + value, 0);
  // Vectors from one model share a baseline similarity; only cosine above this query's median counts.
  const center = median(scored.flatMap(({ cosine }) => cosine === undefined ? [] : [cosine]));
  const matches: ScoredFact[] = [];
  for (const { row, weights, cosine } of scored) {
    const lexical = idfMass > 0 ? weights.reduce((sum, weight, i) => sum + weight * idf[i], 0) / idfMass : 0;
    if (lexical === 0 && cosine === undefined) continue;
    const semantic = cosine === undefined ? 0 : normalizedSemantic(cosine, center);
    matches.push({
      key: row.key, text: row.text, revision: row.revision,
      weights, lexical, cosine, semantic, score: lexical + semanticWeight * semantic,
    });
  }
  matches.sort((a, b) => b.score - a.score || (b.cosine ?? 0) - (a.cosine ?? 0) || (a.key < b.key ? -1 : 1));
  const floor = (matches[0]?.score ?? 0) * relativeFloor;
  return { queryWords, df, idf, idfMass, center, matches, floor };
}

/** The matches rank() returns, with every component: at or above the floor, best first, at most `limit`. */
export function selected({ matches, floor }: Scoring, limit: number): ScoredFact[] {
  if ((matches[0]?.score ?? 0) === 0) return [];
  return matches.filter(match => match.score >= floor).slice(0, limit);
}

export function rank(rows: RankRow[], input: string, limit: number, queryVector?: number[]): RankFact[] {
  return selected(score(rows, input, queryVector), limit).map(({ key, text, revision }) => ({ key, text, revision }));
}
