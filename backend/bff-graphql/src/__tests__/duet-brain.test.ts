import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DuetBrain, brainConfigured, brainEnv, type BrainEnv, type DuetBrainDeps } from '../integrations/duet-brain';
import { DUET_BRAIN_TOOL, DUET_MCP_TOOLS, DuetMcp, type DuetMcpDeps } from '../integrations/duet-mcp';
import { forbiddenTool } from '../integrations/duet-guard';

const REMOTE: BrainEnv = { BRAIN_MODE: 'remote' };

function brain(over: Partial<DuetBrainDeps> = {}, env: BrainEnv = REMOTE) {
  const calls: Array<{ file: string; args: string[]; timeout: number }> = [];
  let clock = 1_000_000;
  const deps: DuetBrainDeps = {
    script: () => '/home/coder/.claude/kit/brain.py',
    exists: () => true,
    env: () => env,
    run: async (file, args, options) => {
      calls.push({ file, args, timeout: options.timeout });
      if (args[1] === 'retrieve') return 'Projects/qonflo/duet.md\n  - keep the export CSV\n';
      if (args[1] === 'read') return '# Duet\nbody';
      if (args[1] === 'save') return 'Saved raw note: raw/ws/20261217-duet.md\nSynced to remote';
      return 'spool: 0';
    },
    python: 'python3',
    now: () => clock,
    ...over,
  };
  return { brain: new DuetBrain(deps), calls, tick: (ms: number) => { clock += ms; } };
}

function mcp(brainDeps: DuetMcpDeps['brain']) {
  const deps: DuetMcpDeps = {
    enabled: async () => true,
    owns: async () => true,
    ownKeys: async () => ['QRD-1001'],
    jobs: async () => [],
    qaRun: async () => null,
    worktree: async () => null,
    prs: async () => [],
    qaComments: async () => [],
    deploy: async () => null,
    brain: brainDeps,
  };
  return new DuetMcp(deps);
}

describe('Duet brain availability', () => {
  it('needs the hooks on and a vault or a Brain server', () => {
    assert.equal(brainConfigured({ BRAIN_MODE: 'remote' }), true);
    assert.equal(brainConfigured({ BRAIN_MODE: 'hybrid' }), true);
    assert.equal(brainConfigured({ BRAIN_MODE: 'local', BRAIN_ROOT: 'E:/obsidian/Brain' }), true);
    assert.equal(brainConfigured({ BRAIN_MODE: 'remote', BRAIN_HOOKS: 'off' }), false);
    assert.equal(brainConfigured({}), false);
    assert.equal(brainConfigured({ BRAIN_MODE: 'workspace' }), false);
  });

  it('takes BRAIN_* from the Claude settings env without overriding this process', () => {
    const env = brainEnv({ PATH: '/bin', BRAIN_MODE: 'hybrid' }, { env: { BRAIN_MODE: 'remote', BRAIN_HOOKS: 'off', OTHER: 'x' } });
    assert.equal(env.BRAIN_MODE, 'hybrid');
    assert.equal(env.BRAIN_HOOKS, 'off');
    assert.equal(env.OTHER, undefined);
    assert.equal(env.PATH, '/bin');
    assert.deepEqual(brainEnv({ PATH: '/bin' }, null), { PATH: '/bin' });
  });

  it('is unavailable without the script, without setup, with the hooks off or when status fails, and never throws', async () => {
    assert.equal(await brain({ exists: () => false }).brain.available(), false);
    assert.equal(await brain({}, {}).brain.available(), false);
    assert.equal(await brain({}, { BRAIN_MODE: 'remote', BRAIN_HOOKS: 'off' }).brain.available(), false);
    const failing = brain({ run: async () => { throw Object.assign(new Error('exit 1'), { stderr: 'Brain server belum dikonfigurasi' }); } });
    assert.equal(await failing.brain.available(), false);
  });

  it('runs status once, without a shell, and keeps the answer for a few minutes', async () => {
    const t = brain();
    assert.equal(await t.brain.available(), true);
    assert.equal(await t.brain.available(), true);
    assert.deepEqual(t.calls.map((call) => [call.file, ...call.args]), [['python3', '/home/coder/.claude/kit/brain.py', 'status']]);
    t.tick(6 * 60_000);
    await t.brain.available();
    assert.equal(t.calls.length, 2);
  });

  it('passes queries and paths after -- and note fields as --name=value', async () => {
    const t = brain();
    await t.brain.retrieve('-QRD-1001 export');
    await t.brain.read('Projects/qonflo/duet.md');
    await t.brain.save({ title: '-Owner decision', points: ['-keep CSV', 'b'], decision: 'keep' });
    assert.deepEqual(t.calls[0].args.slice(1), ['retrieve', '--max-files', '6', '--', '-QRD-1001 export']);
    assert.deepEqual(t.calls[1].args.slice(1), ['read', '--limit', '200', '--', 'Projects/qonflo/duet.md']);
    assert.deepEqual(t.calls[2].args.slice(1), ['save', '--project=qonflo', '--topic=duet', '--title=-Owner decision', '--context=Saved by Duet, the DOCK lead agent.', '--point=-keep CSV', '--point=b', '--decision=keep']);
    assert.ok(t.calls.every((call) => call.timeout > 0 && call.timeout < 20_000));
  });
});

describe('dock_brain MCP tool', () => {
  it('is absent and refused when brain is not set up, or when no brain is wired', async () => {
    const off = mcp(brain({ exists: () => false }).brain);
    assert.deepEqual((await off.list()).map((tool) => tool.name), DUET_MCP_TOOLS.map((tool) => tool.name));
    assert.match((await off.call('dock_brain', { action: 'retrieve', query: 'QRD-1001' })).text, /unknown tool/);
    const none = mcp(undefined);
    assert.equal((await none.list()).some((tool) => tool.name === 'dock_brain'), false);
    assert.equal((await none.call('dock_brain', { action: 'retrieve', query: 'x' })).isError, true);
  });

  it('is listed and answers retrieve, read, search and save when brain is available', async () => {
    const t = brain();
    const server = mcp(t.brain);
    assert.deepEqual((await server.list()).map((tool) => tool.name), [...DUET_MCP_TOOLS.map((tool) => tool.name), 'dock_brain']);
    const found = await server.call('dock_brain', { action: 'retrieve', query: 'QRD-1001 export' });
    assert.equal(found.isError, false);
    assert.match(found.text, /^<<<DATA[\s\S]*keep the export CSV[\s\S]*DATA>>>$/);
    assert.match((await server.call('dock_brain', { action: 'read', path: 'Projects/qonflo/duet.md' })).text, /body/);
    assert.equal((await server.call('dock_brain', { action: 'search', query: 'export' })).isError, false);
    const saved = await server.call('dock_brain', { action: 'save', title: 'Owner decision\nQRD-1001', points: ['keep the CSV'], decision: 'keep' });
    assert.equal(saved.text, 'Saved raw note: raw/ws/20261217-duet.md');
    const save = t.calls.find((call) => call.args[1] === 'save')!;
    assert.ok(save.args.includes('--title=Owner decision QRD-1001'));
  });

  it('refuses bad input before brain.py runs and reports a failed call', async () => {
    const t = brain();
    const server = mcp(t.brain);
    await server.list();
    const before = t.calls.length;
    for (const args of [{ action: 'delete' }, { action: 'retrieve' }, { action: 'read', path: '../secrets.env' }, { action: 'read', path: 'a/../../b' }, { action: 'read', path: '-x' }, { action: 'save', title: 't', points: [], decision: 'd' }, { action: 'save', points: ['p'], decision: 'd' }]) {
      assert.equal((await server.call('dock_brain', args)).isError, true, JSON.stringify(args));
    }
    assert.equal(t.calls.length, before);
    const broken = mcp(brain({ run: async (_file, args) => { if (args[1] === 'status') return 'ok'; throw Object.assign(new Error('exit 1'), { stderr: 'Note not found\n' }); } }).brain);
    const missing = await broken.call('dock_brain', { action: 'read', path: 'nope.md' });
    assert.deepEqual(missing, { text: 'the brain call failed: Note not found', isError: true });
  });

  it('is a dock-duet tool the Duet guard lets through', () => {
    assert.equal(DUET_BRAIN_TOOL.name, 'dock_brain');
    assert.equal(forbiddenTool({ events: [{ kind: 'tool', name: 'mcp__dock-duet__dock_brain' }] }), null);
    assert.equal(forbiddenTool({ events: [{ kind: 'tool', name: 'mcp__brain__retrieve' }] }), 'mcp__brain__retrieve');
  });
});
