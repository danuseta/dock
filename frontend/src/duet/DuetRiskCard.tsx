import React from 'react';
import { ShieldAlert } from 'lucide-react';
import type { DuetRisk } from './types';

export const DuetRiskCard: React.FC<{ risk: DuetRisk | null; onOpen?: (key: string) => void }> = ({ risk, onOpen }) => {
  const percent = risk && risk.total > 0 ? Math.round((risk.done / risk.total) * 100) : 0;
  return (
    <section className="min-w-0 rounded-md border border-border bg-surface-0" aria-label="Risk radar">
      <h2 className="m-0 flex items-center gap-2 border-b border-border px-5 py-3 font-display text-base font-bold"><ShieldAlert size={16} aria-hidden="true" className="text-accent" />Risk radar</h2>
      {(!risk || !risk.enabled) && <p className="m-0 px-5 py-4 text-sm text-muted-foreground">The risk radar is switched off in Settings.</p>}
      {risk?.enabled && risk.total === 0 && <p className="m-0 px-5 py-4 text-sm text-muted-foreground">No ticket in the active sprint.</p>}
      {risk?.enabled && risk.total > 0 && (
        <div className="flex max-h-72 flex-col gap-3 overflow-y-auto px-5 py-3">
          <div aria-label="Burndown">
            <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground"><span>Burndown</span><span className="tabular-nums">{risk.done}/{risk.total} done</span></div>
            <progress className="h-1.5 w-full" max={risk.total} value={risk.done} aria-label={`${percent}% of the sprint tickets are done`} />
            <ul className="m-0 mt-1.5 flex list-none flex-wrap gap-1.5 p-0">
              {risk.byStatus.map((item) => <li key={item.status} className="rounded-xs bg-surface-2 px-2 py-0.5 text-xs text-secondary-foreground">{item.status} <b className="tabular-nums">{item.count}</b></li>)}
            </ul>
          </div>
          {risk.atRisk.length === 0 && <p className="m-0 text-sm text-muted-foreground">No ticket is at risk.</p>}
          {risk.atRisk.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0" aria-label="Tickets at risk">
              {risk.atRisk.map((item) => (
                <li key={item.key} className="flex items-start gap-2 text-sm">
                  <span className={`mt-0.5 flex-none rounded-xs px-1.5 text-xs font-semibold ${item.level === 'high' ? 'bg-status-conflict-bg text-status-conflict' : 'bg-status-warn-bg text-status-warn'}`}>{item.level === 'high' ? 'High' : 'Medium'}</span>
                  <span className="min-w-0">
                    {onOpen ? <button type="button" className="font-mono text-[0.8rem] font-bold text-accent" onClick={() => onOpen(item.key)}>{item.key}</button> : <b className="font-mono text-[0.8rem] text-accent">{item.key}</b>}
                    <span className="text-secondary-foreground"> {item.reasons.join('; ')}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
};
