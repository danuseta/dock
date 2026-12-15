import React from 'react';
import { Inbox } from 'lucide-react';
import type { DuetDigestBucket } from './types';

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

export const DuetDigest: React.FC<{ buckets: DuetDigestBucket[]; onOpen: (key: string) => void }> = ({ buckets, onOpen }) => (
  <section className="min-w-0 rounded-md border border-border bg-surface-0" aria-label="Digest">
    <h2 className="m-0 flex items-center gap-2 border-b border-border px-5 py-3 font-display text-base font-bold"><Inbox size={16} aria-hidden="true" className="text-accent" />Digest</h2>
    {buckets.length === 0 && <p className="m-0 px-5 py-4 text-sm text-muted-foreground">Nothing waits in the digest.</p>}
    <div className="flex max-h-72 flex-col gap-3 overflow-y-auto px-5 py-3">
      {buckets.map((bucket) => (
        <div key={bucket.from} aria-label={`Digest ${hhmm(bucket.from)} to ${hhmm(bucket.to)}`}>
          <h3 className="m-0 mb-1.5 text-xs font-semibold text-muted-foreground tabular-nums">{hhmm(bucket.from)} - {hhmm(bucket.to)}</h3>
          <ul className="m-0 list-none p-0">
            {bucket.items.map((item) => (
              <li key={item.id} className="flex items-start gap-2.5 border-b border-border py-2 last:border-b-0">
                <span className="min-w-0 flex-1 text-sm text-secondary-foreground">
                  {item.ticketKey && <button type="button" className="mr-1.5 border-0 bg-transparent p-0 font-mono text-[0.8rem] font-bold text-accent hover:underline" aria-label={`Open ${item.ticketKey}`} onClick={() => onOpen(item.ticketKey as string)}>{item.ticketKey}</button>}
                  {item.text.split('\n')[0]}
                </span>
                <span className="font-mono text-[0.8rem] text-muted-foreground tabular-nums">{hhmm(item.at)}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  </section>
);
