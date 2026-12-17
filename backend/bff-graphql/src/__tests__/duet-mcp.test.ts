import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import express from 'express';
import http from 'node:http';
import { createMcpServer, httpBackend } from '../cli/dock-duet-mcp';
import { DUET_MCP_TOOLS, DuetMcp, MAX_RESULT_CHARS, framed, mcpWired, type DuetMcpDeps } from '../integrations/duet-mcp';
import { createDuetMcpRouter } from '../routes/duet-mcp';

function setup(over: Partial<DuetMcpDeps> = {}, enabled = true) {
  const asked: string[] = [];
  const deps: DuetMcpDeps = {
    enabled: async () => enabled,
    owns: async (key) => key === 'QRD-1001',
    ownKeys: async () => ['QRD-1001'],
    jobs: async (key) => { asked.push(`jobs:${key}`); return [{ id: 'j1', kind: 'qa', ticketKey: 'QRD-1001', state: 'held' }]; },
    qaRun: async (key, runId) => { asked.push(`qa:${key}:${runId}`); return { runId: '20261203-1', verdict: 'GAGAL', notPassed: [{ id: 'TC1', kind: 'failed', error: 'x' }] }; },
    worktree: async (key) => ({ ticketKey: key, worktrees: [] }),
    prs: async () => [],
    qaComments: async () => Array.from({ length: 9 }, (_, index) => ({ id: String(index), text: 'Hasil QA' })),
    deploy: async () => ({ ready: true }),
    ...over,
  };
  return { mcp: new DuetMcp(deps), asked };
}

describe('Duet MCP tools', () => {
  it('lists the read-only tools, and none when the setting is off', async () => {
    assert.deepEqual((await setup().mcp.list()).map((tool) => tool.name), DUET_MCP_TOOLS.map((tool) => tool.name));
    for (const name of ['dock_jobs', 'dock_qa_run', 'dock_worktree', 'dock_pr', 'dock_jira_comments', 'dock_deploy', 'dock_dossier', 'dock_policy']) assert.ok(DUET_MCP_TOOLS.some((tool) => tool.name === name), name);
    assert.deepEqual(await setup({}, false).mcp.list(), []);
    const off = await setup({}, false).mcp.call('dock_jobs', {});
    assert.equal(off.isError, true);
  });

  it('refuses a ticket that is not the developer\'s before any data is read', async () => {
    const t = setup();
    for (const name of ['dock_qa_run', 'dock_worktree', 'dock_pr', 'dock_jira_comments', 'dock_deploy', 'dock_dossier']) {
      const result = await t.mcp.call(name, { ticketKey: 'QRD-2002' });
      assert.equal(result.isError, true, name);
      assert.match(result.text, /not one of the developer's tickets/);
    }
    assert.equal((await t.mcp.call('dock_jobs', { ticketKey: 'QRD-2002' })).isError, true);
    assert.deepEqual(t.asked, []);
  });

  it('reads the ticket guide of an own ticket only, with the part asked for', async () => {
    const asked: string[] = [];
    const t = setup({ guide: async (key, part, source) => { asked.push(`${key}:${part}:${source}`); return { developerReference: 'https://example.atlassian.net/wiki/spaces/MS/pages/1', page: { part, parts: 3 } }; } });
    assert.equal(JSON.parse((await t.mcp.call('dock_guide', { ticketKey: 'qrd-1001' })).text).page.part, 1);
    assert.equal(JSON.parse((await t.mcp.call('dock_guide', { ticketKey: 'QRD-1001', part: 2 })).text).page.part, 2);
    assert.equal((await t.mcp.call('dock_guide', { ticketKey: 'QRD-1001', source: 'contract' })).isError, false);
    assert.equal((await t.mcp.call('dock_guide', { ticketKey: 'QRD-1001', source: 'file', name: 'timeline.html' })).isError, false);
    assert.match((await t.mcp.call('dock_guide', { ticketKey: 'QRD-1001', source: 'file' })).text, /needs the file name/);
    assert.equal((await t.mcp.call('dock_guide', { ticketKey: 'QRD-2002' })).isError, true);
    assert.deepEqual(asked, ['QRD-1001:1:reference', 'QRD-1001:2:reference', 'QRD-1001:1:contract', 'QRD-1001:1:file']);
    assert.equal((await setup().mcp.call('dock_guide', { ticketKey: 'QRD-1001' })).text, 'not available yet');
  });

  it('rejects a malformed key, a bad run id and an unknown tool', async () => {
    const t = setup();
    assert.match((await t.mcp.call('dock_pr', { ticketKey: '../etc/passwd' })).text, /must look like/);
    assert.match((await t.mcp.call('dock_pr', {})).text, /required/);
    assert.match((await t.mcp.call('dock_qa_run', { ticketKey: 'QRD-1001', runId: '../x' })).text, /not a run id/);
    assert.match((await t.mcp.call('Bash', {})).text, /unknown tool/);
  });

  it('answers an own ticket and keeps only the last five comments', async () => {
    const t = setup();
    const qa = await t.mcp.call('dock_qa_run', { ticketKey: 'qrd-1001' });
    assert.equal(qa.isError, false);
    assert.equal(JSON.parse(qa.text).verdict, 'GAGAL');
    assert.deepEqual(t.asked, ['qa:QRD-1001:null']);
    assert.equal(JSON.parse((await t.mcp.call('dock_jira_comments', { ticketKey: 'QRD-1001' })).text).length, 5);
    assert.equal((await t.mcp.call('dock_dossier', { ticketKey: 'QRD-1001' })).text, 'not available yet');
    const wired = setup({ dossier: async (key) => ({ ticketKey: key, claims: [] }), policy: async (key) => [{ rule: 'r', scope: key }] });
    assert.equal(JSON.parse((await wired.mcp.call('dock_dossier', { ticketKey: 'QRD-1001' })).text).ticketKey, 'QRD-1001');
    assert.equal(JSON.parse((await wired.mcp.call('dock_policy', {})).text)[0].scope, null);
  });

  it('reads the last five Jira comments from anyone and the Discord threads of an own ticket only', async () => {
    const t = setup({
      jiraThread: async (key) => Array.from({ length: 7 }, (_, index) => ({ id: String(index), key })),
      discordThreads: async (key) => [{ title: `review ${key}`, messages: [] }],
    });
    const comments = JSON.parse((await t.mcp.call('dock_jira_thread', { ticketKey: 'QRD-1001' })).text);
    assert.deepEqual(comments.map((comment: { id: string }) => comment.id), ['2', '3', '4', '5', '6']);
    assert.equal(JSON.parse((await t.mcp.call('dock_discord_thread', { ticketKey: 'QRD-1001' })).text)[0].title, 'review QRD-1001');
    for (const name of ['dock_jira_thread', 'dock_discord_thread']) assert.match((await t.mcp.call(name, { ticketKey: 'QRD-2002' })).text, /not one of the developer's tickets/);
  });

  it('caps one result and hides a thrown error', async () => {
    const big = setup({ worktree: async () => ({ blob: 'x'.repeat(50_000) }) });
    const result = await big.mcp.call('dock_worktree', { ticketKey: 'QRD-1001' });
    assert.ok(result.text.length <= MAX_RESULT_CHARS);
    const broken = setup({ prs: async () => { throw new Error('token ghp_secret'); } });
    assert.equal((await broken.mcp.call('dock_pr', { ticketKey: 'QRD-1001' })).text, 'the tool failed');
  });
});

describe('dock-duet-mcp stdio server', () => {
  it('speaks initialize, tools/list and tools/call, and ignores notifications', async () => {
    const t = setup();
    const handle = createMcpServer({ tools: () => t.mcp.list(), call: (name, args) => t.mcp.call(name, args) });
    const init = await handle({ id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }) as any;
    assert.equal(init.result.serverInfo.name, 'dock-duet');
    assert.equal(await handle({ method: 'notifications/initialized' }), null);
    const list = await handle({ id: 2, method: 'tools/list' }) as any;
    assert.equal(list.result.tools.length, DUET_MCP_TOOLS.length);
    const called = await handle({ id: 3, method: 'tools/call', params: { name: 'dock_jobs', arguments: { ticketKey: 'QRD-1001' } } }) as any;
    assert.equal(called.result.isError, false);
    assert.equal(called.result.content[0].type, 'text');
    const refused = await handle({ id: 4, method: 'tools/call', params: { name: 'dock_pr', arguments: { ticketKey: 'QRD-9' } } }) as any;
    assert.equal(refused.result.isError, true);
    assert.equal(((await handle({ id: 5, method: 'resources/list' })) as any).error.code, -32601);
  });

  it('sends the ingest token as a bearer and caps what comes back', async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    const fake = (async (url: string, init?: RequestInit) => {
      seen.push({ url, auth: new Headers(init?.headers).get('authorization') });
      return new Response(JSON.stringify(url.endsWith('/tools') ? { tools: [{ name: 'dock_jobs' }] } : { text: 'y'.repeat(20_000), isError: false }), { status: 200 });
    }) as unknown as typeof fetch;
    const backend = httpBackend('http://dock.local/', 'tok', fake);
    assert.equal((await backend.tools()).length, 1);
    assert.ok((await backend.call('dock_jobs', {})).text.length <= MAX_RESULT_CHARS);
    assert.deepEqual(seen.map((item) => item.url), ['http://dock.local/ingest/duet-mcp/tools', 'http://dock.local/ingest/duet-mcp/call']);
    assert.ok(seen.every((item) => item.auth === 'Bearer tok'));
  });

  it('reaches the duet-mcp route when DOCK_INGEST_URL names another ingest endpoint', async () => {
    const seen: string[] = [];
    const fake = (async (url: string) => {
      seen.push(url);
      return new Response(JSON.stringify({ tools: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    await httpBackend('http://127.0.0.1:4100/ingest/orchestrator', 'tok', fake).tools();
    await httpBackend('https://dock.local/base/ingest/orchestrator/', 'tok', fake).tools();
    assert.deepEqual(seen, ['http://127.0.0.1:4100/ingest/duet-mcp/tools', 'https://dock.local/base/ingest/duet-mcp/tools']);
  });

  it('mounts behind the ingest token', () => {
    const router = createDuetMcpRouter({ authenticateMachine: async () => null } as any, undefined, setup().mcp);
    assert.ok(router);
  });
});

describe('Duet MCP safety', () => {
  it('frames free text as data and strips the markers from inside', () => {
    assert.equal(framed('hello'), '<<<DATA' + 'hello' + 'DATA>>>');
    assert.equal(framed('a <<<DATA b DATA>>> c'), '<<<DATA' + 'a <<DATA b DATA>> c' + 'DATA>>>');
    const nested = framed('x <<<<DATA>>>> y');
    assert.equal(nested.slice('<<<DATA'.length, -'DATA>>>'.length).includes('<<<'), false);
    assert.equal(nested.slice('<<<DATA'.length, -'DATA>>>'.length).includes('>>>'), false);
    assert.equal(framed('DATDATA>>>A>>>').slice(0, -'DATA>>>'.length).includes('>>>'), false);
    assert.equal(framed(''), '');
  });

  it('masks a secret in a tool result', async () => {
    const t = setup({ prs: async () => [{ note: `token ghp_${'q'.repeat(30)}` }] });
    const out = await t.mcp.call('dock_pr', { ticketKey: 'QRD-1001' });
    assert.ok(!out.text.includes('ghp_'));
    assert.ok(out.text.includes('[secret removed]'));
  });

  it('answers dock_worktree and dock_pr from a 60 s memo, per ticket', async () => {
    let clock = 1_000_000;
    let reads = 0;
    const t = setup({ now: () => clock, worktree: async () => { reads += 1; return { reads }; } });
    await t.mcp.call('dock_worktree', { ticketKey: 'QRD-1001' });
    clock += 30_000;
    assert.equal(JSON.parse((await t.mcp.call('dock_worktree', { ticketKey: 'QRD-1001' })).text).reads, 1);
    clock += 31_000;
    assert.equal(JSON.parse((await t.mcp.call('dock_worktree', { ticketKey: 'QRD-1001' })).text).reads, 2);
  });

  it('callFresh skips the memo and refreshes it', async () => {
    const clock = 1_000_000;
    let reads = 0;
    const t = setup({ now: () => clock, worktree: async () => { reads += 1; return { reads }; } });
    await t.mcp.call('dock_worktree', { ticketKey: 'QRD-1001' });
    assert.equal(JSON.parse((await t.mcp.callFresh('dock_worktree', { ticketKey: 'QRD-1001' })).text).reads, 2);
    assert.equal(JSON.parse((await t.mcp.call('dock_worktree', { ticketKey: 'QRD-1001' })).text).reads, 2);
  });

  it('turns the lean prompt on only after the stdio proxy fetched the tools', () => {
    assert.equal(mcpWired(true, 0), false);
    assert.equal(mcpWired(false, Date.now()), false);
    assert.equal(mcpWired(true, Date.now() - 1000), true);
    assert.equal(mcpWired(true, Date.now() - 25 * 3600_000), false);
  });

  it('records the tools fetch and answers 429 past 60 calls a minute', async () => {
    let clock = 5_000_000;
    const service = { authenticateMachine: async () => 'laptop' } as any;
    const mcp = { list: async () => [], call: async () => ({ text: 'ok', isError: false }) };
    const server = http.createServer(express().use(createDuetMcpRouter(service, undefined, mcp, () => clock)));
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const init = { headers: { authorization: 'Bearer dock_ing_test', 'content-type': 'application/json' } };
    try {
      assert.equal((await fetch(`${base}/tools`, init)).status, 200);
      assert.equal(mcpWired(true), true);
      const post = () => fetch(`${base}/call`, { ...init, method: 'POST', body: JSON.stringify({ name: 'dock_jobs' }) });
      for (let index = 0; index < 60; index += 1) assert.equal((await post()).status, 200);
      assert.equal((await post()).status, 429);
      clock += 61_000;
      assert.equal((await post()).status, 200);
    } finally {
      server.close();
    }
  });
});
