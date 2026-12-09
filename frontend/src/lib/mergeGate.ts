export interface MergeGatePr { url: string; number: number; side: string | null; status: string; checks: string | null; approvals: number; reviewers: string[]; conflict: boolean | null }
export interface LightStage { name: string; seconds: number }
export interface LightRunView { id: string; pr: string; by: string; state: string; startedAt: string; endedAt: string | null; stages: LightStage[]; files: string[]; result: string | null }
export interface MergeGateView { key: string; needed: number; prs: MergeGatePr[]; light: LightRunView | null }

export const MERGE_RULES: ReadonlyArray<readonly [string, string]> = [['Story, Task, mixed', '-2'], ['Bug', '-1'], ['[UAT Fix]', '-1'], ['[HOTFIX]', '-1']];
export const LIGHT_STAGE_NAMES = ['scout', 'brief', 'merge', 'resolve', 'verifier', 'browser', 'push'] as const;

export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;

const isOpen = (pr: MergeGatePr) => pr.status === 'open' || pr.status === 'draft';

export function waitingOn(gate: Pick<MergeGateView, 'needed' | 'prs'>): string {
  if (!gate.prs.length) return 'no pull request';
  const open = gate.prs.filter(isOpen);
  if (!open.length) return 'merged';
  if (open.some((pr) => pr.status === 'draft')) return 'waiting: draft';
  if (open.some((pr) => pr.conflict)) return 'waiting: conflict';
  if (open.some((pr) => pr.checks !== 'passing')) return 'waiting: CI';
  if (open.some((pr) => pr.approvals < gate.needed)) return 'waiting: approvals';
  return 'ready to merge';
}

export function stageCells(run: Pick<LightRunView, 'state' | 'stages'>): Array<{ name: string; time: string; state: 'done' | 'now' | 'todo' }> {
  const times = new Map(run.stages.map((stage) => [stage.name, stage.seconds]));
  const next = run.state === 'running' ? LIGHT_STAGE_NAMES.find((name) => !times.has(name)) : undefined;
  return LIGHT_STAGE_NAMES.map((name) => {
    const seconds = times.get(name);
    if (seconds !== undefined) return { name, time: clock(seconds), state: 'done' };
    return { name, time: name === next ? '…' : '—', state: name === next ? 'now' : 'todo' };
  });
}

export const averageText = (stats: { runs: number; averageSeconds: number | null } | null | undefined) => (
  stats && stats.averageSeconds !== null ? `${clock(stats.averageSeconds)} · ${stats.runs} run${stats.runs === 1 ? '' : 's'}` : 'no timed run yet'
);
