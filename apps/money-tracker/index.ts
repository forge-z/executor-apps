import { query, mutation, type QueryContext, type MutationContext, array, defineApp, object, string, number, router } from "apps";
import { balancesFor, convertedCents, generateLabel, moneyFromAmount, slicesFor, transfersFor, type ExpenseEntry, type Participant } from "./dutchkit.js";
import { Expense, Group, Member, SummaryOut } from "./schema.js";

const requirements = {};
type GroupRow = { id: string; name: string; currency: string; label: string; created_at: number };
type MemberRow = { id: string; group_id: string; name: string };
type ExpenseRow = { id: string; group_id: string; payer_id: string; title: string; amount_cents: number; foreign_amount: number | null; foreign_currency: string | null; foreign_rate: number | null };
type ShareRow = { member_id: string; weight: number };

function formatCents(cents: number): string {
  return (cents / 100).toFixed(2);
}

function groupById(sql: QueryContext<typeof requirements>["sql"], id: string): GroupRow {
  const row = sql.exec<GroupRow>("SELECT * FROM groups WHERE id = ?", id).toArray()[0];
  if (!row) throw new Error("group_not_found");
  return row;
}

function namesByMemberId(sql: QueryContext<typeof requirements>["sql"], groupId: string): Map<string, string> {
  const rows = sql.exec<{ id: string; name: string }>("SELECT id, name FROM members WHERE group_id = ?", groupId).toArray();
  return new Map(rows.map(m => [m.id, m.name] as const));
}

function breakdown(nameById: Map<string, string>, amountCents: number, shares: Record<string, number>): string {
  const slices = slicesFor(amountCents, shares);
  return slices.map(s => (nameById.get(s.participant) ?? "?") + " " + formatCents(s.amountCents)).join(" · ");
}

export const listGroups = query(
  { input: object({}), output: array(Group) },
  async ({ sql }: QueryContext<typeof requirements>) =>
    sql.exec<GroupRow>("SELECT * FROM groups ORDER BY created_at DESC").toArray()
      .map(g => ({ id: g.id, name: g.name, currency: g.currency, label: g.label })),
);

export const createGroup = mutation(
  { input: object({ name: string(), currency: string().optional() }), output: Group },
  async ({ sql }: MutationContext<typeof requirements>, input) => {
    const name = input.name.trim();
    const currency = (input.currency ?? "BRL").trim().toUpperCase();
    if (!name || name.length > 120 || !/^[A-Z]{3}$/.test(currency)) throw new Error("invalid_input");
    const row = sql.exec<GroupRow>(
      "INSERT INTO groups (id, name, currency, label, created_at) VALUES (?,?,?,?,?) RETURNING *",
      crypto.randomUUID(), name, currency, generateLabel(), Date.now(),
    ).one();
    return { id: row.id, name: row.name, currency: row.currency, label: row.label };
  },
);

export const removeGroup = mutation(
  { input: object({ id: string() }), output: object({ id: string() }) },
  async ({ sql }: MutationContext<typeof requirements>, input) => {
    sql.exec("DELETE FROM expense_shares WHERE expense_id IN (SELECT id FROM expenses WHERE group_id = ?)", input.id).toArray();
    sql.exec("DELETE FROM expenses WHERE group_id = ?", input.id).toArray();
    sql.exec("DELETE FROM members WHERE group_id = ?", input.id).toArray();
    sql.exec("DELETE FROM groups WHERE id = ?", input.id).toArray();
    return { id: input.id };
  },
);

export const listMembers = query(
  { input: object({ groupId: string() }), output: array(Member) },
  async ({ sql }: QueryContext<typeof requirements>, input) => {
    groupById(sql, input.groupId);
    return sql.exec<MemberRow>("SELECT id, group_id, name FROM members WHERE group_id = ? ORDER BY created_at", input.groupId).toArray()
      .map(m => ({ id: m.id, groupId: m.group_id, name: m.name }));
  },
);

export const addMember = mutation(
  { input: object({ groupId: string(), name: string() }), output: Member },
  async ({ sql }: MutationContext<typeof requirements>, input) => {
    groupById(sql, input.groupId);
    const name = input.name.trim();
    if (!name || name.length > 80) throw new Error("invalid_input");
    const row = sql.exec<MemberRow>(
      "INSERT INTO members (id, group_id, name, created_at) VALUES (?,?,?,?) RETURNING id, group_id, name",
      crypto.randomUUID(), input.groupId, name, Date.now(),
    ).one();
    return { id: row.id, groupId: row.group_id, name: row.name };
  },
);

export const removeMember = mutation(
  { input: object({ id: string() }), output: object({ id: string() }) },
  async ({ sql }: MutationContext<typeof requirements>, input) => {
    sql.exec("DELETE FROM members WHERE id = ?", input.id).toArray();
    return { id: input.id };
  },
);

export const addExpense = mutation(
  { input: object({
    groupId: string(), payerId: string(), title: string().optional(),
    amountMajor: number().optional(),
    foreignAmount: number().optional(), foreignCurrency: string().optional(), foreignRate: number().optional(),
    weights: array(object({ memberId: string(), weight: number() })),
  }), output: Expense },
  async ({ sql }: MutationContext<typeof requirements>, input) => {
    const group = groupById(sql, input.groupId);
    const members = new Set(
      sql.exec<{ id: string }>("SELECT id FROM members WHERE group_id = ?", input.groupId).toArray().map(m => m.id),
    );
    if (!members.has(input.payerId)) throw new Error("payer_not_member");
    const kept = input.weights.filter(w => members.has(w.memberId) && w.weight > 0 && Number.isInteger(w.weight));
    if (kept.length === 0) throw new Error("invalid_shares");
    let amountCents: number;
    let foreignAmount: number | null = null;
    let foreignCurrency: string | null = null;
    let foreignRate: number | null = null;
    if (input.foreignAmount !== undefined) {
      amountCents = convertedCents(input.foreignAmount, input.foreignRate ?? 0) ?? -1;
      foreignAmount = input.foreignAmount;
      foreignCurrency = (input.foreignCurrency ?? "").trim().toUpperCase();
      foreignRate = input.foreignRate ?? 0;
      if (amountCents <= 0 || !/^[A-Z]{3}$/.test(foreignCurrency)) throw new Error("invalid_foreign");
    } else {
      amountCents = moneyFromAmount(input.amountMajor ?? 0);
      if (amountCents <= 0) throw new Error("invalid_amount");
    }
    const title = (input.title ?? "").trim().slice(0, 200);
    const row = sql.exec<ExpenseRow>(
      "INSERT INTO expenses (id, group_id, payer_id, title, amount_cents, foreign_amount, foreign_currency, foreign_rate, created_at) VALUES (?,?,?,?,?,?,?,?,?) RETURNING *",
      crypto.randomUUID(), input.groupId, input.payerId, title, amountCents, foreignAmount, foreignCurrency, foreignRate, Date.now(),
    ).one();
    for (const w of kept) {
      sql.exec("INSERT INTO expense_shares (id, expense_id, member_id, weight) VALUES (?,?,?,?)",
        crypto.randomUUID(), row.id, w.memberId, w.weight).toArray();
    }
    const nameById = namesByMemberId(sql, input.groupId);
    const sharesMap: Record<string, number> = {};
    for (const w of kept) sharesMap[w.memberId] = w.weight;
    const shareText = breakdown(nameById, row.amount_cents, sharesMap);
    const foreignText = foreignAmount != null && foreignCurrency ? String(foreignAmount) + " " + foreignCurrency + " a " + String(foreignRate) : "";
    return { id: row.id, groupId: row.group_id, payerId: row.payer_id, title: row.title, amountCents: row.amount_cents, shareText, foreignText };
  },
);

export const removeExpense = mutation(
  { input: object({ id: string() }), output: object({ id: string() }) },
  async ({ sql }: MutationContext<typeof requirements>, input) => {
    sql.exec("DELETE FROM expense_shares WHERE expense_id = ?", input.id).toArray();
    sql.exec("DELETE FROM expenses WHERE id = ?", input.id).toArray();
    return { id: input.id };
  },
);

export const listExpenses = query(
  { input: object({ groupId: string() }), output: array(Expense) },
  async ({ sql }: QueryContext<typeof requirements>, input) => {
    groupById(sql, input.groupId);
    const nameById = namesByMemberId(sql, input.groupId);
    const rows = sql.exec<ExpenseRow>(
      "SELECT * FROM expenses WHERE group_id = ? ORDER BY created_at DESC LIMIT 500", input.groupId,
    ).toArray();
    return rows.map(row => {
      const sharesRaw = sql.exec<ShareRow>(
        "SELECT member_id, weight FROM expense_shares WHERE expense_id = ?", row.id,
      ).toArray().filter(s => nameById.has(s.member_id));
      const sharesMap: Record<string, number> = {};
      for (const s of sharesRaw) sharesMap[s.member_id] = s.weight;
      const shareText = breakdown(nameById, row.amount_cents, sharesMap);
      const foreignText = row.foreign_amount != null && row.foreign_currency ? String(row.foreign_amount) + " " + row.foreign_currency + " a " + String(row.foreign_rate) : "";
      return { id: row.id, groupId: row.group_id, payerId: row.payer_id, title: row.title, amountCents: row.amount_cents, shareText, foreignText };
    });
  },
);

export const groupSummary = query(
  { input: object({ groupId: string() }), output: SummaryOut },
  async ({ sql }: QueryContext<typeof requirements>, input) => {
    const group = groupById(sql, input.groupId);
    const memberRows = sql.exec<{ id: string; name: string }>(
      "SELECT id, name FROM members WHERE group_id = ? ORDER BY created_at", input.groupId,
    ).toArray();
    const roster: Participant[] = memberRows.map(m => ({ id: m.id, name: m.name }));
    const nameById = new Map(roster.map(p => [p.id, p.name] as const));
    const expenseRows = sql.exec<ExpenseRow>(
      "SELECT * FROM expenses WHERE group_id = ? ORDER BY created_at DESC LIMIT 500", input.groupId,
    ).toArray();
    const entries: ExpenseEntry[] = expenseRows.map(row => {
      const sharesRaw = sql.exec<ShareRow>(
        "SELECT member_id, weight FROM expense_shares WHERE expense_id = ?", row.id,
      ).toArray();
      const shares: Record<string, number> = {};
      for (const s of sharesRaw) if (s.weight > 0 && nameById.has(s.member_id)) shares[s.member_id] = s.weight;
      return { id: row.id, amountCents: row.amount_cents, payer: row.payer_id, shares };
    });
    const list = balancesFor(entries, roster);
    const totalSpentCents = expenseRows.reduce((sum, row) => sum + row.amount_cents, 0);
    return {
      groupId: group.id, name: group.name, currency: group.currency,
      totalSpentCents, memberCount: roster.length, expenseCount: expenseRows.length,
      balances: list.map(b => ({ memberId: b.participant.id, name: b.participant.name, amountCents: b.amountCents })),
      transfers: transfersFor(list).map(t => ({
        fromId: t.from.id, fromName: t.from.name, toId: t.to.id, toName: t.to.name, amountCents: t.amountCents,
      })),
    };
  },
);

export default defineApp(requirements, {
  tools: router({ listGroups, createGroup, removeGroup, listMembers, addMember, removeMember, addExpense, removeExpense, listExpenses, groupSummary }),
});
