import { lightSettingsLine, type LightSettings } from './light-runner';

export const LIGHT_STAGES = ['scout', 'brief', 'merge', 'resolve', 'verifier', 'browser', 'push'] as const;
export const LIGHT_RESULTS = ['pushed', 'tests-failed', 'over-limit', 'failed'] as const;
export type LightResult = typeof LIGHT_RESULTS[number];
export interface LightStage { name: string; seconds: number }
export interface LightRun {
  id: string;
  ticketKey: string;
  pr: string;
  by: 'gate' | 'owner';
  state: 'running' | 'done';
  startedAt: string;
  endedAt: string | null;
  jobId: string | null;
  stages: LightStage[];
  files: string[];
  result: LightResult | null;
}
export interface LightStartResult { started: boolean; reason: string | null; run: LightRun | null }

const MAX_RUNS = 200;
const WEEK_MS = 7 * 24 * 3600 * 1000;
const STAGE_LINE = /^DOCK-LIGHT-STAGE (\S+) ([a-z]+) (\d+)\s*$/gm;
const RUN_LINE = /^DOCK-LIGHT-RUN (\S+) result=(\S+)(?: files=(.*))?$/m;

export function conflictPrompt(input: { key: string; runId: string; pr: string; settings: LightSettings }): string {
  const { key, runId, pr, settings } = input;
  return [
    `Use the sous skill. Run sous-light-runner on ticket ${key} (source conflict) from the blackboard and ledger (node $K/status.cjs show ${key}); do not start over.`,
    lightSettingsLine(settings),
    `Pull request with a conflict against its base branch: ${pr}`,
    `1. Scout and brief as usual. Read the head and base branch with gh pr view ${pr} --json headRefName,baseRefName.`,
    '2. On the head branch run git fetch origin <base> and git merge origin/<base>: merge the base branch into the pull request branch. Never rebase, never force push, never change the base branch.',
    `3. Count the conflicted production files and lines. Over ${settings.lightMaxFiles} files or ${settings.lightMaxLines} lines: git merge --abort, push nothing, and end with result=over-limit.`,
    '4. Resolve the conflict, keeping what both sides meant, then run the related tests and type checks of the files this run changed.',
    '5. The verifier and the browser check cover only the files this run changed.',
    '6. A failing test or type check: push nothing and end with result=tests-failed.',
    '7. Otherwise commit the merge without a Co-Authored-By trailer and push it to the head branch.',
    `After each stage write one line: DOCK-LIGHT-STAGE ${runId} <${LIGHT_STAGES.join('|')}> <seconds>. Write each stage and its time to the ledger too.`,
    'Do not post anything to Discord, Jira or GitHub comments. Do not merge the pull request.',
    'The last line of your reply is exactly:',
    `DOCK-LIGHT-RUN ${runId} result=<${LIGHT_RESULTS.join('|')}> files=<changed files, comma separated>`,
  ].join('\n');
}

export function parseStages(text: string, runId: string): LightStage[] {
  const seen = new Map<string, number>();
  for (const match of text.matchAll(STAGE_LINE)) {
    if (match[1] === runId && (LIGHT_STAGES as readonly string[]).includes(match[2])) seen.set(match[2], Number(match[3]));
  }
  return LIGHT_STAGES.filter((name) => seen.has(name)).map((name) => ({ name, seconds: seen.get(name)! }));
}

export function parseLightRun(text: string, runId: string): { result: LightResult; stages: LightStage[]; files: string[] } | null {
  const lines = text.split('\n').filter((line) => line.startsWith(`DOCK-LIGHT-RUN ${runId} `));
  const match = lines.length ? RUN_LINE.exec(lines[lines.length - 1].trim()) : null;
  if (!match) return null;
  const result = (LIGHT_RESULTS as readonly string[]).includes(match[2]) ? match[2] as LightResult : 'failed';
  const listed = (match[3] ?? '').trim();
  const files = listed.startsWith('<') ? [] : listed.split(',').map((file) => file.trim()).filter(Boolean);
  return { result, stages: parseStages(text, runId), files };
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
export const stageLine = (stages: LightStage[]) => stages.map((stage) => `${stage.name} ${clock(stage.seconds)}`).join(' · ');

export function lightStats(runs: LightRun[], now: Date): { runs: number; averageSeconds: number | null } {
  const timed = runs.filter((run) => run.state === 'done' && run.stages.length && run.endedAt && now.getTime() - Date.parse(run.endedAt) <= WEEK_MS);
  if (!timed.length) return { runs: 0, averageSeconds: null };
  const total = timed.reduce((sum, run) => sum + run.stages.reduce((own, stage) => own + stage.seconds, 0), 0);
  return { runs: timed.length, averageSeconds: Math.round(total / timed.length) };
}

export interface LightConflictsDeps {
  settings(): Promise<LightSettings>;
  runs(): Promise<LightRun[]>;
  save(runs: LightRun[]): Promise<unknown>;
  enqueue(job: { ticketKey: string; prompt: string; dedupKey: string; reason: string }): Promise<{ state: string; jobId: string | null; reason: string | null }>;
  jobSession(jobId: string): Promise<string | null>;
  message(sessionId: string, contains: string): Promise<string | null>;
  record(key: string, detail: string): Promise<unknown>;
  ledger(args: string[]): Promise<unknown>;
  notify(message: { title: string; body: string; url: string; tag: string }): Promise<unknown>;
  now(): Date;
  id(): string;
}

const LIVE_JOB = new Set(['queued', 'running', 'held', 'done']);

export class LightConflicts {
  constructor(private readonly deps: LightConflictsDeps) {}

  async start(key: string, pr: string, by: LightRun['by']): Promise<LightStartResult> {
    const settings = await this.deps.settings();
    if (!settings.lightRunnerOn || !settings.lightForConflicts) return { started: false, reason: 'the light runner does not take merge conflicts (Settings › Sous flow)', run: null };
    const runs = await this.deps.runs();
    const open = runs.find((run) => run.state === 'running' && run.pr === pr);
    if (open) return { started: false, reason: 'a light run is already on this conflict', run: open };
    const id = this.deps.id();
    const prompt = conflictPrompt({ key, runId: id, pr, settings });
    const job = await this.deps.enqueue({ ticketKey: key, prompt, dedupKey: `light-conflict:${pr}:${id}`, reason: by === 'owner' ? 'Owner: resolve with the light runner' : 'Merge gate: conflict with the base branch' });
    if (!LIVE_JOB.has(job.state)) return { started: false, reason: job.reason ?? `the light run was ${job.state}`, run: null };
    const run: LightRun = { id, ticketKey: key, pr, by, state: 'running', startedAt: this.deps.now().toISOString(), endedAt: null, jobId: job.jobId, stages: [], files: [], result: null };
    await this.deps.save([run, ...runs].slice(0, MAX_RUNS));
    await this.deps.record(key, `Light run ${id} started on ${pr} (${by === 'owner' ? 'owner' : 'merge gate conflict'})`);
    return { started: true, reason: null, run };
  }

  async onTurnEnded(turn: { sessionId: string; ticketKey: string | null }): Promise<void> {
    if (!turn.ticketKey) return;
    const runs = await this.deps.runs();
    const open = runs.filter((run) => run.state === 'running' && run.ticketKey === turn.ticketKey);
    let changed = false;
    for (const run of open) {
      const text = await this.deps.message(turn.sessionId, `DOCK-LIGHT-RUN ${run.id} `);
      const parsed = text ? parseLightRun(text, run.id) : null;
      if (!parsed) continue;
      Object.assign(run, { state: 'done', endedAt: this.deps.now().toISOString(), ...parsed });
      changed = true;
      const files = parsed.files.length ? ` · files ${parsed.files.join(', ')}` : '';
      await this.deps.record(run.ticketKey, `Light run ${run.id} ${parsed.result}: ${stageLine(parsed.stages) || 'no stage times'}${files}`);
      const times = parsed.stages.map((stage) => `${stage.name} ${stage.seconds}s`).join(', ');
      await this.deps.ledger([
        'handoff', run.ticketKey, 'light-run',
        `status=${parsed.result === 'pushed' ? 'done' : 'blocked'}`,
        `summary=Light run ${run.id} ${parsed.result}: ${times || 'no stage times'}`,
        `evidence=${run.pr}`,
        `unverified=${times ? 'none' : 'no stage times'}`,
      ]).catch(() => null);
      if (parsed.result !== 'pushed') {
        const body = parsed.result === 'over-limit'
          ? `The conflict on ${run.pr} is over the light runner limit. Resolve it by hand.`
          : parsed.result === 'tests-failed'
            ? `The light run merged the base branch into ${run.pr}, but tests failed, so nothing was pushed.`
            : `The light run on ${run.pr} did not finish. Nothing was pushed.`;
        await this.deps.notify({ title: `${run.ticketKey}: light run ${parsed.result}`, body, url: `/detail/${encodeURIComponent(run.ticketKey)}`, tag: `light-conflict-${run.id}` });
      }
    }
    if (changed) await this.deps.save(runs);
  }

  async current(key: string): Promise<LightRun | null> {
    const run = (await this.deps.runs()).find((item) => item.ticketKey === key) ?? null;
    if (!run || run.state !== 'running' || !run.jobId) return run;
    const session = await this.deps.jobSession(run.jobId).catch(() => null);
    const text = session ? await this.deps.message(session, `DOCK-LIGHT-STAGE ${run.id} `).catch(() => null) : null;
    return text ? { ...run, stages: parseStages(text, run.id) } : run;
  }

  async stats(): Promise<{ runs: number; averageSeconds: number | null }> {
    return lightStats(await this.deps.runs(), this.deps.now());
  }
}
