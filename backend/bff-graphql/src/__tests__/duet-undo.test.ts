import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { DuetRunner, MAX_PROPOSALS_PER_DAY, type RunnerJob } from '../integrations/duet-runner';
import { DEFAULT_DUET_SETTINGS, readDuetSettings, validateDuetSettings, type DuetSettings } from '../integrations/duet-settings';
import { parseDuetReply, type DuetOp } from '../integrations/duet-protocol';
import { readUndo, statusUndo, undoRefusal } from '../integrations/duet-undo';
import { writeProposal } from '../integrations/duet-proposals';

interface Row { id: string; developer: string; at: Date; source: string; saw: string; did: string; result: string; ticketKey: string | null; jobId: string | null; undo: string | null; undoneAt: Date | null }

function harness(options: { settings?: Partial<DuetSettings>; now?: Date; deps?: Record<string, unknown>; before?: string } = {}) {
  let clock = options.now ?? new Date('2026-12-12T03:00:00Z');
  let status = options.before ?? 'UAT MERGED';
  let labelsNow: string[] = [];
  const rows: Row[] = [];
  const jobs: RunnerJob[] = [];
  const cancelled: string[] = [];
  const store = {
    recordAction: async (input: { source: string; saw: string; did: string; result: string; ticketKey?: string | null; jobId?: string | null; undo?: unknown }) => {
      const row: Row = { id: `a${rows.length + 1}`, developer: 'Danu', at: clock, source: input.source, saw: input.saw, did: input.did, result: input.result, ticketKey: input.ticketKey ?? null, jobId: input.jobId ?? null, undo: input.undo ? JSON.stringify(input.undo) : null, undoneAt: null };
      rows.push(row);
      return row;
    },
    actions: async () => [...rows].reverse(),
    actionsDid: async (_developer: string, did: string, since?: Date) => rows.filter((row) => row.did === did && (!since || row.at >= since)),
    action: async (id: string) => rows.find((row) => row.id === id) ?? null,
    claimUndo: async (id: string, at: Date) => {
      const row = rows.find((item) => item.id === id);
      if (!row || row.undoneAt) return false;
      row.undoneAt = at;
      return true;
    },
    releaseUndo: async (id: string) => { const row = rows.find((item) => item.id === id); if (row) row.undoneAt = null; },
    addMessage: async (input: Record<string, unknown>) => ({ id: 'm1', ...input }),
    countMessages: async () => 0,
    addDecision: async () => ({ id: 'd1' }),
    session: async () => null,
    openReminders: async () => 0,
  };
  const runner = new DuetRunner({
    developer: () => 'Danu',
    now: () => clock,
    store,
    bus: { emit: async () => undefined },
    myKeys: async () => new Set(['QRD-1001']),
    conductor: {
      enqueue: async (job: RunnerJob) => { jobs.push(job); return { state: 'queued', jobId: `j${jobs.length}`, reason: null }; },
      limits: async () => ({ askBeforeMerge: false }),
      cancel: async (jobId: string) => { cancelled.push(jobId); return true; },
    },
    settings: async () => ({ ...DEFAULT_DUET_SETTINGS, ...options.settings }),
    notify: async () => undefined,
    newId: () => 'id1',
    labels: async () => labelsNow,
    statusNow: async () => status,
    board: async () => ({ tickets: [{ key: 'QRD-1001', title: 'T', status: options.before ?? 'UAT MERGED', labels: [], waitsOn: [], waitKeys: [] }], sprint: null, deadline: null }),
    ...(options.deps ?? {}),
  } as never);
  return { runner, rows, jobs, cancelled, setStatus: (value: string) => { status = value; }, setLabels: (value: string[]) => { labelsNow = value; }, advance: (ms: number) => { clock = new Date(clock.getTime() + ms); } };
}

const RUN = (key = 'QRD-1001'): DuetOp => ({ type: 'task', ticketKey: key, prompt: 'Build it', fix: false });

describe('undo specs', () => {
  it('reads only the four inverse kinds and ignores junk', () => {
    assert.deepEqual(readUndo('{"kind":"cancel","jobId":"j1"}'), { kind: 'cancel', jobId: 'j1' });
    assert.deepEqual(readUndo('{"kind":"policy","id":"p1"}'), { kind: 'policy', id: 'p1' });
    assert.deepEqual(readUndo('{"kind":"labels","ticketKey":"QRD-1001","add":["QA-FAIL"]}'), { kind: 'labels', ticketKey: 'QRD-1001', add: ['QA-FAIL'] });
    assert.equal(readUndo('{"kind":"labels","ticketKey":"QRD-1001","add":["urgent","QA-"]}'), null);
    assert.equal(readUndo('{"kind":"status","ticketKey":"QRD-1001","target":"Done","from":"UAT CHECK"}'), null);
    assert.equal(readUndo('{"kind":"status","ticketKey":"QRD-1001","target":"UAT MERGED"}'), null);
    assert.equal(readUndo('{"kind":"labels","ticketKey":"QRD-1001","add":[]}'), null);
    assert.equal(readUndo('nope'), null);
    assert.equal(readUndo(null), null);
  });

  it('keeps a previous status only when a status op can go back to it', () => {
    assert.deepEqual(statusUndo('QRD-1001', 'UAT MERGED', 'UAT CHECK'), { kind: 'status', ticketKey: 'QRD-1001', target: 'UAT MERGED', from: 'UAT CHECK' });
    assert.equal(statusUndo('QRD-1001', 'In Progress', 'UAT CHECK'), null);
    assert.equal(statusUndo('QRD-1001', null, 'UAT CHECK'), null);
  });

  it('refuses an undone, an older-than-24h and a non-reversible row', () => {
    const now = new Date('2026-12-12T03:00:00Z');
    const base = { undo: '{"kind":"cancel","jobId":"j1"}', undoneAt: null, at: new Date(now.getTime() - 3600_000) };
    assert.equal(undoRefusal(base, now), null);
    assert.match(undoRefusal({ ...base, undoneAt: now }, now) ?? '', /already undone/);
    assert.match(undoRefusal({ ...base, at: new Date(now.getTime() - 25 * 3600_000) }, now) ?? '', /older than 24 hours/);
    assert.match(undoRefusal({ ...base, undo: null }, now) ?? '', /cannot be undone/);
  });
});

describe('undo through the runner', () => {
  it('undoes a status transition back to the previous status through the status op', async () => {
    const { runner, rows, jobs, setStatus } = harness();
    await runner.runOp({ type: 'status', ticketKey: 'QRD-1001', target: 'UAT CHECK' }, 'duet');
    assert.deepEqual(readUndo(rows[0].undo), { kind: 'status', ticketKey: 'QRD-1001', target: 'UAT MERGED', from: 'UAT CHECK' });
    setStatus('UAT CHECK');
    const out = await runner.undoAction(rows[0].id);
    assert.equal(out.ok, true);
    assert.deepEqual(jobs.map((job) => [job.kind, job.payload?.target]), [['status', 'UAT CHECK'], ['status', 'UAT MERGED']]);
    assert.ok(rows.some((row) => /^Undid status QRD-1001 to UAT CHECK/.test(row.did)));
  });

  it('puts the cleared labels back', async () => {
    const added: Array<[string, string[]]> = [];
    const { runner, rows } = harness({ before: 'UAT CHECK', deps: { clearQaLabels: async () => ({ ok: true, reason: 'removed QA-FAIL', labels: ['QA-FAIL'] }), addLabels: async (key: string, labels: string[]) => { added.push([key, labels]); } } });
    await runner.runOp({ type: 'clear-qa-labels', ticketKey: 'QRD-1001' }, 'duet');
    await runner.undoAction(rows[0].id);
    assert.deepEqual(added, [['QRD-1001', ['QA-FAIL']]]);
  });

  it('refuses a status undo once the ticket moved on, and keeps the claim free', async () => {
    const { runner, rows, jobs, setStatus } = harness();
    await runner.runOp({ type: 'status', ticketKey: 'QRD-1001', target: 'UAT CHECK' }, 'duet');
    setStatus('Ready for Production');
    await assert.rejects(() => runner.undoAction(rows[0].id), /QRD-1001 is in Ready for Production now, not UAT CHECK: Undo would overwrite a newer move/);
    assert.equal(rows[0].undoneAt, null);
    assert.equal(jobs.length, 1);
  });

  it('keeps no undo for a held, refused or failed forward op', async () => {
    for (const state of ['held', 'failed', 'dropped']) {
      const { runner, rows } = harness({ deps: { conductor: { enqueue: async () => ({ state, jobId: 'j1', reason: 'x' }), limits: async () => ({ askBeforeMerge: false }), cancel: async () => true } } });
      await runner.runOp({ type: 'status', ticketKey: 'QRD-1001', target: 'UAT CHECK' }, 'duet');
      await runner.runOp(RUN(), 'duet');
      assert.deepEqual(rows.map((row) => row.undo), [null, null], state);
    }
    const none = harness({ deps: { conductor: { enqueue: async () => ({ state: 'queued', jobId: null, reason: null }), limits: async () => ({ askBeforeMerge: false }), cancel: async () => true } } });
    await none.runner.runOp(RUN(), 'duet');
    assert.equal(none.rows[0].undo, null);
  });

  it('releases the claim when the move back is held', async () => {
    let state = 'queued';
    const { runner, rows, setStatus } = harness({ deps: { conductor: { enqueue: async () => ({ state, jobId: 'j1', reason: null }), limits: async () => ({ askBeforeMerge: false }), cancel: async () => true } } });
    await runner.runOp({ type: 'status', ticketKey: 'QRD-1001', target: 'UAT CHECK' }, 'duet');
    setStatus('UAT CHECK');
    state = 'held';
    await assert.rejects(() => runner.undoAction(rows[0].id), /was held: nothing changed/);
    assert.equal(rows[0].undoneAt, null);
    state = 'queued';
    assert.equal((await runner.undoAction(rows[0].id)).ok, true);
  });

  it('puts labels back only while the ticket is in UAT CHECK with no newer QA label', async () => {
    const added: string[][] = [];
    const deps = { clearQaLabels: async () => ({ ok: true, reason: 'removed QA-FAIL', labels: ['QA-FAIL'] }), addLabels: async (_key: string, labels: string[]) => { added.push(labels); } };
    const newer = harness({ before: 'UAT CHECK', deps });
    await newer.runner.runOp({ type: 'clear-qa-labels', ticketKey: 'QRD-1001' }, 'duet');
    newer.setLabels(['QA-PASS']);
    await assert.rejects(() => newer.runner.undoAction(newer.rows[0].id), /QA-PASS now: a newer QA result stands/);
    const moved = harness({ before: 'UAT CHECK', deps });
    await moved.runner.runOp({ type: 'clear-qa-labels', ticketKey: 'QRD-1001' }, 'duet');
    moved.setStatus('UAT MERGED');
    await assert.rejects(() => moved.runner.undoAction(moved.rows[0].id), /is in UAT MERGED now/);
    assert.deepEqual(added, []);
  });

  it('refuses a spec that does not match its row', async () => {
    const { runner, rows } = harness({ deps: { addLabels: async () => undefined } });
    const store = (runner as unknown as { deps: { store: { recordAction(input: unknown): Promise<unknown> } } }).deps.store;
    await store.recordAction({ source: 'Duet', saw: 'x', did: 'Stopped qa', result: 'ok', ticketKey: 'QRD-1001', jobId: 'j1', undo: { kind: 'cancel', jobId: 'j9' } });
    await store.recordAction({ source: 'Duet', saw: 'x', did: 'Cleared', result: 'ok', ticketKey: 'QRD-1001', undo: { kind: 'labels', ticketKey: 'QRD-1002', add: ['QA-FAIL'] } });
    await assert.rejects(() => runner.undoAction(rows[0].id), /Unknown action/);
    await assert.rejects(() => runner.undoAction(rows[1].id), /Unknown action/);
  });

  it('cancels the queued job of an enqueue', async () => {
    const { runner, rows, cancelled } = harness();
    await runner.runOp(RUN(), 'duet');
    assert.deepEqual(readUndo(rows[0].undo), { kind: 'cancel', jobId: 'j1' });
    await runner.undoAction(rows[0].id);
    assert.deepEqual(cancelled, ['j1']);
  });

  it('switches a policy off', async () => {
    const off: string[] = [];
    const { runner, rows } = harness({ deps: { disablePolicy: async (id: string) => { off.push(id); } } });
    await (runner as unknown as { deps: { store: { recordAction(input: unknown): Promise<unknown> } } }).deps.store.recordAction({ source: 'Owner', saw: 'x', did: 'Added policy: a', result: 'done', undo: { kind: 'policy', id: 'p1' } });
    await runner.undoAction(rows[0].id);
    assert.deepEqual(off, ['p1']);
  });

  it('refuses a post: nothing to take back', async () => {
    const { runner, rows } = harness();
    await runner.runOp({ type: 'discord-post', ticketKey: 'QRD-1001', text: 'hi', users: [] }, 'duet');
    assert.equal(rows[0].undo, null);
    await assert.rejects(() => runner.undoAction(rows[0].id), /cannot be undone/);
    await runner.runOp({ type: 'jira-comment', ticketKey: 'QRD-1001', text: 'hi', evidence: '20261212T030000Z' }, 'duet');
    assert.equal(rows[1].undo, null);
  });

  it('refuses an action older than 24 hours', async () => {
    const { runner, rows, advance, cancelled } = harness();
    await runner.runOp(RUN(), 'duet');
    advance(25 * 3600_000);
    await assert.rejects(() => runner.undoAction(rows[0].id), /older than 24 hours/);
    assert.deepEqual(cancelled, []);
  });

  it('refuses a second undo of the same action and records one Undid row', async () => {
    const { runner, rows, cancelled } = harness();
    await runner.runOp(RUN(), 'duet');
    await runner.undoAction(rows[0].id);
    await assert.rejects(() => runner.undoAction(rows[0].id), /already undone/);
    assert.deepEqual(cancelled, ['j1']);
    assert.equal(rows.filter((row) => row.did.startsWith('Undid ')).length, 1);
  });

  it('releases the claim when the inverse fails, so the owner can try again', async () => {
    let ok = false;
    const { runner, rows } = harness({ deps: { conductor: { enqueue: async () => ({ state: 'queued', jobId: 'j1', reason: null }), limits: async () => ({ askBeforeMerge: false }), cancel: async () => ok } } });
    await runner.runOp(RUN(), 'duet');
    await assert.rejects(() => runner.undoAction(rows[0].id), /could not be stopped/);
    ok = true;
    assert.equal((await runner.undoAction(rows[0].id)).ok, true);
  });

  it('refuses when the setting is off, for a hands-off ticket and for an unknown action', async () => {
    const off = harness({ settings: { undo: false } });
    await off.runner.runOp(RUN(), 'duet');
    await assert.rejects(() => off.runner.undoAction(off.rows[0].id), /Undo is off/);
    const hands = harness();
    await hands.runner.runOp(RUN(), 'duet');
    const handsOff = harness({ settings: { handsOff: ['QRD-1001'] } });
    handsOff.rows.push({ ...hands.rows[0], id: 'a1' });
    await assert.rejects(() => handsOff.runner.undoAction('a1'), /hands-off/);
    await assert.rejects(() => hands.runner.undoAction('nope'), /Unknown action/);
  });
});

describe('dry run', () => {
  it('records Would rows and queues, stops, labels, shells and posts nothing', async () => {
    const fail = (name: string) => async () => { throw new Error(`side effect: ${name}`); };
    const { runner, rows, jobs, cancelled } = harness({
      settings: { dryRun: true, shellOps: true },
      deps: {
        stopWork: fail('stopWork'), clearQaLabels: fail('clearQaLabels'), shell: fail('shell'), announce: fail('announce'), addLabels: fail('addLabels'), proposeFix: fail('proposeFix'),
        conductor: { enqueue: fail('enqueue'), limits: async () => ({ askBeforeMerge: false }), cancel: fail('cancel'), prioritizeQa: fail('prioritizeQa') },
        bus: { emit: fail('emit') },
      },
    });
    const ops: DuetOp[] = [
      RUN(), { type: 'qa', ticketKey: 'QRD-1001', prs: [], first: true }, { type: 'status', ticketKey: 'QRD-1001', target: 'UAT CHECK' },
      { type: 'jira-comment', ticketKey: 'QRD-1001', text: 'hi', evidence: '20261212T030000Z' }, { type: 'discord-post', ticketKey: 'QRD-1001', text: 'hi', users: [] },
      { type: 'stop', ticketKey: 'QRD-1001', what: 'qa' }, { type: 'clear-qa-labels', ticketKey: 'QRD-1001' }, { type: 'shell', cmd: 'git fetch origin' },
      { type: 'merge', ticketKey: 'QRD-1001', prs: ['https://github.com/o/r/pull/1'], dependsOn: [] },
      { type: 'for-lead', ticketKey: null, url: 'https://github.com/o/r/pull/1', text: 'x' }, { type: 'remind', at: '+30', text: 'x', ticketKey: null },
      { type: 'propose-fix', title: 'T', problem: 'P', evidence: 'E', suggestion: '' },
    ];
    for (const op of ops) await runner.runOp(op, 'developer');
    assert.deepEqual(jobs, []);
    assert.deepEqual(cancelled, []);
    assert.ok(rows.length >= ops.length - 1);
    assert.ok(rows.every((row) => /^Would /.test(row.did) || /^Refused /.test(row.did)), rows.map((row) => row.did).join(' | '));
    assert.ok(rows.every((row) => row.undo === null));
    assert.ok(rows.some((row) => row.did === 'Would queue task QRD-1001' && row.result.startsWith('dry-run')));
  });

  it('two dry-run wakes write one Would row for the same action', async () => {
    const { runner, rows, advance } = harness({ settings: { dryRun: true } });
    await runner.runOp(RUN(), 'duet');
    advance(5 * 60_000);
    await runner.runOp(RUN(), 'duet');
    assert.equal(rows.filter((row) => row.did === 'Would queue task QRD-1001').length, 1);
    advance(24 * 3600_000);
    await runner.runOp(RUN(), 'duet');
    assert.equal(rows.filter((row) => row.did === 'Would queue task QRD-1001').length, 2);
  });

  it('a dry-run owner override queues, announces and records nothing live', async () => {
    const told: string[] = [];
    const { runner, rows } = harness({ settings: { dryRun: true, ownerOverride: true }, deps: { announce: async (_key: string, text: string) => { told.push(text); return { ok: true, result: 'sent' }; } } });
    const out = await runner.overrideApprovals({ ticketKey: 'QRD-1001', prUrl: 'https://github.com/o/r/pull/1', prNumber: 1, reason: 'urgent', overrideSha: 'a'.repeat(40) });
    assert.equal(out.ok, true);
    assert.match(out.reason, /^dry-run:/);
    assert.deepEqual(told, []);
    assert.ok(rows.every((row) => /^Would /.test(row.did)), rows.map((row) => row.did).join(' | '));
  });

  it('undo in dry run only records what it would do', async () => {
    const live = harness();
    await live.runner.runOp(RUN(), 'duet');
    const dry = harness({ settings: { dryRun: true } });
    dry.rows.push({ ...live.rows[0] });
    const out = await dry.runner.undoAction('a1');
    assert.match(out.reason, /dry run/);
    assert.deepEqual(dry.cancelled, []);
  });

  it('is off by default and read from the stored setting only when true', () => {
    assert.equal(DEFAULT_DUET_SETTINGS.dryRun, false);
    assert.equal(readDuetSettings('{"dryRun":"yes"}').dryRun, false);
    assert.equal(readDuetSettings('{"dryRun":true}').dryRun, true);
    assert.equal(validateDuetSettings({ ...DEFAULT_DUET_SETTINGS, dryRun: true }).dryRun, true);
    assert.throws(() => validateDuetSettings({ ...DEFAULT_DUET_SETTINGS, dryRun: 'yes' }), /dryRun must be true or false/);
  });
});

describe('propose-fix', () => {
  const proposal = { type: 'propose-fix', title: 'Retry brake ignores env runs', problem: 'A run with an env cause loops.', evidence: 'run 20261211T010000Z', suggestion: 'Count env runs.' };

  it('parses with a title, a problem and evidence', () => {
    const ok = parseDuetReply(`\`\`\`duet\n${JSON.stringify({ do: [proposal] })}\n\`\`\``);
    assert.ok(ok.ok && ok.reply.do[0].type === 'propose-fix');
    const bad = parseDuetReply(`\`\`\`duet\n${JSON.stringify({ do: [{ ...proposal, evidence: '' }] })}\n\`\`\``);
    assert.ok(bad.ok && bad.reply.do.length === 0 && /evidence/.test(bad.reply.refused[0]));
  });

  it('writes a draft under the proposals folder and stops at 3 a day', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'duet-proposals-'));
    try {
      const { runner, rows } = harness({ deps: { proposeFix: (input: Parameters<typeof writeProposal>[1], now: Date) => writeProposal(root, input, now) } });
      const results: string[] = [];
      for (let index = 0; index < MAX_PROPOSALS_PER_DAY + 1; index += 1) results.push(await runner.runOp({ ...proposal, title: `${proposal.title} ${index}` } as DuetOp, 'duet'));
      assert.deepEqual(results, ['done', 'done', 'done', 'refused']);
      const files = readdirSync(path.join(root, 'duet-proposals'));
      assert.equal(files.length, 3);
      const text = readFileSync(path.join(root, 'duet-proposals', files[0]), 'utf8');
      assert.match(text, /^# Retry brake ignores env runs 0/);
      assert.match(text, /## Evidence\nrun 20261211T010000Z/);
      assert.match(rows.at(-1)?.result ?? '', /3 fix proposals today/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('caps at 3 even when a title starts with dropped, and masks the title in the rows', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'duet-proposals-'));
    try {
      const { runner, rows } = harness({ deps: { proposeFix: (input: Parameters<typeof writeProposal>[1], now: Date) => writeProposal(root, input, now) } });
      const results: string[] = [];
      for (const title of ['dropped a', 'dropped b', 'dropped c ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'dropped d']) results.push(await runner.runOp({ ...proposal, title } as DuetOp, 'duet'));
      assert.deepEqual(results, ['done', 'done', 'done', 'refused']);
      assert.equal(readdirSync(path.join(root, 'duet-proposals')).length, 3);
      assert.ok(rows.every((row) => !row.result.includes('ghp_abcdefghijklmnopqrstuvwxyz0123456789')));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('records a refusal when the file cannot be written, and the slot stays used', async () => {
    const { runner, rows } = harness({ deps: { proposeFix: async () => { throw new Error('disk full'); } } });
    assert.equal(await runner.runOp(proposal as DuetOp, 'duet'), 'refused');
    assert.ok(rows.some((row) => row.did === 'Wrote fix proposal' && row.result.startsWith('queued:')));
    assert.ok(rows.some((row) => /could not be written: disk full/.test(row.result)));
  });

  it('refuses a proposals folder that is a symlink out of the blackboard', async (t) => {
    const root = mkdtempSync(path.join(tmpdir(), 'duet-proposals-'));
    const outside = mkdtempSync(path.join(tmpdir(), 'duet-outside-'));
    try {
      try {
        symlinkSync(outside, path.join(root, 'duet-proposals'), 'junction');
      } catch {
        t.skip('this system cannot create a symlink');
        return;
      }
      await assert.rejects(() => writeProposal(root, proposal as never, new Date('2026-12-12T03:00:00Z')), /symlink|outside/);
      assert.deepEqual(readdirSync(outside), []);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('counts per day: the next day writes again, and the setting turns it off', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'duet-proposals-'));
    try {
      const deps = { proposeFix: (input: Parameters<typeof writeProposal>[1], now: Date) => writeProposal(root, input, now) };
      const day = harness({ deps });
      for (let index = 0; index < 3; index += 1) await day.runner.runOp({ ...proposal, title: `a${index}` } as DuetOp, 'duet');
      day.advance(24 * 3600_000);
      assert.equal(await day.runner.runOp({ ...proposal, title: 'b' } as DuetOp, 'duet'), 'done');
      const off = harness({ deps, settings: { proposeFix: false } });
      assert.equal(await off.runner.runOp(proposal as DuetOp, 'duet'), 'refused');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('masks a secret in the draft', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'duet-proposals-'));
    try {
      const file = await writeProposal(root, { ...proposal, evidence: 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789' } as never, new Date('2026-12-12T03:00:00Z'));
      assert.doesNotMatch(readFileSync(path.join(root, file), 'utf8'), /ghp_abcdefghijklmnopqrstuvwxyz0123456789/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
