
/* Derived from lakafior/Dutch (DutchKit), Mozilla Public License 2.0.
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Accepts comma or dot decimals and Brazilian grouping before a decimal comma. */
export function parseMajorAmount(text: string): number | undefined {
  let value = text.trim();
  if (/^(?:\d+|\d{1,3}(?:\.\d{3})+),\d+$/.test(value)) {
    value = value.replaceAll(".", "").replace(",", ".");
  } else if (!/^\d+(?:\.\d+)?$/.test(value)) {
    return undefined;
  }
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : undefined;
}

export function roundHalfAwayFromZero(x: number): number {
  return x >= 0 ? Math.round(x) : -Math.round(-x);
}

/** A monetary amount as whole cents; splitting is exact and reconciles. */
export function moneyFromAmount(amount: number): number {
  return roundHalfAwayFromZero(amount * 100);
}

/** Divides cents in proportion to weights, summing back to exactly cents.
 * Leftover units go to the largest fractional remainder, ties by position. */
export function splitAmong(cents: number, weights: number[]): number[] {
  if (weights.length === 0 || weights.some(w => !(w > 0))) return [];
  const total = weights.reduce((a, b) => a + b, 0);
  const quotients = weights.map(w => Math.trunc(cents * w / total));
  const remainders = weights.map(w => Math.abs((cents * w) % total));
  let leftover = Math.abs(cents - quotients.reduce((a, b) => a + b, 0));
  const step = cents < 0 ? -1 : 1;
  const shares = [...quotients];
  const order = remainders.map((r, i) => ({ r, i }))
    .sort((a, b) => (a.r === b.r ? a.i - b.i : b.r - a.r));
  for (const item of order) {
    if (leftover <= 0) break;
    shares[item.i] += step;
    leftover -= 1;
  }
  return shares;
}

export type Participant = { id: string; name: string };
export type ExpenseEntry = { id: string; amountCents: number; payer: string; shares: Record<string, number> };

/** Divides one expense between its sharers, ordered by id for determinism. */
export function slicesFor(amountCents: number, shares: Record<string, number>): { participant: string; amountCents: number }[] {
  const sharers = Object.keys(shares).filter(k => shares[k] > 0).sort();
  const weights = sharers.map(k => shares[k]);
  const split = splitAmong(amountCents, weights);
  return sharers.map((k, i) => ({ participant: k, amountCents: split[i] ?? 0 }));
}

/** Use the same cent allocation and tie order in the preview and the saved expense. */
export function breakdown(nameById: ReadonlyMap<string, string>, amountCents: number, shares: Record<string, number>): string {
  return slicesFor(amountCents, shares)
    .map(s => (nameById.get(s.participant) ?? "?") + " " + (s.amountCents / 100).toFixed(2)).join(" · ");
}

/** Net position per roster member; unknown participants are ignored. */
export function balancesFor(expenses: ExpenseEntry[], roster: Participant[]): { participant: Participant; amountCents: number }[] {
  return summarizeExpenses(expenses, roster).balances;
}

/** Count every expense once, before applying the existing roster rules to balances. */
export function summarizeExpenses(expenses: Iterable<ExpenseEntry>, roster: Participant[]) {
  let expenseCount = 0;
  let totalSpentCents = 0;
  const known = new Map(roster.map(p => [p.id, p] as const));
  const net = new Map<string, number>();
  for (const p of roster) net.set(p.id, 0);
  for (const expense of expenses) {
    expenseCount++;
    totalSpentCents += expense.amountCents;
    const shareKeys = Object.keys(expense.shares)
      .filter(k => expense.shares[k] > 0 && known.has(k));
    if (!known.has(expense.payer) || shareKeys.length === 0) continue;
    net.set(expense.payer, (net.get(expense.payer) ?? 0) + expense.amountCents);
    const kept: Record<string, number> = {};
    for (const k of shareKeys) kept[k] = expense.shares[k];
    for (const slice of slicesFor(expense.amountCents, kept)) {
      net.set(slice.participant, (net.get(slice.participant) ?? 0) - slice.amountCents);
    }
  }
  const balances = [...net.entries()]
    .filter(([id]) => known.has(id))
    .map(([id, amountCents]) => ({ participant: known.get(id)!, amountCents }))
    .sort((a, b) => (a.amountCents === b.amountCents
      ? a.participant.name.localeCompare(b.participant.name)
      : b.amountCents - a.amountCents));
  return { expenseCount, totalSpentCents, balances };
}

/** Greedy largest-debtor-pays-largest-creditor; at most n-1 transfers. */
export function transfersFor(list: { participant: Participant; amountCents: number }[]): { from: Participant; to: Participant; amountCents: number }[] {
  const creditors = list.filter(b => b.amountCents > 0).map(b => ({ p: b.participant, remaining: b.amountCents }));
  const debtors = list.filter(b => b.amountCents < 0).map(b => ({ p: b.participant, remaining: -b.amountCents }));
  const out: { from: Participant; to: Participant; amountCents: number }[] = [];
  const largest = (entries: { p: Participant; remaining: number }[]) => {
    let best = 0;
    for (let i = 1; i < entries.length; i++) {
      if (entries[i].remaining > entries[best].remaining ||
          (entries[i].remaining === entries[best].remaining &&
           entries[i].p.name.localeCompare(entries[best].p.name) < 0)) best = i;
    }
    return best;
  };
  while (creditors.length > 0 && debtors.length > 0) {
    const ci = largest(creditors);
    const di = largest(debtors);
    const amount = Math.min(creditors[ci].remaining, debtors[di].remaining);
    if (!(amount > 0)) break;
    out.push({ from: debtors[di].p, to: creditors[ci].p, amountCents: amount });
    creditors[ci].remaining -= amount;
    debtors[di].remaining -= amount;
    if (creditors[ci].remaining === 0) creditors.splice(ci, 1);
    if (debtors[di].remaining === 0) debtors.splice(di, 1);
  }
  return out;
}

/** Converts a foreign amount once, at record time; never again. */
export function convertedCents(amountMajor: number, rate: number): number | undefined {
  if (!(rate > 0) || !Number.isFinite(rate) || !Number.isFinite(amountMajor) || amountMajor < 0) return undefined;
  return roundHalfAwayFromZero((amountMajor / rate) * 100);
}

/** Builds the amount fields for one payment mode, omitting inapplicable JSON keys. */
export function expenseAmountFields(amount: number | undefined, foreign?: { currency: string; rate: number | undefined }) {
  if (amount === undefined || !Number.isFinite(amount) || amount <= 0) throw new Error("invalid_amount");
  if (!foreign) {
    const cents = moneyFromAmount(amount);
    if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error("invalid_amount");
    return { amountMajor: amount };
  }

  const { rate } = foreign;
  if (rate === undefined || !Number.isFinite(rate) || rate <= 0) throw new Error("invalid_rate");
  const currency = foreign.currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("invalid_currency");
  const cents = convertedCents(amount, rate);
  if (cents === undefined || !Number.isSafeInteger(cents) || cents <= 0) throw new Error("invalid_foreign");
  return { foreignAmount: amount, foreignCurrency: currency, foreignRate: rate };
}

const adjectives = ["amber","aqua","azure","beige","blush","bronze","cerulean","coral","crimson","cyan","emerald","fuchsia","gold","indigo","ivory","jade","lavender","lilac","lime","magenta","maroon","mint","navy","olive","orange","peach","periwinkle","pink","plum","purple","red","rose","ruby","salmon","sapphire","scarlet","silver","tan","teal","turquoise","violet","white","yellow"];
const nouns = ["apple","avocado","banana","bear","bird","blueberry","breeze","cake","candle","cherry","cloud","cookie","crystal","daisy","dawn","dolphin","dragon","eagle","echo","falcon","feather","fire","flower","forest","fox","frog","galaxy","garden","gem","grape","harbor","honey","horizon","island","jelly","koala","lantern","lemon","lily","lotus","maple","meadow","melon","mist","monkey","moon","mountain","nova","oak","ocean","olive","opal","orange","orbit","owl","panda","peach","pearl","pepper","pine","planet","puma","rain","raven","river","robin","robot","rocket","rose","ruby","salad","sand","sapphire","snow","solar","spirit","star","stone","storm","sun","sunset","tiger","toast","topaz","tulip","turtle","valley","violet","water","whale","winter","wolf","xenon","yacht","zebra","zenith"];

/** Human-readable group labels, like "coral-lotus-pearl". Labels, not credentials. */
export function generateLabel(): string {
  const pick = (list: string[]) => list[Math.floor(Math.random() * list.length)] ?? list[0];
  return [pick(adjectives), pick(nouns), pick(nouns)].join("-");
}
