
import { StrictMode, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { array, object, string } from "apps";
import { createAppClient, mutationReference, queryReference } from "apps/client";
import { useAppQuery } from "apps/react";
import { breakdown, expenseAmountFields, moneyFromAmount, parseMajorAmount } from "../dutchkit.js";
import type { addExpense, addMember, createGroup, groupSummary, listExpenses, listGroups, listMembers, removeExpense, removeGroup } from "../index.js";
import { Expense, Group, Member, SummaryOut } from "../schema.js";
import { saveErrorMessage } from "./save-error.js";
import "./style.css";

const client = createAppClient();
const groupsRef = queryReference<typeof listGroups>("listGroups");
const groupsAtom = client.queryAtom(groupsRef, {}, array(Group));
const newGroup = client.mutation(mutationReference<typeof createGroup>("createGroup"), Group);
const deleteGroup = client.mutation(mutationReference<typeof removeGroup>("removeGroup"), object({ id: string() }));
const newMember = client.mutation(mutationReference<typeof addMember>("addMember"), Member);
const newExpense = client.mutation(mutationReference<typeof addExpense>("addExpense"), Expense);
const deleteExpense = client.mutation(mutationReference<typeof removeExpense>("removeExpense"), object({ id: string() }));

function centsToText(cents: number, currency: string): string {
  return (cents / 100).toFixed(2) + " " + currency;
}

function App() {
  const groupsQuery = useAppQuery(groupsAtom);
  const groups = groupsQuery.data || [];
  const [selected, setSelected] = useState<string | null>(null);
  const [groupName, setGroupName] = useState("");
  const [groupCurrency, setGroupCurrency] = useState("BRL");
  const [memberName, setMemberName] = useState("");
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [payer, setPayer] = useState("");
  const [foreign, setForeign] = useState(false);
  const [foreignCurrency, setForeignCurrency] = useState("USD");
  const [rate, setRate] = useState("");
  const [weights, setWeights] = useState<Record<string, boolean>>({});
  const [weightValues, setWeightValues] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState("");

  const membersRef = queryReference<typeof listMembers>("listMembers");
  const expensesRef = queryReference<typeof listExpenses>("listExpenses");
  const summaryRef = queryReference<typeof groupSummary>("groupSummary");
  const perGroup = useMemo(() => {
    if (!selected) return null;
    return {
      members: client.queryAtom(membersRef, { groupId: selected }, array(Member)),
      expenses: client.queryAtom(expensesRef, { groupId: selected }, array(Expense)),
      summary: client.queryAtom(summaryRef, { groupId: selected }, SummaryOut),
    };
  }, [selected]);
  const membersQuery = useAppQuery(perGroup?.members ?? groupsAtom);
  const expensesQuery = useAppQuery(perGroup?.expenses ?? groupsAtom);
  const summaryQuery = useAppQuery(perGroup?.summary ?? groupsAtom);
  const members = perGroup ? (membersQuery.data || []) : [];
  const expenses = perGroup ? (expensesQuery.data || []) : [];
  const summary = perGroup ? summaryQuery.data : undefined;
  const nameById = new Map(members.map(m => [m.id, m.name] as const));

  async function run(work: () => Promise<unknown>) {
    setFailure("");
    try { await work(); }
    catch (error) { setFailure("Não consegui salvar: " + saveErrorMessage(error)); }
  }

  const detail = groups.find(g => g.id === selected);
  const amountNumber = parseMajorAmount(amount);
  const keptMembers = members.filter(m => weights[m.id] !== false);
  const weightOf = (memberId: string) => {
    const weight = Math.round(parseMajorAmount(weightValues[memberId] ?? "") ?? 100);
    return Number.isSafeInteger(weight) && weight > 0 ? weight : 100;
  };
  const previewCents = !foreign && amountNumber !== undefined ? moneyFromAmount(amountNumber) : 0;
  const splitPreview = Number.isSafeInteger(previewCents) && previewCents > 0
    ? breakdown(nameById, previewCents, Object.fromEntries(keptMembers.map(m => [m.id, weightOf(m.id)])))
    : "";

  return (
    <main className="max-w-5xl min-h-dvh mx-auto px-5 py-8">
      <header className="flex items-baseline justify-between border-b border-[#deded7] pb-4">
        <div>
          <h1 className="text-2xl font-medium tracking-tight m-0">Money Tracker</h1>
          <p className="text-sm text-[#77776f] m-0">Quem deve a quem, em no máximo n-1 pagamentos.</p>
        </div>
        <span className="text-xs text-[#77836e]">{groupsQuery.pending ? "Conectando…" : groupsQuery.error ? "Sem conexão" : "Ao vivo"}</span>
      </header>
      {failure ? <p role="alert" className="text-sm text-[#a74636] mt-3 mb-0">{failure}</p> : null}

      {!detail ? (
        <section className="mt-6">
          <form onSubmit={e => { e.preventDefault(); void run(async () => {
            const name = groupName.trim();
            const currency = groupCurrency.trim().toUpperCase();
            if (!name || name.length > 120) throw new Error("invalid_group_name");
            if (!/^[A-Z]{3}$/.test(currency)) throw new Error("invalid_currency");
            const group = await newGroup({ name, currency });
            setGroupName(""); setSelected(group.id);
          }); }} className="bg-white border border-[#e4e4dd] rounded-xl p-4 flex flex-wrap gap-2">
            <input value={groupName} onChange={e => setGroupName(e.target.value)} placeholder="Nome do grupo" className="border border-[#ddd] rounded-lg px-3 py-2 text-base sm:text-sm flex-1 min-w-48" />
            <input value={groupCurrency} onChange={e => setGroupCurrency(e.target.value)} placeholder="Moeda" maxLength={3} className="border border-[#ddd] rounded-lg px-3 py-2 text-base sm:text-sm w-24" />
            <button className="rounded-lg bg-[#2f3a31] text-white text-sm px-4 py-2 cursor-pointer">Criar grupo</button>
          </form>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {groups.map(g => (
              <article key={g.id} className="bg-white border border-[#e4e4dd] rounded-xl p-4">
                <button onClick={() => setSelected(g.id)} className="text-left w-full cursor-pointer bg-transparent border-0 p-0">
                  <h3 className="font-medium m-0">{g.name}</h3>
                  <p className="text-xs text-[#888880] mt-1 mb-0">{g.label} · {g.currency}</p>
                </button>
                <button onClick={() => void run(() => deleteGroup({ id: g.id }))} className="mt-2 text-xs text-[#9a6b5b] bg-transparent border-0 cursor-pointer">remover grupo</button>
              </article>
            ))}
            {groups.length === 0 && !groupsQuery.pending ? (
              <p className="text-sm text-[#888880]">Nenhum grupo ainda. Crie o primeiro acima.</p>
            ) : null}
          </div>
        </section>
      ) : (
        <section className="mt-6">
          <button onClick={() => setSelected(null)} className="text-sm text-[#5c6d5e] bg-transparent border-0 cursor-pointer mb-4">← todos os grupos</button>
          <h2 className="text-xl font-medium m-0">{detail.name} <span className="text-xs text-[#888880]">· {detail.label} · {detail.currency}</span></h2>

          <div className="mt-4 flex flex-wrap gap-2 items-center">
            {members.map(m => <span key={m.id} className="rounded-full border border-[#deded7] bg-white px-3 py-1 text-sm">{m.name}</span>)}
          </div>
          <form onSubmit={e => { e.preventDefault(); void run(async () => {
            const name = memberName.trim();
            if (!name || name.length > 80) throw new Error("invalid_member_name");
            await newMember({ groupId: detail.id, name });
            setMemberName("");
          }); }} className="mt-2 flex gap-2">
            <input value={memberName} onChange={e => setMemberName(e.target.value)} placeholder="Nome do participante" className="border border-[#ddd] rounded-lg px-3 py-2 text-base sm:text-sm" />
            <button className="rounded-lg bg-[#2f3a31] text-white text-sm px-4 py-2 cursor-pointer">Adicionar</button>
          </form>

          {summary ? (
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              <div className="bg-white border border-[#e4e4dd] rounded-xl p-4">
                <h3 className="text-sm font-medium m-0 mb-2">Saldos (total {centsToText(summary.totalSpentCents, summary.currency)})</h3>
                {summary.balances.map(b => (
                  <p key={b.memberId} className="text-sm m-0 py-0.5">{b.name}: {b.amountCents >= 0 ? "+" : ""}{centsToText(b.amountCents, summary.currency)}</p>
                ))}
              </div>
              <div className="bg-white border border-[#e4e4dd] rounded-xl p-4">
                <h3 className="text-sm font-medium m-0 mb-2">Para acertar</h3>
                {summary.transfers.length === 0 ? (
                  <p className="text-sm text-[#888880] m-0">{summary.expenseCount > 0 ? "Todos em paz." : "Nada lançado ainda."}</p>
                ) : summary.transfers.map((t, i) => (
                  <p key={i} className="text-sm m-0 py-0.5">{t.fromName} → {t.toName}: {centsToText(t.amountCents, summary.currency)}</p>
                ))}
              </div>
            </div>
          ) : null}

          <form onSubmit={e => { e.preventDefault(); void run(async () => {
            const amountFields = expenseAmountFields(amountNumber, foreign ? { currency: foreignCurrency, rate: parseMajorAmount(rate) } : undefined);
            if (!members.some(m => m.id === payer)) throw new Error("payer_not_member");
            if (keptMembers.length === 0) throw new Error("invalid_shares");
            await newExpense({
              groupId: detail.id, payerId: payer, title: title.trim(),
              ...amountFields,
              weights: keptMembers.map(m => ({ memberId: m.id, weight: weightOf(m.id) })),
            });
            setTitle(""); setAmount(""); setRate("");
          }); }} className="mt-6 bg-white border border-[#e4e4dd] rounded-xl p-4 grid gap-3 sm:grid-cols-2">
            <h3 className="sm:col-span-2 text-sm font-medium m-0">Novo lançamento</h3>
            <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Descrição" className="border border-[#ddd] rounded-lg px-3 py-2 text-base sm:text-sm" />
            <input value={amount} onChange={e => setAmount(e.target.value)} placeholder={foreign ? "Valor pago lá fora" : "Valor"} inputMode="decimal" className="border border-[#ddd] rounded-lg px-3 py-2 text-base sm:text-sm" />
            <select value={payer} onChange={e => setPayer(e.target.value)} className="border border-[#ddd] rounded-lg px-3 py-2 text-base sm:text-sm bg-white">
              <option value="">Quem pagou…</option>
              {members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={foreign} onChange={e => setForeign(e.target.checked)} /> pago em outra moeda
            </label>
            {foreign ? (
              <>
                <input value={foreignCurrency} onChange={e => setForeignCurrency(e.target.value)} maxLength={3} placeholder="Moeda" className="border border-[#ddd] rounded-lg px-3 py-2 text-base sm:text-sm" />
                <input value={rate} onChange={e => setRate(e.target.value)} placeholder="Taxa (1 moeda do grupo = X)" inputMode="decimal" className="border border-[#ddd] rounded-lg px-3 py-2 text-base sm:text-sm" />
              </>
            ) : null}
            <div className="sm:col-span-2 flex flex-wrap gap-2 items-center">
              {members.map(m => (
                <span key={m.id} className="flex items-center gap-1.5 text-sm rounded-full border border-[#ddd] bg-[#fafaf8] px-3 py-1.5">
                  <label><input type="checkbox" checked={weights[m.id] !== false} onChange={e => setWeights(w => ({ ...w, [m.id]: e.target.checked }))} /> {m.name}</label>
                  {weights[m.id] !== false ? (
                    <input aria-label={"Peso de " + m.name} value={weightValues[m.id] ?? "100"} onChange={e => setWeightValues(v => ({ ...v, [m.id]: e.target.value }))} inputMode="numeric" className="w-16 border border-[#ddd] rounded-md px-2 py-0.5 text-base sm:text-xs" />
                  ) : null}
                </span>
              ))}
            </div>
            <p className="sm:col-span-2 text-xs text-[#888880] m-0">O peso é relativo: 100 = cota cheia, 50 = meia cota, 49 = passagem com 51% de desconto.</p>
            {splitPreview ? <p className="sm:col-span-2 text-xs text-[#56564f] m-0">Divisão prevista: {splitPreview}</p> : null}
            <button className="sm:col-span-2 self-start rounded-lg bg-[#2f3a31] text-white text-sm px-4 py-2 cursor-pointer">Lançar</button>
          </form>

          <div className="mt-6 grid gap-3">
            {expenses.map(x => (
              <article key={x.id} className="bg-white border border-[#e4e4dd] rounded-xl p-4">
                <div className="flex justify-between gap-2">
                  <h4 className="font-medium m-0">{x.title || "(sem descrição)"}</h4>
                  <button onClick={() => void run(() => deleteExpense({ id: x.id }))} className="text-xs text-[#9a6b5b] bg-transparent border-0 cursor-pointer">remover</button>
                </div>
                <p className="text-sm text-[#56564f] my-1 mb-0">
                  {nameById.get(x.payerId) ?? "?"} pagou {centsToText(x.amountCents, detail.currency)}
                  {x.foreignText ? " (" + x.foreignText + ")" : ""}
                </p>
                <p className="text-xs text-[#888880] mt-1 mb-0">
                  {x.shareText}
                </p>
              </article>
            ))}
          </div>
        </section>
      )}
      <footer className="text-xs text-[#a1a197] mt-8">Money Tracker · feito com Executor · lógica derivada do Dutch (MPL-2.0)</footer>
    </main>
  );
}

const root = document.getElementById("root");
if (root === null) throw new Error("Missing app root");
createRoot(root).render(<StrictMode><App /></StrictMode>);
