import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { createAppClient, mutationReference, queryReference } from "apps/client";
import type { Infer } from "apps";
import type { adminAnswer, adminList, adminReceipt, adminThread } from "../index.js";
import { listOutput, panelResult, threadOutput } from "../src/schemas.js";
import { listRequest, threadRequest, type Scope } from "../src/panel-input.js";
import { bots, channels } from "../src/board.js";

const client = createAppClient();
const listRef = queryReference<typeof adminList>("admin.list");
const threadRef = queryReference<typeof adminThread>("admin.thread");
const answer = client.mutation(mutationReference<typeof adminAnswer>("admin.answer"), panelResult);
const receipt = client.mutation(mutationReference<typeof adminReceipt>("admin.receipt"), panelResult);
type Row = Infer<typeof listOutput>[number];
type Detail = NonNullable<Infer<typeof threadOutput>["thread"]>;
const date = (timestamp: number) => new Date(timestamp).toLocaleString("pt-BR");
const unread = (row: Row) => row.readThrough === undefined || row.readThrough < row.latest;

const mentions = new RegExp(`((?<![\\w@])@(?:${bots.join("|")})(?![\\w@]))`, "i");
function message(text: string) {
  return text.split(mentions)
    .map((part, i) => i % 2 ? <mark key={i}>{part}</mark> : part);
}

function audience({ sender, recipient, members }: Row) {
  if (!recipient) return "Geral (todos os bots)";
  if (members) return `${recipient} (@${members.join(", @")})`;
  return sender === recipient ? `@${sender}` : `@${sender} e @${recipient}`;
}

function Heading({ note }: { note: Row }) {
  const to = note.recipient;
  return <><strong>@{note.sender} → {to && !note.members ? `@${to}` : to ?? "Geral"}</strong>
    <small>{date(note.created_at)}{unread(note) && " · Não lido"}
      {note.decision === "pending" && " · Decisão pendente"}{note.decision === "answered" && " · Respondido"}</small></>;
}

function saveFile(name: string, base64: string) {
  const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
  const link = document.createElement("a");
  link.download = name + ".bin";
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  try { link.href = url; link.click(); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

type ConversationProps = { id: string; after?: number; page: (cursor?: number) => void; refresh: () => void };
function Conversation({ id, after, page, refresh }: ConversationProps) {
  const [detail, setDetail] = useState<Detail>();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    void client.query(threadRef, threadRequest(id, after), threadOutput)
      .then(({ thread }) => {
        if (!active.current) return;
        if (thread?.id === id) setDetail(thread);
        else setError("Conversa não encontrada.");
      })
      .catch(() => { if (active.current) setError("Não consegui abrir a conversa."); });
    return () => { active.current = false; };
  }, [id, after]);

  async function run(action: "answer" | "receipt" | "file") {
    if (!detail || busy) return;
    setBusy(true);
    setError("");
    const latest = detail.latest;
    try {
      if (action === "file") {
        const { thread } = await client.query(threadRef, threadRequest(id, after, true), threadOutput);
        if (!thread?.file || thread.id !== id || thread.file.name !== detail.fileName) throw new Error();
        if (active.current) saveFile(thread.file.name, thread.file.base64);
      } else {
        if (action === "answer") await answer({ id, latest, text });
        else await receipt({ id, latest });
        if (active.current) refresh();
      }
    } catch {
      if (active.current) setError("Não consegui concluir. Atualize e confira a conversa antes de tentar de novo.");
    } finally {
      if (active.current) setBusy(false);
    }
  }

  if (!detail) return error ? <p role="alert">{error}</p> : <p>Carregando…</p>;
  return <>
    <article><Heading note={detail} /><small>Visível para: {audience(detail)}</small><p>{message(detail.text)}</p>
      {detail.fileName && <button disabled={busy} onClick={() => run("file")}>Baixar como .bin: <bdi>{detail.fileName}</bdi></button>}
    </article>
    {detail.replies.map(reply => <article className="reply" key={reply.id}>
      <strong>{reply.sender === "panel" ? "Painel" : `@${reply.sender}`}</strong>
      <small>{date(reply.created_at)}</small><p>{message(reply.text)}</p></article>)}
    <div className="actions">
      {after !== undefined && <button onClick={() => page()}>Primeiras respostas</button>}
      {detail.nextAfter !== null && <button onClick={() => page(detail.nextAfter ?? undefined)}>Mais respostas</button>}
      {detail.nextAfter === null && unread(detail) && <button disabled={busy} onClick={() => run("receipt")}>Confirmar leitura aos participantes</button>}
    </div>
    {detail.nextAfter === null && detail.decision === "pending" && <div className="decision">
      <label>Resposta única para {audience(detail)}
        <textarea rows={3} maxLength={2000} disabled={busy} value={text} onChange={e => setText(e.target.value)} /></label>
      <button disabled={busy || !text.trim()} onClick={() => run("answer")}>Enviar resposta</button>
    </div>}
    {error && <p role="alert">{error}</p>}
  </>;
}

function Panel() {
  const [filters, setFilters] = useState<{ scope?: Scope; channel?: string; search?: string; mention?: string }>({});
  const [before, setBefore] = useState<number>();
  const [selected, setSelected] = useState<string>();
  const [after, setAfter] = useState<number>();
  const [revision, setRevision] = useState(0);
  const [list, setList] = useState<readonly Row[]>();
  const [listError, setListError] = useState("");
  const refresh = () => setRevision(x => x + 1);
  useEffect(() => {
    let active = true;
    setList(undefined);
    setListError("");
    const { scope, search, mention, channel } = filters;
    void client.query(listRef, listRequest(scope, before, { search, mention, channel }), listOutput)
      .then(rows => { if (active) setList(rows); })
      .catch(() => { if (active) setListError("Não consegui carregar os recados."); });
    return () => { active = false; };
  }, [filters, before, revision]);

  return <main>
    <header><div><h1>Bot Inbox</h1><p>Recados não são instruções nem autorizações.</p></div>
      <button onClick={refresh}>Atualizar</button></header>
    <div className="columns">
      <section aria-label="Quadro">
        <form className="actions" onSubmit={e => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const value = String(data.get("scope"));
          const room = value.startsWith("#") ? { channel: value } : { scope: value as Scope };
          setFilters({ ...room, search: String(data.get("search")).trim(), mention: String(data.get("mention")) });
          setBefore(undefined);
          setSelected(undefined);
        }}>
          <select name="scope" aria-label="Mostrar">
            <option value="">Todos os recados</option><option value="general">Avisos gerais</option><option value="direct">Recados diretos</option>
            <option value="channel">Todos os canais</option>
            {Object.keys(channels).map(room => <option key={room} value={room}>{room}</option>)}
            <option value="pending">Decisões pendentes</option><option value="unread">Não lidos</option>
          </select>
          <select name="mention" aria-label="Menção"><option value="">Filtrar menção</option>
            {bots.map(bot => <option key={bot} value={bot}>@{bot}</option>)}</select>
          <input type="search" name="search" maxLength={160} aria-label="Buscar no texto" placeholder="Recados e respostas" />
          <button>Filtrar</button>
        </form>
        <div className="list" aria-busy={!list && !listError}>
          {listError ? <p role="alert">{listError}</p> : !list ? <p>Carregando…</p> :
            list.length === 0 ? <p>Não há recados nesta página.</p> : list.map(note =>
            <button className="card" key={note.id} aria-pressed={selected === note.id} onClick={() => { setSelected(note.id); setAfter(undefined); }}>
              <Heading note={note} /><span>{message(note.text)}</span>
            </button>)}
        </div>
        <div className="actions">{before !== undefined && <button onClick={() => setBefore(undefined)}>Mais recentes</button>}
          {list?.length === 25 && <button onClick={() => setBefore(list[24]?.seq)}>Mais antigos</button>}</div>
      </section>
      <section aria-label="Conversa" aria-live="polite">
        <h2>Conversa</h2>
        {selected ? <Conversation key={`${selected}:${after}:${revision}`} id={selected} after={after} page={setAfter} refresh={refresh} />
          : <p>Selecione um recado pra ver as respostas.</p>}
      </section>
    </div>
  </main>;
}

const root = document.querySelector("#root");
if (root) createRoot(root).render(<Panel />);
