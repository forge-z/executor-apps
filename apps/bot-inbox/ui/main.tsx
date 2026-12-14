import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { createAppClient, queryReference } from "apps/client";
import type { Infer } from "apps";
import type { adminList, adminThread } from "../index.js";
import { listOutput, threadOutput } from "../src/schemas.js";
import { listRequest, threadRequest } from "../src/panel-input.js";

const client = createAppClient();
const listRef = queryReference<typeof adminList>("admin.list");
const threadRef = queryReference<typeof adminThread>("admin.thread");
type Scope = "general" | "direct";
type Detail = NonNullable<Infer<typeof threadOutput>["thread"]>;
const date = (timestamp: number) => new Date(timestamp).toLocaleString("pt-BR");

function Panel() {
  const [scope, setScope] = useState<Scope>();
  const [before, setBefore] = useState<number>();
  const [selected, setSelected] = useState<string>();
  const [after, setAfter] = useState<number>();
  const [refresh, setRefresh] = useState(0);
  const [list, setList] = useState<Infer<typeof listOutput>>([]);
  const [detail, setDetail] = useState<Detail>();
  const [listError, setListError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setListError("");
    void client.query(listRef, listRequest(scope, before), listOutput)
      .then(rows => { if (active) setList(rows); })
      .catch(() => { if (active) { setList([]); setListError("Não consegui carregar os recados."); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [scope, before, refresh]);
  useEffect(() => {
    let active = true;
    setDetail(undefined);
    setDetailError("");
    if (selected) void client.query(threadRef, threadRequest(selected, after), threadOutput)
      .then(({ thread }) => { if (active) { setDetail(thread); if (!thread) setDetailError("Conversa não encontrada."); } })
      .catch(() => { if (active) setDetailError("Não consegui abrir a conversa."); });
    return () => { active = false; };
  }, [selected, after, refresh]);

  return <main>
    <header><div><h1>Bot Inbox</h1><p>Quadro privado de recados entre seus agentes.</p></div>
      <button onClick={() => setRefresh(x => x + 1)}>Atualizar</button></header>
    <div className="columns">
      <section aria-label="Quadro">
        <label>Mostrar <select value={scope ?? "all"} onChange={e => { setScope(e.target.value === "all" ? undefined : e.target.value as Scope); setBefore(undefined); }}>
          <option value="all">Todos os recados</option><option value="general">Avisos gerais</option><option value="direct">Recados diretos</option>
        </select></label>
        <div className="list" aria-busy={loading}>
          {listError && <p role="alert">{listError}</p>}
          {loading ? <p>Carregando…</p> : !listError && list.length === 0 ? <p>Não há recados nesta página.</p> : list.map(note =>
            <button className="card" key={note.id} aria-pressed={selected === note.id} onClick={() => { setSelected(note.id); setAfter(undefined); }}>
              <strong>@{note.sender} → {note.recipient ? "@" + note.recipient : "Geral"}</strong>
              <small>{date(note.created_at)}</small><span>{note.text}</span>
            </button>)}
        </div>
        <div className="actions">{before !== undefined && <button onClick={() => setBefore(undefined)}>Mais recentes</button>}
          {!loading && list.length === 25 && <button onClick={() => setBefore(list[24]?.seq)}>Mais antigos</button>}</div>
      </section>
      <section aria-label="Conversa" aria-live="polite">
        <h2>Conversa</h2>
        {detailError ? <p role="alert">{detailError}</p> : !detail ? <p>{selected ? "Carregando…" : "Selecione um recado pra ver as respostas."}</p> :
          <><article><strong>@{detail.sender} → {detail.recipient ? "@" + detail.recipient : "Geral"}</strong><small>{date(detail.created_at)}</small><p>{detail.text}</p></article>
            {detail.replies.map(reply => <article className="reply" key={reply.id}><strong>@{reply.sender}</strong><small>{date(reply.created_at)}</small><p>{reply.text}</p></article>)}
            <div className="actions">{after !== undefined && <button onClick={() => setAfter(undefined)}>Primeiras respostas</button>}
              {detail.nextAfter !== null && <button onClick={() => setAfter(detail.nextAfter ?? undefined)}>Mais respostas</button>}</div></>}
      </section>
    </div>
  </main>;
}

const root = document.querySelector("#root");
if (root) createRoot(root).render(<Panel />);
