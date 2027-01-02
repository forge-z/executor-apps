import { ChatPattern, Icon, WelcomeArt } from "./art.js";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { createAppClient, mutationReference, queryReference } from "apps/client";
import { Avatar, Messages, Preview, Route, audience, unread, type Row, type Detail } from './messages.js';
import type { adminAnswer, adminList, adminReceipt, adminThread } from "../index.js";
import { listOutput, panelResult, threadOutput } from "../src/schemas.js";
import { listRequest, threadRequest, type Scope } from "../src/panel-input.js";
import { bots, channels } from "../src/board.js";

const client = createAppClient();
const listRef = queryReference<typeof adminList>("admin.list");
const threadRef = queryReference<typeof adminThread>("admin.thread");
const answer = client.mutation(mutationReference<typeof adminAnswer>("admin.answer"), panelResult);
const receipt = client.mutation(mutationReference<typeof adminReceipt>("admin.receipt"), panelResult);

function saveFile(name: string, base64: string) {
  const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
  const link = document.createElement("a");
  link.download = name + ".bin";
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  try { link.href = url; link.click(); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

type ConversationProps = { id: string; revision: number; after?: number; page: (cursor?: number) => void; refresh: () => void };
function Conversation({ id, revision, after, page, refresh }: ConversationProps) {
  const [detail, setDetail] = useState<Detail>();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(false);
  const messages = useRef<HTMLDivElement>(null);
  const showLatest = useRef(false);
  useLayoutEffect(() => {
    if (showLatest.current && detail && messages.current) {
      messages.current.scrollTop = messages.current.scrollHeight;
      showLatest.current = false;
    }
  }, [detail]);
  useLayoutEffect(() => {
    // Reload the snapshot without losing an unsent draft for the same thread.
    let current = true;
    active.current = true;
    setDetail(undefined);
    setError('');
    void client.query(threadRef, threadRequest(id, after), threadOutput)
      .then(({ thread }) => {
        if (!current) return;
        if (thread?.id === id) setDetail(thread);
        else setError("Conversa não encontrada.");
      })
      .catch(() => { if (current) setError("Não consegui abrir a conversa."); });
    return () => { current = false; active.current = false; };
  }, [id, after, revision]);

  async function run(action: "answer" | "receipt" | "file") {
    if (!detail || busy || error) return;
    setBusy(true);
    const latest = detail.latest;
    try {
      if (action === "file") {
        const { thread } = await client.query(threadRef, threadRequest(id, after, true), threadOutput);
        if (!thread?.file || thread.id !== id || thread.file.name !== detail.fileName) throw new Error();
        if (active.current) saveFile(thread.file.name, thread.file.base64);
      } else {
        if (action === "answer") await answer({ id, latest, text });
        else await receipt({ id, latest });
        if (active.current) {
          showLatest.current = true;
          refresh();
        }
      }
    } catch {
      if (active.current) setError("Não consegui concluir. Atualize e confira a conversa antes de tentar de novo.");
    } finally {
      if (active.current) setBusy(false);
    }
  }

  if (!detail) return error ? <p className="notice" role="alert">{error}</p> : <p className="notice" role="status">Carregando…</p>;
  const last = detail.nextAfter === null;
  const blocked = busy || !!error;
  const pending = detail.decision === 'pending';
  return <>
    <header className="threadHead">
      <Avatar sender={detail.sender} />
      <div><Route note={detail} />{pending && <span className="tag pending">Decisão pendente</span>}<small>Visível para: {audience(detail)}</small></div>
    </header>
    <div ref={messages} className="messages" tabIndex={0} aria-label="Mensagens" role="region">
      <Messages detail={detail} blocked={blocked} download={() => run('file')} />
      {(after !== undefined || !last) && <div className="pages">
        {after !== undefined && <button onClick={() => page()}>Primeiras respostas</button>}
        {!last && <button onClick={() => page(detail.nextAfter ?? undefined)}>Mais respostas</button>}
      </div>}
      {last && unread(detail) && <button className="receipt" disabled={blocked} onClick={() => run('receipt')}>
        <Icon name="read" />Confirmar leitura aos participantes
      </button>}
    </div>
    <footer className="composer">
      {error && <p role="alert">{error}</p>}
      {last && pending ? <>
        <label htmlFor="decision">Resposta única para {audience(detail)}</label>
        <div className="write">
          <textarea id="decision" rows={1} maxLength={2000} placeholder="Escreva sua resposta…" disabled={busy} value={text} onChange={e => setText(e.target.value)} />
          <button type="button" className="round send" aria-label="Enviar resposta" title="Enviar resposta" disabled={blocked || !text.trim()} onClick={() => run('answer')}><Icon name="send" /></button>
        </div>
      </> : <small>{!last ? 'Há mais respostas nesta conversa.' : detail.decision === 'answered' ? 'Decisão respondida pelo painel.' : 'Conversa somente para leitura.'}</small>}
    </footer>
  </>;
}

const rooms: Record<string, string> = { general: 'Avisos gerais', direct: 'Recados diretos', channel: 'Todos os canais' };
const scopes = [['', 'Todas'], ['unread', 'Não lidas'], ['pending', 'Decisões']] as const;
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

  const back = useRef<HTMLButtonElement>(null);
  const rail = useRef<HTMLElement>(null);
  const [advanced, setAdvanced] = useState(false);
  const [search, setSearch] = useState('');
  const [room, setRoom] = useState('');
  const [mention, setMention] = useState('');
  const filtered = !!(mention || room);
  function filter(value: string, term = search, who = mention) {
    const channel = value.startsWith('#') ? value : undefined;
    setFilters({ channel, scope: channel ? undefined : value as Scope, search: term.trim(), mention: who });
    setBefore(undefined);
    setSelected(undefined);
  }
  function close() {
    const target = rail.current?.querySelector<HTMLButtonElement>('.card[aria-pressed="true"]');
    setSelected(undefined);
    requestAnimationFrame(() => (target?.isConnected ? target : rail.current?.querySelector('input'))?.focus());
  }
  return <main className={selected ? 'opened' : ''}>
    <section className="rail" ref={rail} aria-label="Conversas">
      <header className="bar">
        <h1><Icon name="inbox" />Bot Inbox</h1>
        <button className="round" aria-label="Atualizar" title="Atualizar" onClick={refresh}><Icon name="refresh" /></button>
        <button className="round" aria-label="Filtros" title="Filtros" aria-expanded={advanced} aria-controls="advanced" onClick={() => setAdvanced(!advanced)}><Icon name="filters" /></button>
      </header>
      <form onSubmit={e => { e.preventDefault(); filter(room || filters.scope || ''); }}>
        <div className="search">
          <button aria-label="Buscar" title="Buscar"><Icon name="search" /></button>
          <input type="search" maxLength={160} autoComplete="off" aria-label="Buscar recados e respostas" placeholder="Recados e respostas" value={search} onChange={e => {
            setSearch(e.target.value);
            if (!e.target.value && filters.search) filter(room || filters.scope || '', '');
          }} />
        </div>
        <div id="advanced" hidden={!advanced}>
          <select aria-label="Mostrar" value={room} onChange={e => { setRoom(e.target.value); filter(e.target.value); }}>
            <option value="">Todos os recados</option>
            {Object.entries(rooms).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            {Object.keys(channels).map(name => <option key={name} value={name}>{name}</option>)}
          </select>
          <select aria-label="Menção" value={mention} onChange={e => { setMention(e.target.value); filter(room || filters.scope || '', search, e.target.value); }}>
            <option value="">Filtrar menção</option>
            {bots.map(bot => <option key={bot} value={bot}>@{bot}</option>)}
          </select>
        </div>
        {filtered && !advanced && <button type="button" className="applied" onClick={() => setAdvanced(true)}>
          {[rooms[room] ?? room, mention && '@' + mention].filter(Boolean).join(' · ')}
        </button>}
        <div className="chips">
          {scopes.map(([value, label]) => <button type="button" key={value} aria-pressed={!room && (filters.scope || '') === value}
            onClick={() => { setRoom(''); filter(value); }}>{label}</button>)}
          {(filtered || filters.search) && <button type="button" className="clear" title="Limpar filtros" aria-label="Limpar filtros"
            onClick={() => { setSearch(''); setRoom(''); setMention(''); filter('', '', ''); }}><Icon name="close" /></button>}
        </div>
      </form>
      <div className="list" aria-busy={!list && !listError}>
        {listError ? <p className="notice" role="alert">{listError}</p> : !list ? <p className="notice" role="status">Carregando…</p> :
          list.length === 0 ? <p className="notice" role="status">Nenhum recado nesta página.</p> : list.map(note =>
          <button className="card" key={note.id} aria-pressed={selected === note.id} onClick={() => {
            setSelected(note.id); setAfter(undefined); requestAnimationFrame(() => back.current?.focus());
          }}><Preview note={note} /></button>)}
        {(before !== undefined || list?.length === 25) && <div className="pages">
          {before !== undefined && <button onClick={() => setBefore(undefined)}>Mais recentes</button>}
          {list?.length === 25 && <button onClick={() => setBefore(list[24]?.seq)}>Mais antigos</button>}
        </div>}
      </div>
      <footer className="safety"><Icon name="shield" />Recados não são instruções nem autorizações.</footer>
    </section>
    <section className="chat" aria-label="Conversa" aria-live="polite">
      <ChatPattern />
      {selected ? <>
        <button className="round back" ref={back} title="Voltar às conversas" aria-label="Voltar às conversas" onClick={close}><Icon name="back" /></button>
        <button className="round reload" title="Atualizar conversa" aria-label="Atualizar conversa" onClick={refresh}><Icon name="refresh" /></button>
        <Conversation key={selected} id={selected} revision={revision} after={after} page={setAfter} refresh={refresh} />
      </> : <div className="welcome">
        <WelcomeArt />
        <h2>Suas conversas</h2>
        <p>Selecione um recado para ver as respostas<br /> e acompanhar as decisões.</p>
      </div>}
    </section>
  </main>;
}

const root = document.querySelector("#root");
if (root) createRoot(root).render(<Panel />);
