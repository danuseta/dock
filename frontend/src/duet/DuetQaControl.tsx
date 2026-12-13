import React from 'react';
import { ArrowUp, CheckCircle2, FlaskConical, Square, Wrench, XCircle } from 'lucide-react';
import { Button, IconButton } from '../components/ui';
import type { DuetQaControl as DuetQaControlData } from './types';

const hhmm = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '');
const heading = 'm-0 mb-1.5 text-xs font-semibold text-muted-foreground';

export const DuetQaControl: React.FC<{ control: DuetQaControlData | null; busy?: boolean; onStop: (key: string) => void; onFirst: (key: string) => void }> = ({ control, busy = false, onStop, onFirst }) => {
  const active = control?.active ?? null;
  const queue = control?.queue ?? [];
  const checks = control?.preflight?.checks ?? [];
  const heals = control?.heals ?? [];
  const quarantined = control?.quarantined ?? [];
  const empty = !active && queue.length === 0 && checks.length === 0 && heals.length === 0 && quarantined.length === 0;
  return (
    <section className="min-w-0 rounded-md border border-border bg-surface-0" aria-label="QA control">
      <h2 className="m-0 flex items-center gap-2 border-b border-border px-5 py-3 font-display text-base font-bold"><FlaskConical size={16} aria-hidden="true" className="text-accent" />QA control</h2>
      {empty && <p className="m-0 px-5 py-4 text-sm text-muted-foreground">No QA run is active and nothing waits in the queue.</p>}
      <div className="flex max-h-72 flex-col gap-3 overflow-y-auto px-5 py-3">
        {active && (
          <div aria-label="Active QA run">
            <h3 className={heading}>Running now</h3>
            <div className="flex items-center gap-3">
              <span className="font-mono text-[0.8rem] font-bold text-accent">{active.key}</span>
              <progress className="h-1.5 min-w-0 flex-1" max={Math.max(active.total, 1)} value={active.done} aria-label={`${active.done} of ${active.total} TCs`} />
              <span className="font-mono text-[0.8rem] text-muted-foreground tabular-nums">{active.done}/{active.total} TC</span>
              <Button size="sm" disabled={busy} aria-label={`Stop QA ${active.key}`} onClick={() => onStop(active.key)}><Square size={14} aria-hidden="true" />Stop</Button>
            </div>
          </div>
        )}
        {queue.length > 0 && (
          <div aria-label="QA queue">
            <h3 className={heading}>Queue</h3>
            <ol className="m-0 flex list-none flex-col gap-1 p-0">
              {queue.map((job) => (
                <li key={job.jobId} className="flex items-center gap-2 text-sm text-secondary-foreground">
                  <span className="w-5 font-mono text-[0.8rem] text-muted-foreground tabular-nums">{job.position}</span>
                  <b className="font-mono text-[0.8rem] font-bold text-accent">{job.key}</b>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">{job.first ? 'first' : job.holdReason ?? job.state}</span>
                  {!job.first && job.position > 1 && <IconButton variant="ghost" disabled={busy} aria-label={`Move ${job.key} up`} onClick={() => onFirst(job.key)}><ArrowUp size={14} aria-hidden="true" /></IconButton>}
                </li>
              ))}
            </ol>
          </div>
        )}
        {checks.length > 0 && control?.preflight && (
          <div aria-label="Preflight">
            <h3 className={heading}>Preflight {control.preflight.key}</h3>
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {checks.map((check) => (
                <li key={check.id} className="flex items-start gap-2 text-sm text-secondary-foreground">
                  {check.state === 'refused' ? <XCircle size={14} aria-hidden="true" className="mt-0.5 flex-none text-status-conflict" /> : <CheckCircle2 size={14} aria-hidden="true" className="mt-0.5 flex-none text-status-merged" />}
                  <span className="min-w-0">{check.detail}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {heals.length > 0 && (
          <div aria-label="Auto-heal">
            <h3 className={heading}>Auto-heal</h3>
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {heals.map((heal, index) => (
                <li key={`${heal.tc}-${heal.service}-${index}`} className="flex items-center gap-2 text-sm text-secondary-foreground">
                  <Wrench size={14} aria-hidden="true" className="flex-none text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{heal.tc}: {heal.service} {heal.ok ? 'restarted' : 'did not come back'}</span>
                  <span className="font-mono text-[0.8rem] text-muted-foreground tabular-nums">{hhmm(heal.at)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {quarantined.length > 0 && (
          <div aria-label="Flaky TCs">
            <h3 className={heading}>Flaky, quarantined</h3>
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {quarantined.map((row) => (
                <li key={row.key} className="text-sm text-secondary-foreground"><b className="mr-1.5 font-mono text-[0.8rem] font-bold text-accent">{row.key}</b>{row.tcs.join(', ')}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
};
