import React from 'react';
import { scoreTiles } from './score';
import type { DuetScoreDay } from './types';

export const DuetScoreStrip: React.FC<{ days: DuetScoreDay[] }> = ({ days }) => {
  const tiles = scoreTiles(days);
  if (!tiles.length) return null;
  return (
    <section className="mb-4 grid flex-none grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3" aria-label="Duet scorecard">
      {tiles.map((tile) => (
        <div key={tile.key} className="min-w-0 rounded-md border border-border bg-surface-0 px-4 py-3" data-metric={tile.key}>
          <p className="m-0 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><tile.icon size={13} aria-hidden="true" />{tile.label}</p>
          <p className="m-0 mt-1 font-display text-xl font-bold tabular-nums">{tile.today}</p>
          {tile.average !== null && <p className="m-0 text-xs text-muted-foreground tabular-nums">{days.length}-day avg {tile.average}</p>}
        </div>
      ))}
    </section>
  );
};
