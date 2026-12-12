import React from 'react';
import { AlertTriangle, Clock } from 'lucide-react';
import { clock, lateRows, slotSpan } from './capacity';
import type { DuetCapacity as DuetCapacityData } from './types';

const heading = 'm-0 mb-1.5 text-xs font-semibold text-muted-foreground';

export const DuetCapacity: React.FC<{ capacity: DuetCapacityData | null }> = ({ capacity }) => {
  const rows = capacity?.rows ?? [];
  const slots = capacity?.slots ?? [];
  const late = lateRows(rows);
  return (
    <section className="min-w-0 rounded-md border border-border bg-surface-0" aria-label="Capacity">
      <h2 className="m-0 flex items-center justify-between gap-2 border-b border-border px-5 py-3 font-display text-base font-bold">
        <span className="flex items-center gap-2"><Clock size={16} aria-hidden="true" className="text-accent" />Capacity</span>
        {capacity && capacity.enabled && <span className="text-xs font-normal text-muted-foreground">Coder off at {capacity.offAt} WIB</span>}
      </h2>
      {(!capacity || !capacity.enabled) && <p className="m-0 px-5 py-4 text-sm text-muted-foreground">The schedule is switched off in Settings.</p>}
      {capacity?.enabled && rows.length === 0 && slots.length === 0 && <p className="m-0 px-5 py-4 text-sm text-muted-foreground">Nothing is waiting for a QA slot.</p>}
      {capacity?.enabled && (rows.length > 0 || slots.length > 0) && (
        <div className="flex max-h-72 flex-col gap-3 overflow-y-auto px-5 py-3">
          {late.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-1 rounded-xs bg-status-warn-bg p-2 text-sm text-status-warn" aria-label="Warnings">
              {late.flatMap((row) => row.warnings.map((warning) => (
                <li key={`${row.key}-${warning}`} className="flex items-start gap-2"><AlertTriangle size={14} aria-hidden="true" className="mt-0.5 flex-none" /><span><b className="font-mono text-[0.8rem]">{row.key}</b> {warning}</span></li>
              )))}
            </ul>
          )}
          {slots.length > 0 && (
            <div aria-label="QA slot timeline">
              <h3 className={heading}>QA slot</h3>
              <div className="relative h-6 rounded-xs bg-surface-2">
                {slots.map((slot) => {
                  const span = slotSpan(slot.startAt, slot.endAt, capacity.now, capacity.offAt);
                  return <span key={slot.key} className={`absolute top-0 flex h-6 items-center overflow-hidden rounded-xs px-1 font-mono text-[0.7rem] ${slot.running ? 'bg-status-open text-surface-0' : 'bg-border-glow text-foreground'}`} style={{ left: `${span.left}%`, width: `${span.width}%` }} title={`${slot.key} ${clock(slot.startAt)}-${clock(slot.endAt)}`}>{slot.key.replace(/^[A-Z]+-/, '')}</span>;
                })}
              </div>
            </div>
          )}
          <table className="w-full border-collapse text-sm" aria-label="ETA per ticket">
            <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1 font-semibold">Ticket</th><th className="py-1 font-semibold">State</th><th className="py-1 text-right font-semibold">ETA</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className="border-t border-border">
                  <td className="py-1 font-mono text-[0.8rem] font-bold text-accent">{row.key}</td>
                  <td className="py-1 text-secondary-foreground">{row.state}</td>
                  <td className="py-1 text-right font-mono text-[0.8rem] tabular-nums">{row.etaAt ? clock(row.etaAt) : 'not queued'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
