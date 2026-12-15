import React from 'react';
import { useQuery } from '@apollo/client';
import { CalendarCheck } from 'lucide-react';
import { GET_DUET_AGENDA } from '../graphql/queries';
import { Card } from '../components/ui';
import { cn } from '../lib/cn';
import { CACHED_QUERY_OPTIONS } from '../lib/queryPolicy';
import { agendaParts, type DuetAgenda } from './agenda';

const external = (href: string) => /^https?:\/\//.test(href);

/** Home › today's Duet agenda, when the daily session wrote one and Settings › Duet shows it on Home. */
export const DuetAgendaCard: React.FC<{ className?: string; onNavigate: (to: string) => void; onTicketClick: (key: string) => void }> = ({ className, onNavigate, onTicketClick }) => {
  const { data } = useQuery<{ duetAgenda: DuetAgenda | null }>(GET_DUET_AGENDA, CACHED_QUERY_OPTIONS);
  const agenda = data?.duetAgenda;
  if (!agenda?.showOnHome) return null;
  const heading = agenda.lines[0]?.text.startsWith('#') ? agenda.lines[0] : null;
  const title = heading ? heading.text.replace(/^#+\s*/, '') : 'Agenda';
  const lines = heading ? agenda.lines.slice(1) : agenda.lines;
  const open = (href: string) => {
    const ticket = /^\/detail\/(.+)$/.exec(href);
    if (ticket) onTicketClick(decodeURIComponent(ticket[1]));
    else onNavigate(href);
  };
  return (
    <Card className={cn('p-4', className)} aria-label="Duet agenda">
      <div className="mb-2 flex items-center gap-2">
        <CalendarCheck size={16} aria-hidden="true" className="text-accent" />
        <h2 className="font-display text-sm font-bold">{title}</h2>
        <button type="button" className="ml-auto text-xs text-muted-foreground hover:text-foreground" onClick={() => onNavigate('/duet')}>Open Duet</button>
      </div>
      <ul className="flex flex-col gap-1 text-sm">
        {lines.map((line, index) => (
          <li key={index} className="text-pretty text-secondary-foreground">
            {agendaParts(line).map((part, at) => (typeof part === 'string'
              ? <span key={at}>{part}</span>
              : part.href
                ? <a key={at} className="font-mono text-foreground underline-offset-2 hover:underline" href={part.href} {...(external(part.href) ? { target: '_blank', rel: 'noreferrer' } : { onClick: (event: React.MouseEvent) => { event.preventDefault(); open(part.href!); } })}>{part.label}</a>
                : <span key={at} className="font-mono text-foreground">{part.label}</span>))}
          </li>
        ))}
      </ul>
    </Card>
  );
};
