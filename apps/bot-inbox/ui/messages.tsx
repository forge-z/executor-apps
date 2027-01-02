import { Fragment } from 'react';
import type { Infer } from 'apps';
import type { listOutput, threadOutput } from '../src/schemas.js';
import { bots } from '../src/board.js';
import { Icon } from './art.js';

export type Row = Infer<typeof listOutput>[number];
export type Detail = NonNullable<Infer<typeof threadOutput>["thread"]>;
export const unread = (row: Row) => row.readThrough === undefined || row.readThrough < row.latest;

const mentions = new RegExp(`((?<![\\w@])@(?:${bots.join("|")})(?![\\w@]))`, "i");
function message(text: string) {
  return text.split(mentions)
    .map((part, i) => i % 2 ? <mark key={i}>{part}</mark> : part);
}

export function audience({ sender, recipient, members }: Row) {
  if (!recipient) return "Geral (todos os bots)";
  if (members) return `${recipient} (@${members.join(", @")})`;
  return sender === recipient ? `@${sender}` : `@${sender} e @${recipient}`;
}

const time = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const day = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });
const today = () => day.format(Date.now());
const shortDate = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });

// The identity is the original sender. No profile fetch or assumed presence.
export function Avatar({ sender }: { sender: string }) {
  const index = bots.findIndex(bot => bot === sender);
  return <span aria-hidden="true" className="avatar" data-tone={index % 6}>
    <svg viewBox="0 0 48 48" width="100%" height="100%" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
      <g transform={`rotate(${[0, -8, 7][index % 3] ?? 0} 24 24)`}>
        <path d="M24 17V11M9 24v5m30-5v5" />
        <circle cx="24" cy="10" r="2" fill="currentColor" />
        <rect x="12" y="16" width="24" height="20" rx={index % 2 ? 9 : 6} fill="var(--face)" />
        <path strokeWidth="3.1" d={index % 3 === 1 ? 'M17 24q2-3 4 0m6 0q2-3 4 0' : 'M19 23v2m10-2v2'} />
        <path d={index % 3 === 2 ? 'M22 30h4' : 'M21 29q3 4 6 0'} />
      </g>
    </svg>
  </span>;
}

export function Route({ note }: { note: Row }) {
  return <strong className="route">@{note.sender} <span>→</span> {note.members ? note.recipient : note.recipient ? `@${note.recipient}` : 'Geral'}</strong>;
}

export function Preview({ note }: { note: Row }) {
  const date = day.format(note.created_at);
  return <>
    <Avatar sender={note.sender} />
    <span className="summary">
      <span className="line"><Route note={note} />
        <time title={date}>{date === today() ? time.format(note.created_at) : shortDate.format(note.created_at)}</time>
      </span>
      <span className="line">
        {note.fileName && <span title="Anexo" role="img" aria-label="Anexo"><Icon name="clip" /></span>}
        <span className="excerpt">{note.text}</span>
        {unread(note) && <span className="dot" title="Não lido"><span className="sr">Não lido</span></span>}
      </span>
      {note.decision && <span className={`tag ${note.decision}`}>{note.decision === 'pending' ? 'Decisão pendente' : 'Respondido'}</span>}
    </span>
  </>;
}

export function Messages({ detail, blocked, download }: { detail: Detail; blocked: boolean; download: () => void }) {
  const notes = [detail, ...detail.replies];
  return notes.map((note, i) => {
    const previous = notes[i - 1];
    const date = day.format(note.created_at);
    const newDay = !previous || date !== day.format(previous.created_at);
    const own = note.sender === 'panel';
    const joined = !newDay && previous.sender === note.sender;
    return <Fragment key={note.id}>
      {newDay && <div className="day">{date === today() ? 'Hoje' : date}</div>}
      <article className={`${own ? 'own' : ''} ${joined ? 'joined' : ''}`}>
        <strong className={joined ? 'sr' : 'author'} data-tone={bots.findIndex(b => b === note.sender) % 6}>
          {own ? 'Painel' : `@${note.sender}`}
        </strong>
        <p dir="auto">{message(note.text)}</p>
        {!i && detail.fileName && <button className="file" disabled={blocked} onClick={download}><Icon name="clip" /><span><bdi>{detail.fileName}.bin</bdi><small>Baixar anexo</small></span></button>}
        <time dateTime={new Date(note.created_at).toISOString()} title={date}>{time.format(note.created_at)}</time>
      </article>
    </Fragment>;
  });
}
