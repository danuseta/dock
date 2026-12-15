import test from 'node:test';
import assert from 'node:assert';
import { GraphQLError } from 'graphql';
import { PinRateLimiter } from '../auth/session';
import { createDuetResolvers, DUET_WORKSPACE_ONLY, rateLimitedPin, withDuetEntry, type ConductorFacade, type DuetFacade } from '../resolvers/duet';
import { OrchestratorInputError } from '../integrations/orchestrator';

function fakeDuet(overrides: Partial<DuetFacade> = {}): DuetFacade & { calls: string[] } {
  const calls: string[] = [];
  const record = (name: string, value: unknown) => async () => {
    calls.push(name);
    return value;
  };
  return {
    calls,
    status: record('status', { state: 'active' }),
    plan: async (date) => {
      calls.push(`plan:${date}`);
      return { date: date ?? '2026-12-03', items: [] };
    },
    messages: async () => [{ id: 'm1' }],
    actions: async () => [],
    events: async () => [],
    agentInfo: record('agentInfo', { slug: 'duet' }),
    progress: record('progress', { total: 0, tickets: [] }),
    score: async () => [],
    pipeline: async () => [],
    capacity: async () => ({ enabled: true, offAt: '23:00', now: '2026-12-12T08:00:00.000Z', slots: [], rows: [] }),
    risk: async () => ({ enabled: true, total: 2, done: 1, byStatus: [], atRisk: [] }),
    drafts: async () => [{ id: 'blocker:QRD-1001:QRD-2002:2026-12-08', ticketKey: 'QRD-1001' }],
    ownerOverrideOn: async () => false,
    sendDraft: async (id) => {
      calls.push(`sendDraft:${id}`);
      return { id, state: 'sent' };
    },
    dismissDraft: async (id) => {
      calls.push(`dismissDraft:${id}`);
      return true;
    },
    policies: async () => [],
    digest: async () => [],
    addPolicy: async (input) => input,
    setPolicy: async (id, enabled) => ({ id, enabled }),
    overrideApprovals: async (key, prNumber, reason, expectedSha) => ({ ok: true, reason: `${key}#${prNumber}:${reason}:${expectedSha}` }),
    overridePreview: async () => ({ headSha: 'abc1234def', title: 'Fix' }),
    ownsTicket: async (key) => key === 'QRD-1001',
    dossier: async (key) => ({ ticketKey: key, triage: null, decisions: [], attempts: [], qaRunId: null, qaVerdict: null, testedHeadBe: null, testedHeadFe: null }),
    claims: async () => [],
    feed: async () => [],
    retro: async (weekStart) => ({ weekStart: weekStart ?? '2026-12-06' }),
    undoAction: async (id) => {
      calls.push(`undoAction:${id}`);
      return { ok: true, reason: 'stopped' };
    },
    health: record('health', { ok: true, problems: [] }),
    qaControl: record('qaControl', { active: null, queue: [], preflight: null, heals: [], quarantined: [], flakyQuarantine: true }),
    qaStop: async (key) => {
      calls.push(`qaStop:${key}`);
      return { ok: true, reason: 'QA runner' };
    },
    qaPrioritize: async (key) => {
      calls.push(`qaPrioritize:${key}`);
      return { ok: true, reason: 'queued' };
    },
    activity: async (kind) => {
      calls.push(`activity:${kind}`);
      return true;
    },
    start: record('start', { state: 'active' }),
    setPaused: async (paused) => {
      calls.push(`setPaused:${paused}`);
      return { paused };
    },
    setSettings: async () => { calls.push('setSettings'); return {}; },
    send: async (text) => ({ text }),
    answer: async () => ({}),
    markSeen: async () => true,
    daily: async () => ({}),
    setDaily: async () => ({}),
    persona: async () => ({}),
    setPersona: async () => ({}),
    agenda: async () => null,
    previewAgenda: async () => ({}),
    startDecision: async () => null,
    holdStart: async () => null,
    askStartAgain: async () => null,
    movePlanItem: async () => ({}),
    lockPlanItem: async () => ({}),
    addPlanItem: async () => ({}),
    removePlanItem: async () => ({}),
    setPlanItemState: async () => ({}),
    libraryEntry: () => ({ slug: 'duet', kind: 'lead' }),
    ...overrides,
  };
}

function fakeConductor(overrides: Partial<ConductorFacade> = {}): ConductorFacade {
  return {
    view: async () => ({ holding: false }),
    status: async () => ({ jobs: [] }),
    setLimits: async (input) => input,
    ...overrides,
  };
}

const ctx = {};

function build(mode: string, duet = fakeDuet(), conductor = fakeConductor(), pin: ((pin: string, context: unknown) => Promise<boolean>) | null = async (value) => value === '1234') {
  return createDuetResolvers({ duet: () => duet, conductor: () => conductor, mode: () => mode, ...(pin ? { pin } : {}), now: () => new Date('2026-12-03T20:00:00.000Z') });
}

test('duet resolvers', async (t) => {
  await t.test('reads go to the Duet service on the workspace DOCK', async () => {
    const duet = fakeDuet();
    const r = build('workspace', duet);
    assert.deepStrictEqual(await r.Query.duetStatus(), { state: 'active' });
    assert.deepStrictEqual(await r.Query.duetPlan(null, { date: '2026-12-01' }), { date: '2026-12-01', items: [] });
    assert.deepStrictEqual(await r.Query.duetMessages(null, {}), [{ id: 'm1' }]);
    assert.deepStrictEqual(await r.Mutation.setDuetPaused(null, { paused: true }), { paused: true });
    assert.deepStrictEqual(duet.calls, ['status', 'plan:2026-12-01', 'setPaused:true']);
  });

  await t.test('a laptop DOCK answers unavailable and empty lists without calling the service', async () => {
    const duet = fakeDuet();
    const r = build('laptop', duet);
    const status = (await r.Query.duetStatus()) as { state: string; paused: boolean; unseen: number };
    assert.strictEqual(status.state, 'unavailable');
    assert.strictEqual(status.paused, false);
    assert.strictEqual(status.unseen, 0);
    assert.deepStrictEqual(await r.Query.duetPlan(null, {}), { date: '2026-12-04', items: [], workable: 0, held: [], changes: [], updatedAt: null });
    assert.deepStrictEqual(await r.Query.duetMessages(null, {}), []);
    assert.deepStrictEqual(await r.Query.duetActions(null, {}), []);
    assert.deepStrictEqual(await r.Query.duetEvents(null, {}), []);
    assert.strictEqual(await r.WorkspaceResources.conductor(), null);
    assert.deepStrictEqual(duet.calls, []);
  });

  await t.test('mutations on a laptop DOCK throw the workspace-only message', async () => {
    const r = build('laptop');
    for (const call of [
      () => r.Mutation.startDuet(),
      () => r.Mutation.sendDuetMessage(null, { text: 'hi' }),
      () => r.Mutation.setConductorLimits(null, { input: {} }),
      () => r.Mutation.markDuetSeen(),
      () => r.Query.conductorStatus(),
      () => r.Query.duetAgent(),
    ]) {
      await assert.rejects(call, (error: unknown) => error instanceof GraphQLError && error.message === DUET_WORKSPACE_ONLY);
    }
  });

  await t.test('input errors become BAD_USER_INPUT, other errors pass through', async () => {
    const r = build('workspace', fakeDuet({ movePlanItem: async () => { throw new OrchestratorInputError('The item is locked'); } }), fakeConductor({ setLimits: async () => { throw new Error('db down'); } }));
    await assert.rejects(() => r.Mutation.movePlanItem(null, { id: 'a', toIndex: 0 }), (error: unknown) =>
      error instanceof GraphQLError && error.message === 'The item is locked' && error.extensions.code === 'BAD_USER_INPUT');
    await assert.rejects(() => r.Mutation.setConductorLimits(null, { input: {} }), (error: unknown) => !(error instanceof GraphQLError) && (error as Error).message === 'db down');
  });

  await t.test('the conductor field resolver turns a failure into null', async () => {
    const r = build('workspace', fakeDuet(), fakeConductor({ view: async () => { throw new Error('boom'); } }));
    assert.strictEqual(await r.WorkspaceResources.conductor(), null);
    assert.deepStrictEqual(await build('workspace').WorkspaceResources.conductor(), { holding: false });
  });

  await t.test('duetProgress, duetHealth and duetActivity reach the facade on the workspace; laptop gets empty answers', async () => {
    const duet = fakeDuet();
    const r = build('workspace', duet);
    assert.deepStrictEqual(await r.Query.duetProgress(), { total: 0, tickets: [] });
    assert.deepStrictEqual(await r.Query.duetHealth(), { ok: true, problems: [] });
    assert.strictEqual(await r.Mutation.duetActivity(null, { kind: 'active' }), true);
    assert.ok(duet.calls.includes('activity:active'));
    const laptop = build('laptop');
    assert.strictEqual(((await laptop.Query.duetProgress()) as { total: number }).total, 0);
    assert.deepStrictEqual(await laptop.Query.duetHealth(), { ok: false, problems: [DUET_WORKSPACE_ONLY] });
    await assert.rejects(() => laptop.Mutation.duetActivity(null, { kind: 'active' }), (error: unknown) => error instanceof GraphQLError);
  });

  await t.test('duetDossier answers only for the owner tickets', async () => {
    const r = build('workspace');
    assert.strictEqual(((await r.Query.duetDossier(null, { key: 'QRD-1001' })) as { ticketKey: string }).ticketKey, 'QRD-1001');
    await assert.rejects(() => r.Query.duetDossier(null, { key: 'QRD-2002' }), (error: unknown) => error instanceof GraphQLError && error.extensions.code === 'BAD_USER_INPUT');
    await assert.rejects(() => build('laptop').Query.duetDossier(null, { key: 'QRD-1001' }), (error: unknown) => error instanceof GraphQLError);
    assert.deepStrictEqual(await build('laptop').Query.duetPipeline(), []);
    assert.deepStrictEqual(await build('laptop').Query.duetFeed(null, {}), []);
  });

  await t.test('duetQaControl reads the facade; stop and move-first work only on the owner tickets and the workspace', async () => {
    const duet = fakeDuet();
    const r = build('workspace', duet);
    assert.deepStrictEqual(await r.Query.duetQaControl(), { active: null, queue: [], preflight: null, heals: [], quarantined: [], flakyQuarantine: true });
    assert.deepStrictEqual(await r.Mutation.duetQaStop(null, { key: 'QRD-1001' }), { ok: true, reason: 'QA runner' });
    assert.deepStrictEqual(await r.Mutation.duetQaPrioritize(null, { key: 'QRD-1001' }), { ok: true, reason: 'queued' });
    for (const field of ['duetQaStop', 'duetQaPrioritize'] as const) {
      await assert.rejects(() => r.Mutation[field](null, { key: 'QRD-2002' }), (error: unknown) => error instanceof GraphQLError && error.extensions.code === 'BAD_USER_INPUT');
      await assert.rejects(() => build('laptop').Mutation[field](null, { key: 'QRD-1001' }), (error: unknown) => error instanceof GraphQLError);
    }
    assert.deepStrictEqual(duet.calls.filter((call) => call.startsWith('qa')), ['qaControl', 'qaStop:QRD-1001', 'qaPrioritize:QRD-1001']);
    assert.deepStrictEqual(await build('laptop').Query.duetQaControl(), { active: null, queue: [], preflight: null, heals: [], quarantined: [], flakyQuarantine: true });
  });

  await t.test('duetUndoAction and duetRetro run on the workspace only', async () => {
    const duet = fakeDuet();
    const r = build('workspace', duet);
    assert.deepStrictEqual(await r.Mutation.duetUndoAction(null, { id: 'a1' }), { ok: true, reason: 'stopped' });
    assert.deepStrictEqual(await r.Query.duetRetro(null, { weekStart: null }), { weekStart: '2026-12-06' });
    assert.deepStrictEqual(duet.calls.filter((call) => call.startsWith('undo')), ['undoAction:a1']);
    await assert.rejects(() => build('laptop').Mutation.duetUndoAction(null, { id: 'a1' }), (error: unknown) => error instanceof GraphQLError && error.message === DUET_WORKSPACE_ONLY);
    assert.equal(await build('laptop').Query.duetRetro(null, { weekStart: null }), null);
  });

  await t.test('duetOverrideApprovals needs the master PIN, the workspace and an own ticket', async () => {
    const duet = fakeDuet();
    const r = build('workspace', duet);
    const args = { key: 'QRD-1001', prNumber: 7, reason: 'reviewer is away', expectedSha: 'abc1234def', pin: '1234' };
    assert.deepStrictEqual(await r.Mutation.duetOverrideApprovals(null, args, ctx), { ok: true, reason: 'QRD-1001#7:reviewer is away:abc1234def' });
    assert.deepStrictEqual(await r.Query.duetOverridePreview(null, { key: 'QRD-1001', prNumber: 7 }), { headSha: 'abc1234def', title: 'Fix' });
    await assert.rejects(() => r.Query.duetOverridePreview(null, { key: 'QRD-2002', prNumber: 7 }), (error: unknown) => error instanceof GraphQLError);
    const refused = (error: unknown) => error instanceof GraphQLError && error.extensions.code === 'BAD_USER_INPUT';
    await assert.rejects(() => r.Mutation.duetOverrideApprovals(null, { ...args, pin: '' }, ctx), refused);
    await assert.rejects(() => r.Mutation.duetOverrideApprovals(null, { ...args, pin: '0000' }, ctx), refused);
    await assert.rejects(() => build('workspace', duet, fakeConductor(), null).Mutation.duetOverrideApprovals(null, args, ctx), refused);
    await assert.rejects(() => r.Mutation.duetOverrideApprovals(null, { ...args, key: 'QRD-2002' }, ctx), refused);
    await assert.rejects(() => build('laptop', duet).Mutation.duetOverrideApprovals(null, args, ctx), (error: unknown) => error instanceof GraphQLError);
  });

  await t.test('capacity, risk and drafts read the facade; sending a draft needs the PIN and the workspace', async () => {
    const duet = fakeDuet();
    const r = build('workspace', duet);
    assert.strictEqual(((await r.Query.duetCapacity()) as { offAt: string }).offAt, '23:00');
    assert.strictEqual(((await r.Query.duetRisk()) as { total: number }).total, 2);
    assert.strictEqual(((await r.Query.duetDrafts()) as unknown[]).length, 1);
    const refused = (error: unknown) => error instanceof GraphQLError && error.extensions.code === 'BAD_USER_INPUT';
    await assert.rejects(() => r.Mutation.duetSendDraft(null, { id: 'd1', pin: '' }, ctx), refused);
    await assert.rejects(() => r.Mutation.duetSendDraft(null, { id: 'd1', pin: '0000' }, ctx), refused);
    assert.deepStrictEqual(duet.calls.filter((call) => call.startsWith('sendDraft')), []);
    assert.deepStrictEqual(await r.Mutation.duetSendDraft(null, { id: 'd1', pin: '1234' }, ctx), { id: 'd1', state: 'sent' });
    await assert.rejects(() => build('laptop', duet).Mutation.duetSendDraft(null, { id: 'd1', pin: '1234' }, ctx), (error: unknown) => error instanceof GraphQLError);
    assert.strictEqual(await r.Mutation.duetDismissDraft(null, { id: 'd1' }), true);
    assert.deepStrictEqual(duet.calls.filter((call) => call.startsWith('dismissDraft')), ['dismissDraft:d1']);
    await assert.rejects(() => build('laptop', duet).Mutation.duetDismissDraft(null, { id: 'd1' }), (error: unknown) => error instanceof GraphQLError);
    assert.deepStrictEqual(await build('laptop').Query.duetDrafts(), []);
    assert.deepStrictEqual(((await build('laptop').Query.duetCapacity()) as { rows: unknown[] }).rows, []);
  });

  await t.test('policies and the digest read the facade on the workspace and answer empty elsewhere', async () => {
    const r = build('workspace');
    assert.deepStrictEqual(await r.Query.duetPolicies(), []);
    assert.deepStrictEqual(await r.Mutation.duetSetPolicy(null, { id: 'p1', enabled: false }), { id: 'p1', enabled: false });
    assert.deepStrictEqual(await build('laptop').Query.duetPolicies(), []);
    assert.deepStrictEqual(await build('laptop').Query.duetDigest(), []);
  });

  await t.test('PIN checks use the shared limiter: blocked after the failures, reset on success', async () => {
    const limiter = new PinRateLimiter(3, 60_000);
    const context = { pinRateLimiter: limiter, clientKey: 'client-1' };
    const verify = rateLimitedPin(async () => true, async (value) => value === '1234');
    const r = build('workspace', fakeDuet(), fakeConductor(), verify);
    const args = { id: 'd1', pin: '0000' };
    for (let attempt = 0; attempt < 3; attempt += 1) await assert.rejects(() => r.Mutation.duetSendDraft(null, args, context), (error: unknown) => error instanceof GraphQLError && error.extensions.code === 'BAD_USER_INPUT');
    await assert.rejects(() => r.Mutation.duetSendDraft(null, { id: 'd1', pin: '1234' }, context), (error: unknown) => error instanceof GraphQLError && error.extensions.code === 'RATE_LIMITED');
    await assert.rejects(() => r.Mutation.duetOverrideApprovals(null, { key: 'QRD-1001', prNumber: 7, reason: 'away', expectedSha: 'abc1234def', pin: '1234' }, context), (error: unknown) => error instanceof GraphQLError && error.extensions.code === 'RATE_LIMITED');
    const other = { pinRateLimiter: limiter, clientKey: 'client-2' };
    await assert.rejects(() => r.Mutation.duetSendDraft(null, args, other));
    assert.deepStrictEqual(await r.Mutation.duetSendDraft(null, { id: 'd1', pin: '1234' }, other), { id: 'd1', state: 'sent' });
    assert.strictEqual(limiter.retryAfterSeconds('client-2'), 0);
  });

  await t.test('a parallel PIN burst cannot exceed the failure budget', async () => {
    const limiter = new PinRateLimiter(3, 60_000);
    const context = { pinRateLimiter: limiter, clientKey: 'client-burst' };
    let verified = 0;
    const check = rateLimitedPin(async () => true, async () => { verified += 1; await new Promise((resolve) => setTimeout(resolve, 5)); return false; });
    const results = await Promise.allSettled(Array.from({ length: 8 }, () => check('0000', context)));
    assert.strictEqual(verified, 3);
    assert.strictEqual(results.filter((result) => result.status === 'rejected').length, 5);
  });

  await t.test('turning the owner override on needs the master PIN; other saves and turning it off do not', async () => {
    const duet = fakeDuet();
    const r = build('workspace', duet);
    const refused = (error: unknown) => error instanceof GraphQLError && error.extensions.code === 'BAD_USER_INPUT';
    await assert.rejects(() => r.Mutation.setDuetSettings(null, { input: { ownerOverride: true } }, ctx), refused);
    await assert.rejects(() => r.Mutation.setDuetSettings(null, { input: { ownerOverride: true }, pin: '0000' }, ctx), refused);
    assert.deepStrictEqual(duet.calls.filter((call) => call.startsWith('setSettings')), []);
    await r.Mutation.setDuetSettings(null, { input: { ownerOverride: true }, pin: '1234' }, ctx);
    await r.Mutation.setDuetSettings(null, { input: { ownerOverride: false } }, ctx);
    await r.Mutation.setDuetSettings(null, { input: {} }, ctx);
    assert.strictEqual(duet.calls.filter((call) => call.startsWith('setSettings')).length, 3);
    const already = fakeDuet({ ownerOverrideOn: async () => true });
    await build('workspace', already).Mutation.setDuetSettings(null, { input: { ownerOverride: true } }, ctx);
    assert.strictEqual(already.calls.filter((call) => call.startsWith('setSettings')).length, 1);
  });

  await t.test('the library gets exactly one lead entry, on the workspace DOCK only', () => {
    const agents = [{ slug: 'a' }, { slug: 'b' }] as Array<{ slug: string; kind?: string }>;
    const entry = () => ({ slug: 'duet', kind: 'lead' });
    const workspace = withDuetEntry(agents, 'workspace', entry);
    assert.strictEqual(workspace.filter((agent) => agent.kind === 'lead').length, 1);
    assert.strictEqual(workspace[0].slug, 'duet');
    assert.deepStrictEqual(withDuetEntry(agents, 'laptop', entry), agents);
  });
});
