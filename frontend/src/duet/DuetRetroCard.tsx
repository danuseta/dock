import React from 'react';
import { ClipboardList } from 'lucide-react';
import { retroRows } from './retro';
import type { DuetRetro } from './types';

export const DuetRetroCard: React.FC<{ retro: DuetRetro | null }> = ({ retro }) => {
  if (!retro) return null;
  return (
    <section className="min-w-0 rounded-md border border-border bg-surface-0" aria-label="Weekly retro">
      <h2 className="m-0 flex items-center gap-2 border-b border-border px-5 py-3 font-display text-base font-bold"><ClipboardList size={16} aria-hidden="true" className="text-accent" />Weekly retro</h2>
      <p className="m-0 px-5 pt-3 text-xs text-muted-foreground">{retro.current.from} to {retro.current.to}, against {retro.previous.from} to {retro.previous.to}.</p>
      <table className="m-0 w-full border-collapse text-sm">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th scope="col" className="px-5 py-2 font-semibold">Metric</th>
            <th scope="col" className="px-2 py-2 text-right font-semibold">This week</th>
            <th scope="col" className="px-2 py-2 text-right font-semibold">Before</th>
            <th scope="col" className="px-5 py-2 text-right font-semibold">Change</th>
          </tr>
        </thead>
        <tbody>
          {retroRows(retro).map((row) => (
            <tr key={row.key} className="border-t border-border" data-metric={row.key}>
              <th scope="row" className="px-5 py-1.5 text-left font-normal text-secondary-foreground">{row.label}</th>
              <td className="px-2 py-1.5 text-right font-mono tabular-nums">{row.now}</td>
              <td className="px-2 py-1.5 text-right font-mono tabular-nums text-muted-foreground">{row.before}</td>
              <td className={`px-5 py-1.5 text-right font-mono tabular-nums ${row.worse === null ? 'text-muted-foreground' : row.worse ? 'text-status-conflict' : 'text-status-merged'}`}>{row.delta}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {retro.holdReasons.length > 0 && (
        <div className="border-t border-border px-5 py-3">
          <h3 className="m-0 text-xs font-semibold text-muted-foreground">Top hold reasons</h3>
          <ul className="m-0 mt-1 list-none p-0 text-sm text-secondary-foreground">
            {retro.holdReasons.map((item) => <li key={item.reason}><b className="font-mono tabular-nums">{item.count}</b> {item.reason}</li>)}
          </ul>
        </div>
      )}
      <div className="border-t border-border px-5 py-3">
        <h3 className="m-0 text-xs font-semibold text-muted-foreground">What to change</h3>
        {retro.changes.length === 0
          ? <p className="m-0 mt-1 text-sm text-muted-foreground">Nothing stands out this week.</p>
          : <ol className="m-0 mt-1 list-decimal pl-5 text-sm text-secondary-foreground">{retro.changes.map((line) => <li key={line}>{line}</li>)}</ol>}
      </div>
    </section>
  );
};
