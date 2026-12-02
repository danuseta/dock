import React from 'react';
import { cn } from '../lib/cn';
import type { Conductor } from '../lib/workspaceResources';

const head = 'font-mono text-[0.6rem] font-bold uppercase tracking-[0.1em] text-muted-foreground';
const metric = 'min-w-0 rounded-sm border border-border bg-surface-1 px-3 py-2.5';

/** Home › Workspace resources › Conductor: whether new work is held, who holds each slot, the queue, the limits and the gates. */
export const ConductorSection: React.FC<{ conductor: Conductor }> = ({ conductor }) => (
  <section aria-label="Conductor" className="border-t border-border px-4 py-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className={head}>Conductor</h3>
      <span className={cn('inline-flex items-center gap-1.5 rounded-xs border px-2 py-0.5 text-[0.72rem] font-semibold', conductor.holding ? 'border-status-conflict text-status-conflict' : 'border-status-merged text-status-merged')}>
        {conductor.holding ? `Holding new work · ${conductor.reason}` : 'Starting new work'}
      </span>
    </div>
    <ul className="mt-2 grid grid-cols-4 gap-2 max-[1100px]:grid-cols-2 max-[600px]:grid-cols-1">
      {conductor.slots.map((slot) => (
        <li key={slot.name} className={cn(metric, 'flex flex-col gap-0.5')}>
          <span className="flex items-center gap-1.5 text-[0.76rem] font-semibold text-secondary-foreground"><span className={cn('size-2 rounded-full', slot.holder ? 'bg-status-open' : 'bg-status-warn')} aria-hidden="true" />{slot.name}</span>
          {slot.holder ? <span className="truncate font-mono text-[0.8rem] font-semibold text-accent">{slot.holder}</span> : <span className="text-[0.8rem] text-muted-foreground">Free</span>}
          <span className="text-[0.72rem] text-muted-foreground">{slot.state}</span>
        </li>
      ))}
    </ul>
    <p className="mt-2 text-[0.76rem] text-muted-foreground">Queue <b className="font-semibold text-foreground tabular-nums">{conductor.queue}</b> · {conductor.limits}</p>
    {conductor.gates && <p className="mt-0.5 text-[0.76rem] text-muted-foreground">Gates: {conductor.gates}</p>}
  </section>
);
