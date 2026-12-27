// Ranking harness over the 12 production facts (tests/fixtures/local-memory.json, not committed).
// Run after a build (npm test builds):  node tests/ranking-baseline.mjs [--diagnose Q1,Q6,Q14] [--per-query]
//
// What is real here: the LEXICAL path. With no OpenAI key on this machine the semantic half cannot be measured;
// for it this script prints only vector-free arithmetic (the cosine excess a fact WOULD need), never a quality
// number. Mechanism tests with hand-built vectors live in tests/ranking-synthetic.test.mjs and say so.
//
// Ablations are recomputed here from the exported primitives (words, matchWeight, idf, constants). Before
// printing anything the script checks that one variant reproduces the production rank() on every query, so
// the "before" column cannot silently drift from the code it describes.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  inverseDocumentFrequency, matchWeight, median, minimumPrefixLength, normalizedSemantic, prefixWeight, rank,
  relativeFloor, score, semanticWeight, words,
} from '../build/src/rank.js';

// The real fixture holds personal data (names, app ids, URLs) and is never committed.
// Without it the harness is inert: tests skip, nothing is asserted against a missing file.
let loaded = null;
try {
  loaded = JSON.parse(readFileSync(new URL('./fixtures/local-memory.json', import.meta.url), 'utf8'));
} catch {
  loaded = null;
}
export const hasFixture = loaded !== null;
export const fixture = loaded ?? { facts: [], queries: [], adversarial: [] };
export const limit = 5;

// Each variant changes ONE thing relative to `base`: the lexical path of origin/main c76e10e, with the semantic term
// computed by the exported normalizedSemantic() exactly as src/rank.ts does now.
// H1 query words no fact contains keep idf(df=0) in the mass; H2 lexical times matched/all query words;
// H3 heavier semantic term; H4 lower or no relative floor.
const base = { unmatched: 'ignored', coverage: false, semanticWeight: 0.5, centred: true, relativeFloor: 0.5, lexicalFilter: true };
export const variants = {
  base,
  'H1 count unmatched': { ...base, unmatched: 'counted' },
  'H2 x coverage': { ...base, coverage: true },
  'H3 w=1.0': { ...base, semanticWeight: 1 },
  'H3 w=2.0': { ...base, semanticWeight: 2 },
  'H4 floor=0': { ...base, relativeFloor: 0 },
  'H4 floor=0.25': { ...base, relativeFloor: 0.25 },
};

/** Full breakdown of one variant: every component the report quotes. `cosines` maps key -> cosine (synthetic only). */
export function components(facts, query, variant, cosines) {
  const queryWords = [...words(query)];
  const rows = facts.map(fact => {
    const tokens = words(fact.key + ' ' + fact.text);
    return { ...fact, weights: queryWords.map(token => matchWeight(token, tokens)), cosine: cosines?.[fact.key] };
  });
  const df = queryWords.map((_, i) => rows.filter(row => row.weights[i] > 0).length);
  const idf = df.map(count => count === 0 && variant.unmatched === 'ignored' ? 0 : inverseDocumentFrequency(count, facts.length));
  const idfMass = idf.reduce((sum, value) => sum + value, 0);
  const center = variant.centred ? median(rows.flatMap(row => row.cosine === undefined ? [] : [row.cosine])) : 0;
  const scored = [];
  for (const row of rows) {
    let lexical = idfMass > 0 ? row.weights.reduce((sum, weight, i) => sum + weight * idf[i], 0) / idfMass : 0;
    if (variant.coverage && queryWords.length) lexical *= row.weights.filter(weight => weight > 0).length / queryWords.length;
    if (variant.lexicalFilter && lexical === 0 && row.cosine === undefined) continue;
    const semantic = row.cosine === undefined ? 0 : normalizedSemantic(row.cosine, center);
    scored.push({ ...row, lexical, semantic, score: lexical + variant.semanticWeight * semantic });
  }
  scored.sort((a, b) => b.score - a.score || (b.cosine ?? 0) - (a.cosine ?? 0) || (a.key < b.key ? -1 : 1));
  const top = scored[0]?.score ?? 0;
  const floor = top * variant.relativeFloor;
  const results = top === 0 ? [] : scored.filter(row => row.score >= floor).slice(0, limit);
  return { queryWords, df, idf, idfMass, center, scored, floor, results: results.map(row => row.key) };
}

export function ranked(facts, query, variant) {
  return components(facts, query, variant).results;
}

// Code-equivalence probe only (not quality): deterministic pseudo-random cosines in [0.1, 0.6) per (query, fact).
// Lexical mode alone cannot tell `base` from H1 apart (H1 rescales every lexical score by the same factor).
function probeCosine(query, key) {
  let h = 2166136261;
  for (const char of query + '|' + key) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  return 0.1 + 0.5 * ((h >>> 0) / 2 ** 32);
}
export function unitVectors(facts, cosines) {
  const dimensions = facts.length + 1;
  const query = Array.from({ length: dimensions }, (_, i) => i === 0 ? 1 : 0);
  const rows = facts.map((fact, i) => {
    const v = new Array(dimensions).fill(0);
    v[0] = cosines[fact.key];
    v[i + 1] = Math.sqrt(1 - cosines[fact.key] ** 2);
    return { ...fact, vector: v };
  });
  return { query, rows };
}

/** Name of the variant that reproduces production rank() on every fixture query, lexical and probe-vector, or undefined. */
export function productionVariant() {
  const all = [...fixture.queries, ...fixture.adversarial];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  return Object.entries(variants).find(([, variant]) => all.every(({ query }) => {
    if (!same(ranked(fixture.facts, query, variant), rank(fixture.facts, query, limit).map(fact => fact.key))) return false;
    const cosines = Object.fromEntries(fixture.facts.map(fact => [fact.key, probeCosine(query, fact.key)]));
    const { query: vector, rows } = unitVectors(fixture.facts, cosines);
    const actual = rank(rows, query, limit, vector).map(fact => fact.key);
    // Recompute the cosine exactly as production does, so float rounding cannot split the two.
    const exact = Object.fromEntries(rows.map(row => [row.key, vector.reduce((sum, value, i) => sum + value * row.vector[i], 0)]));
    return same(components(fixture.facts, query, variant, exact).results, actual);
  }))?.[0];
}

/** precision@1; precision@5 as tests/relevance.test.mjs defines it (relevant / returned, 0 when empty); recall@5. */
export function measure(queries, rankQuery) {
  const rows = queries.map(({ id, query, expected }) => {
    const keys = rankQuery(query);
    return { id, query, expected, keys, top1: keys[0] === expected, top5: keys.includes(expected) };
  });
  const n = rows.length;
  return {
    rows,
    precisionAt1: rows.filter(row => row.top1).length / n,
    precisionAt5: rows.reduce((sum, row) => sum + (row.keys.length ? Number(row.top5) / row.keys.length : 0), 0) / n,
    recallAt5: rows.filter(row => row.top5).length / n,
    top1: rows.filter(row => row.top1).length, top5: rows.filter(row => row.top5).length, n,
  };
}

/** Words (exact or prefix) a query shares with its own target fact; the adversarial set must have none. */
export function sharedWithTarget({ query, expected }) {
  const fact = fixture.facts.find(row => row.key === expected);
  const tokens = words(fact.key + ' ' + fact.text);
  return [...words(query)].filter(token => matchWeight(token, tokens) > 0);
}

/**
 * Vector-free semantic arithmetic for one query, with s = normalizedSemantic(cosine, median) for each fact.
 * toSurvive: smallest s_expected that clears the relative floor even if the top fact's own s is 0.
 * toWin: smallest (s_expected - s_strongest) that puts the expected fact first.
 * Both are lower bounds; s lies in [0, 1].
 */
export function semanticNeed(query, expected, variant) {
  const c = components(fixture.facts, query, { ...variant, lexicalFilter: false });
  const mine = c.scored.find(row => row.key === expected);
  const best = c.scored.find(row => row.key !== expected);
  const w = variant.semanticWeight;
  const top = Math.max(mine.lexical, best.lexical);
  return {
    expectedLexical: mine.lexical, rival: best.key, rivalLexical: best.lexical,
    toSurvive: Math.max(0, (variant.relativeFloor * top - mine.lexical) / w),
    toWin: (best.lexical - mine.lexical) / w,
  };
}

const f3 = value => value.toFixed(3);
const pct = (hits, n) => `${hits}/${n} = ${f3(hits / n)}`;

function printDiagnosis(id, variant, label) {
  const q = [...fixture.queries, ...fixture.adversarial].find(row => row.id === id);
  const c = components(fixture.facts, q.query, { ...variant, lexicalFilter: false });
  const winner = c.scored[0];
  const mine = c.scored.find(row => row.key === q.expected);
  console.log(`\n${id} [${label}] ${JSON.stringify(q.query)}  expected=${q.expected}`);
  console.log(`  query words: ${c.queryWords.join(', ')}   facts N=${fixture.facts.length}  idfMass=${f3(c.idfMass)}`);
  console.log('  word              df   idf    w(expected)  w(winner)');
  c.queryWords.forEach((word, i) => console.log(
    `  ${word.padEnd(16)} ${String(c.df[i]).padStart(3)}  ${f3(c.idf[i])}  ${String(mine.weights[i]).padStart(10)}  ${String(winner.weights[i]).padStart(9)}`));
  for (const [role, row] of [['winner', winner], ['expected', mine]]) {
    console.log(`  ${role.padEnd(8)} ${row.key.padEnd(32)} lexical=${f3(row.lexical)} semantic-term=n/a(lexical mode) score=${f3(row.score)}`);
  }
  console.log(`  floor = ${variant.relativeFloor} x ${f3(winner.score)} = ${f3(c.floor)}  -> expected ${mine.score >= c.floor && mine.score > 0 ? 'survives' : 'DROPPED'} in lexical mode`);
  const need = semanticNeed(q.query, q.expected, variant);
  console.log(`  semantic mode (no vectors, arithmetic only): expected needs s >= ${f3(need.toSurvive)} to clear the floor, ` +
    `and s_expected - s_${need.rival} > ${f3(need.toWin)} to rank first (s = (cosine - median) / (1 - median), in [0, 1])`);
  console.log(`  results: ${c.results.join(', ') || '(none)'}`);
}

function main() {
  if (!hasFixture) {
    console.error('Ranking requires the optional local fixture tests/fixtures/local-memory.json. No measurements performed.');
    process.exitCode = 1;
    return;
  }
  const args = process.argv.slice(2);
  const production = productionVariant();
  if (!production) {
    console.error('No harness variant reproduces production rank(); the ablation model has drifted from src/rank.ts.');
    process.exit(1);
  }
  console.log(`production rank() == harness variant "${production}" on all ${fixture.queries.length + fixture.adversarial.length} queries`);
  console.log(`constants: semanticWeight=${semanticWeight} relativeFloor=${relativeFloor} prefixWeight=${prefixWeight} minimumPrefixLength=${minimumPrefixLength}`);

  const leaks = fixture.adversarial.flatMap(q => sharedWithTarget(q).map(word => `${q.id}:${word}`));
  console.log(`adversarial words shared with their target fact: ${leaks.join(', ') || 'none'}`);

  const before = variants.base;
  const after = variants[production];
  const sets = [['USER 28 (written after reading the facts)', fixture.queries], ['ADVERSARIAL 10 (mine, no shared words)', fixture.adversarial]];

  console.log('\n== LEXICAL MODE (real, no provider): before = origin/main, after = production now ==');
  for (const [label, queries] of sets) {
    const b = measure(queries, query => ranked(fixture.facts, query, before));
    const a = measure(queries, query => rank(fixture.facts, query, limit).map(fact => fact.key));
    if (args.includes('--per-query')) {
      console.log(`\n${label}\n  id   exp@1 b/a  in5 b/a  before -> after`);
      b.rows.forEach((row, i) => {
        const x = a.rows[i];
        const mark = value => value ? 'Y' : '-';
        const live = fixture.queries.find(q => q.id === row.id)?.observedLiveTop3;
        console.log(`  ${row.id.padEnd(4)} ${mark(row.top1)}/${mark(x.top1)}        ${mark(row.top5)}/${mark(x.top5)}      ` +
          `[${row.keys.join(', ')}] -> [${x.keys.join(', ')}]  expected ${row.expected}${live ? `  live-semantic [${live.join(', ')}]` : ''}`);
      });
    }
    console.log(`TOTALS ${label}`);
    console.log(`  before: P@1 ${pct(b.top1, b.n)}  P@5 ${f3(b.precisionAt5)}  R@5 ${pct(b.top5, b.n)}`);
    console.log(`  after:  P@1 ${pct(a.top1, a.n)}  P@5 ${f3(a.precisionAt5)}  R@5 ${pct(a.top5, a.n)}`);
  }

  console.log('\n== ABLATION, lexical mode (real) ==');
  console.log('variant         | user28 P@1  P@5   R@5  | adv10 P@1  P@5   R@5');
  for (const [name, variant] of Object.entries(variants)) {
    const [u, v] = sets.map(([, queries]) => measure(queries, query => ranked(fixture.facts, query, variant)));
    console.log(`${name.padEnd(15)} | ${f3(u.precisionAt1)} ${f3(u.precisionAt5)} ${f3(u.recallAt5)} | ${f3(v.precisionAt1)} ${f3(v.precisionAt5)} ${f3(v.recallAt5)}`);
  }

  console.log('\n== ABLATION, semantic arithmetic (no vectors): s gap the expected fact needs to rank first ==');
  console.log('(s = normalizedSemantic(cosine, median) in [0, 1]; gap = s_expected - s_rival must exceed this; negative = lexical lead the rival must overcome)');
  const names = Object.keys(variants);
  console.log('id   ' + names.map(name => name.padStart(14)).join(' ') + '   (0.000 = lexical tie)');
  for (const [, queries] of sets) {
    for (const q of queries) {
      console.log(q.id.padEnd(4) + ' ' + names.map(name => f3(semanticNeed(q.query, q.expected, variants[name]).toWin).padStart(14)).join(' '));
    }
  }
  console.log('\n== ABLATION, the three live failures: s the expected fact needs just to clear the floor ==');
  for (const [name, variant] of Object.entries(variants)) {
    console.log(`${name.padEnd(15)} | ` + ['Q1', 'Q6', 'Q14'].map(id => {
      const q = fixture.queries.find(row => row.id === id);
      const need = semanticNeed(q.query, q.expected, variant);
      return `${id} L=${f3(need.expectedLexical)} vs ${f3(need.rivalLexical)} survive>=${f3(need.toSurvive)}`;
    }).join('  '));
  }

  console.log('\n== LIVE-IMPLIED (real): what your semantic observations force, if the live app ran origin/main ==');
  console.log('(for every pair the live list puts in order X above Y: s_X - s_Y > (L_Y - L_X) / semanticWeight; and every listed fact cleared the floor)');
  for (const q of fixture.queries) {
    const c = components(fixture.facts, q.query, { ...before, lexicalFilter: false });
    const L = key => c.scored.find(row => row.key === key).lexical;
    const live = q.observedLiveTop3;
    const lexicalTop = c.scored[0];
    const notes = [];
    if (live[0] !== lexicalTop.key && lexicalTop.lexical > L(live[0])) {
      notes.push(`top-1 overturn: s_${live[0]} - s_${lexicalTop.key} > ${f3((lexicalTop.lexical - L(live[0])) / before.semanticWeight)}`);
    }
    // The fact listed first sets the floor; a listed fact with less lexical needs s >= (floor - L) / w even if s_top = 0.
    const topLexical = L(live[0]);
    for (const key of live.slice(1)) {
      const need = (before.relativeFloor * topLexical - L(key)) / before.semanticWeight;
      if (need > 0) notes.push(`${key} listed => s >= ${f3(need)}${need >= 1 ? ' (needs cosine - median >= 1: UNREACHABLE)' : ''}`);
    }
    if (notes.length) console.log(`  ${q.id.padEnd(4)} ${notes.join('; ')}`);
  }

  const diagnose = args.includes('--diagnose') ? args[args.indexOf('--diagnose') + 1].split(',') : ['Q1', 'Q6', 'Q14'];
  console.log('\n== DIAGNOSIS ==');
  for (const id of diagnose) {
    printDiagnosis(id, before, 'before');
    if (production !== 'base') printDiagnosis(id, after, 'after');
  }
  // The production scorer's own breakdown, so the diagnosis is not only the harness's reimplementation.
  for (const id of diagnose) {
    const q = [...fixture.queries, ...fixture.adversarial].find(row => row.id === id);
    const s = score(fixture.facts, q.query);
    console.log(`  production score() ${id}: idf=[${s.idf.map(f3).join(', ')}] top=${s.matches.slice(0, 3).map(m => `${m.key}:${f3(m.score)}`).join(' ')} floor=${f3(s.floor)}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
