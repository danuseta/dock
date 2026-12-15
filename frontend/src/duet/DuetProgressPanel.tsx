import React, { useState } from 'react';
import { CalendarClock, ChevronDown, ChevronUp, Link2 } from 'lucide-react';
import { cn } from '../lib/cn';
import { BUCKET_PILL, PILL_CLASS, deadlineLabel, type DuetProgress } from './types';

const BUCKET_LABEL: Record<string, string> = { done: 'Done', running: 'Running', todo: 'Todo', waiting: 'Waiting' };
const pillClass = 'inline-flex items-center whitespace-nowrap rounded-xs px-2 py-0.5 text-xs font-semibold';

/** Sprint progress: percent, bucket counts, deadline countdown and every ticket with its next step. */
export const DuetProgressPanel: React.FC<{ progress: DuetProgress | null; collapsible: boolean; className?: string }> = ({ progress, collapsible, className }) => {
  const [open, setOpen] = useState(!collapsible);
  if (!progress) return null;
  const deadline = deadlineLabel(progress.deadline);
  const counts: Array<[string, number]> = [['Done', progress.done], ['Running', progress.running], ['Todo', progress.todo], ['Waiting', progress.waiting]];
  return (
    <section className={cn('min-w-0 flex-none rounded-md border border-border bg-surface-0', className ?? 'mb-4')} aria-label="Sprint progress">
      <button type="button" className="flex w-full min-w-0 flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3 text-left max-[760px]:min-h-11" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <h2 className="text-balance font-display text-base font-bold">Progress{progress.sprint ? ` · ${progress.sprint}` : ''}</h2>
        <span className="font-display text-xl font-bold tabular-nums">{progress.percent}%</span>
        <span className="h-2 min-w-24 flex-1 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={progress.percent} aria-valuemin={0} aria-valuemax={100} aria-label="Sprint progress"><span className="block h-full bg-status-merged" style={{ width: `${Math.min(100, Math.max(0, progress.percent))}%` }} /></span>
        <span className="flex flex-wrap gap-x-3 text-sm text-secondary-foreground tabular-nums">{counts.map(([label, value]) => <span key={label}>{label} <b className="font-semibold text-foreground">{value}</b></span>)}</span>
        {deadline && <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground"><CalendarClock size={14} aria-hidden="true" />{deadline}</span>}
        <span className="text-muted-foreground" aria-hidden="true">{open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</span>
      </button>
      {open && (
        <ul className="m-0 max-h-52 list-none overflow-y-auto overscroll-contain border-t border-border p-0">
          {progress.tickets.length === 0 && <li className="px-5 py-3 text-sm text-muted-foreground">No tickets in this sprint plan.</li>}
          {progress.tickets.map((ticket) => {
            const pill = BUCKET_PILL[ticket.bucket] ?? 'queued';
            return (
              <li key={ticket.key} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-5 py-2 text-sm last:border-b-0">
                <span className="font-mono text-[0.85rem] font-bold text-accent">{ticket.key}</span>
                <span className={cn(pillClass, PILL_CLASS[pill])}>{BUCKET_LABEL[ticket.bucket] ?? ticket.bucket}</span>
                <span className="min-w-0 flex-1 basis-48 truncate text-foreground" title={ticket.title}>{ticket.title}</span>
                {ticket.next && <span className="text-secondary-foreground">Next: {ticket.next}</span>}
                {ticket.waitsOn.length > 0 && <span className="inline-flex items-center gap-1.5 text-status-warn"><Link2 size={13} aria-hidden="true" />Waits on {ticket.waitsOn.join(', ')}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
