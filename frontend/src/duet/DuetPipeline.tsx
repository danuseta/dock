import React from 'react';
import { cn } from '../lib/cn';
import { groupPipeline } from './pipeline';
import type { DuetPipelineTicket } from './types';

export const DuetPipeline: React.FC<{ tickets: DuetPipelineTicket[]; onOpen: (key: string) => void }> = ({ tickets, onOpen }) => (
  <section className="mb-4 flex-none rounded-md border border-border bg-surface-0" aria-label="Ticket pipeline">
    <ol className="m-0 grid list-none grid-cols-[repeat(9,minmax(120px,1fr))] gap-px overflow-x-auto bg-border p-0">
      {groupPipeline(tickets).map((column) => (
        <li key={column.id} className="flex min-w-0 flex-col gap-2 bg-surface-0 p-3" data-column={column.id}>
          <h3 className="m-0 flex items-center justify-between gap-2 text-xs font-semibold text-muted-foreground"><span className="truncate">{column.label}</span><span className="tabular-nums">{column.tickets.length}</span></h3>
          <ul className="m-0 flex max-h-48 list-none flex-col gap-1.5 overflow-y-auto overscroll-contain p-0">
            {column.tickets.map((ticket) => (
              <li key={ticket.key}>
                <button type="button" className={cn('w-full min-w-0 rounded-xs border border-border bg-surface-1 px-2 py-1.5 text-left hover:border-border-glow', ticket.state === 'held' && 'opacity-70')} title={ticket.reason} aria-label={`Open dossier ${ticket.key}`} onClick={() => onOpen(ticket.key)}>
                  <span className="block font-mono text-[0.8rem] font-bold text-accent">{ticket.key}</span>
                  {ticket.title && <span className="block truncate text-xs text-secondary-foreground">{ticket.title}</span>}
                  {ticket.state === 'held' && <span className="block text-xs text-status-warn">Held</span>}
                  {ticket.deploy && <span className={cn('block truncate text-xs', ticket.deploy.deployed ? 'text-status-merged' : 'text-status-warn')} title={ticket.deploy.summary}>{ticket.deploy.deployed ? `Deployed${ticket.deploy.sha ? ` ${ticket.deploy.sha}` : ''}` : 'Not deployed'}</span>}
                </button>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  </section>
);
