import test from 'node:test';
import assert from 'node:assert';
import { GraphQLError } from 'graphql';
import { createDuetResolvers, DUET_WORKSPACE_ONLY, withDuetEntry, type ConductorFacade, type DuetFacade } from '../resolvers/duet';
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
    ownsTicket: async (key) => key === 'QRD-1001',
    dossier: async (key) => ({ ticketKey: key, triage: null, decisions: [], attempts: [], qaRunId: null, qaVerdict: null, testedHeadBe: null, testedHeadFe: null }),
    claims: async () => [],
    feed: async () => [],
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
    setSettings: async () => ({}),
    send: async (text) => ({ text }),
    answer: async () => ({}),
    markSeen: async () => true,
    daily: async () => ({}),
    setDaily: async () => ({}),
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

function build(mode: string, duet = fakeDuet(), conductor = fakeConductor()) {
  return createDuetResolvers({ duet: () => duet, conductor: () => conductor, mode: () => mode, now: () => new Date('2026-12-03T20:00:00.000Z') });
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

  await t.test('the library gets exactly one lead entry, on the workspace DOCK only', () => {
    const agents = [{ slug: 'a' }, { slug: 'b' }] as Array<{ slug: string; kind?: string }>;
    const entry = () => ({ slug: 'duet', kind: 'lead' });
    const workspace = withDuetEntry(agents, 'workspace', entry);
    assert.strictEqual(workspace.filter((agent) => agent.kind === 'lead').length, 1);
    assert.strictEqual(workspace[0].slug, 'duet');
    assert.deepStrictEqual(withDuetEntry(agents, 'laptop', entry), agents);
  });
});
