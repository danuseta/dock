export interface RetentionRun { key: string; runId: string; pass?: boolean }
export interface RetentionOptions { keepNewest: number; maxAgeDays: number; diskUsedPct: number | null; now: Date }

export const RETENTION_DEFAULTS = { keepNewest: 2, maxAgeDays: 7, tightDiskPct: 90 } as const;

/** `20261201T091000Z` to its time; NaN when the id is not a run stamp. */
export function runTime(runId: string): number {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(runId);
  return match ? Date.UTC(+match[1], +match[2] - 1, +match[3], +match[4], +match[5], +match[6]) : NaN;
}

/**
 * The runs whose videos and pw-output go: all but the newest `keepNewest` of each ticket (one when the disk is 90 % full
 * or more), and every run older than `maxAgeDays` except a ticket's newest. A ticket's newest passing run (`pass`: a
 * finished LOLOS run, not smoke) always stays. summary.md, results.json, progress.json and logs stay with the run.
 */
export function retentionPlan(runs: RetentionRun[], opts: RetentionOptions): RetentionRun[] {
  const keep = opts.diskUsedPct !== null && opts.diskUsedPct >= RETENTION_DEFAULTS.tightDiskPct ? 1 : Math.max(1, opts.keepNewest);
  const oldest = opts.now.getTime() - opts.maxAgeDays * 24 * 3600 * 1000;
  const byKey = new Map<string, RetentionRun[]>();
  for (const run of runs) {
    if (!Number.isFinite(runTime(run.runId))) continue;
    byKey.set(run.key, [...(byKey.get(run.key) ?? []), run]);
  }
  const drop: RetentionRun[] = [];
  for (const list of byKey.values()) {
    const sorted = [...list].sort((a, b) => b.runId.localeCompare(a.runId));
    const lastPass = sorted.find((run) => run.pass === true);
    sorted.forEach((run, index) => {
      if (index === 0 || run === lastPass) return;
      if (index >= keep || runTime(run.runId) < oldest) drop.push(run);
    });
  }
  return drop;
}
