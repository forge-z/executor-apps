import { object, string, number, array } from "apps";

export const Group = object({ id: string(), name: string(), currency: string(), label: string() });
export const Member = object({ id: string(), groupId: string(), name: string() });
export const Expense = object({
  id: string(), groupId: string(), payerId: string(), title: string(),
  amountCents: number(), shareText: string(), foreignText: string(),
});
export const BalanceOut = object({ memberId: string(), name: string(), amountCents: number() });
export const TransferOut = object({ fromId: string(), fromName: string(), toId: string(), toName: string(), amountCents: number() });
export const SummaryOut = object({
  groupId: string(), name: string(), currency: string(),
  totalSpentCents: number(), memberCount: number(), expenseCount: number(),
  balances: array(BalanceOut), transfers: array(TransferOut),
});
