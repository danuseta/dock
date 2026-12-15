import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronUp, ClipboardCheck, PenLine, RefreshCw } from 'lucide-react';
import { cn } from '../../lib/cn';
import type { TicketReadiness } from '../../lib/ticketDetail';
import { gradeLabel, gradedAtText, type TicketGradeView } from '../../lib/ticketGrade';
import { ReadinessRows } from './TicketReady';

const rowIcon = (ok: boolean) => (ok
  ? <CheckCircle2 size={15} className="mt-0.5 flex-none text-status-merged" aria-hidden="true" />
  : <AlertCircle size={15} className="mt-0.5 flex-none text-status-warn" aria-hidden="true" />);

export const TicketGradeCard: React.FC<{
  grade: TicketGradeView | null;
  loading?: boolean;
  ready: TicketReadiness | null;
  startOpen: boolean;
  grading?: boolean;
  onGradeAgain?: () => void;
  onNavigate: (path: string) => void;
  onHumanize?: () => void;
}> = ({ grade, loading, ready, startOpen, grading, onGradeAgain, onNavigate, onHumanize }) => {
  const [open, setOpen] = useState(startOpen);
  return (
    <section aria-label="Ticket grade" className="rounded-md border border-border bg-surface-1 px-3.5 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex items-center gap-1.5 font-display text-sm font-bold"><ClipboardCheck size={14} className="text-sky-200" aria-hidden="true" />Ticket grade</h2>
        {grade && <span className={cn('rounded-xs px-1.5 py-0.5 font-mono text-[0.68rem] font-bold', grade.ready ? 'bg-status-merged-bg text-status-merged' : 'bg-status-warn-bg text-status-warn')}>{gradeLabel(grade)}</span>}
        {grade && <span className="text-xs text-muted-foreground">graded {gradedAtText(grade.gradedAt)}</span>}
        {!grade && <span className="text-xs text-muted-foreground">{loading ? 'Grading...' : 'No grade'}</span>}
        {onGradeAgain && (
          <button type="button" onClick={onGradeAgain} disabled={grading} className="ml-auto inline-flex h-7 items-center gap-1 rounded-sm border border-border px-2.5 text-xs font-semibold text-accent hover:bg-surface-2 disabled:opacity-60 max-[760px]:h-11">
            <RefreshCw size={12} className={cn(grading && 'animate-spin motion-reduce:animate-none')} aria-hidden="true" />{grading ? 'Grading...' : 'Grade again'}
          </button>
        )}
      </div>
      {grade?.held && <p className="mt-1.5 text-pretty text-xs text-status-warn">Cron does not start this ticket until it is graded ready or you start it.</p>}
      {grade && !grade.ready && grade.startAnyway && <p className="mt-1.5 text-pretty text-xs text-muted-foreground">Start anyway: the cron may start this ticket.</p>}
      {grade && (
        <ul className="mt-1">
          {grade.items.map((item) => (
            <li key={item.id} className="flex items-start gap-2.5 border-t border-border py-1.5 first:border-t-0">
              {rowIcon(item.ok)}
              <p className={cn('text-sm', item.ok ? 'text-secondary-foreground' : 'text-foreground')}>{item.text}</p>
            </li>
          ))}
        </ul>
      )}
      {grade && (
        <>
          <h3 className="mt-2 font-mono text-[0.62rem] font-bold uppercase tracking-[0.1em] text-muted-foreground">AC relevance</h3>
          {!grade.relevance.checked ? (
            <p className="mt-1 text-xs text-muted-foreground">Not checked: Claude was not available. Nothing is held for it.</p>
          ) : grade.relevance.lines.length === 0 ? (
            <p className="mt-1 text-xs text-muted-foreground">No AC lines to check.</p>
          ) : (
            <ul className="mt-1">
              {grade.relevance.lines.map((line) => (
                <li key={line.n} className="flex items-start gap-2.5 py-1 text-sm">
                  {rowIcon(line.fits)}
                  <div className="min-w-0 flex-1">
                    <p className="text-pretty text-secondary-foreground"><span className="font-mono text-xs text-muted-foreground">AC {line.n}</span> {line.text}</p>
                    {!line.fits && line.reason && <p className="text-pretty text-xs text-status-warn">{line.reason}</p>}
                  </div>
                  <span className={cn('flex-none font-mono text-[0.68rem] font-bold', line.fits ? 'text-status-merged' : 'text-status-warn')}>{line.fits ? 'fits' : 'does not fit'}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {ready && (
        <>
          <button type="button" className="mt-2 flex w-full items-center gap-2 text-left" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
            <h3 className="font-mono text-[0.62rem] font-bold uppercase tracking-[0.1em] text-muted-foreground">Ready to start checks</h3>
            <span className="font-mono text-[0.68rem] font-bold text-muted-foreground">{ready.done} of {ready.total}</span>
            <span className="ml-auto text-muted-foreground">{open ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}</span>
          </button>
          {onHumanize && (
            <div className="mt-2">
              <button type="button" onClick={onHumanize} className="inline-flex h-7 items-center gap-1 rounded-sm border border-border px-2.5 text-xs font-semibold text-accent hover:bg-surface-2 max-[760px]:h-11" title="Opens the Planning chat with a request to rewrite this ticket for a human reader">
                <PenLine size={12} aria-hidden="true" />Humanize
              </button>
            </div>
          )}
          {open && <ReadinessRows ready={ready} onNavigate={onNavigate} />}
        </>
      )}
    </section>
  );
};
