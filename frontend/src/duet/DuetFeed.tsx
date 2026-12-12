import React from 'react';
import type { DuetFeedItem } from './types';

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

export const DuetFeed: React.FC<{ items: DuetFeedItem[] }> = ({ items }) => (
  <section className="min-w-0 rounded-md border border-border bg-surface-0" aria-label="Done for you">
    <h2 className="m-0 border-b border-border px-5 py-3 font-display text-base font-bold">Done for you</h2>
    {items.length === 0 && <p className="m-0 px-5 py-4 text-sm text-muted-foreground">Nothing yet.</p>}
    <ul className="m-0 max-h-72 list-none overflow-y-auto p-0">
      {items.map((item) => (
        <li key={item.id} className="flex items-start gap-2.5 border-b border-border px-4 py-2.5 last:border-b-0">
          <span className="min-w-0 flex-1 text-sm text-secondary-foreground">
            {item.ticketKey && <b className="mr-1.5 font-mono text-[0.8rem] font-bold text-accent">{item.ticketKey}</b>}
            {item.kind}<span className="text-muted-foreground"> · {item.result}</span>
          </span>
          <span className="font-mono text-[0.8rem] text-muted-foreground tabular-nums">{hhmm(item.at)}</span>
        </li>
      ))}
    </ul>
  </section>
);
