import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { forbiddenTool, guardDuetChat, type DuetGuardChat } from '../integrations/duet-guard';
import { DUET_PROTOCOL } from '../integrations/duet-prompt';

function setup() {
  const calls: string[] = [];
  const chat: DuetGuardChat = {
    activity: async () => { calls.push('activity'); return { accepted: 1 }; },
    delta: async () => { calls.push('delta'); return { id: 'x' }; },
    ask: async () => { calls.push('ask'); return { id: 1 }; },
    stopTurn: async (id) => { calls.push(`stop:${id}`); return null; },
  };
  guardDuetChat(chat, {
    title: async (id) => (id === 'duet' ? 'Duet-Danu-20261203' : id === 'task' ? 'Task-QRD-1' : null),
    refused: async (id, what, stopped) => { calls.push(`refused:${id}:${what}:${stopped}`); },
    refuseAsk: () => new Error('Duet sessions are read-only'),
  });
  return { chat, calls };
}

describe('Duet read-only guard', () => {
  it('lets Read, Grep and Glob through and flags every other tool, agent or skill', () => {
    assert.equal(forbiddenTool({ events: [{ kind: 'tool', name: 'Read' }, { kind: 'tool', name: 'Grep' }, { kind: 'note', name: 'x' }] }), null);
    for (const name of ['Bash', 'Write', 'Edit', 'NotebookEdit', 'WebFetch', 'WebSearch', 'mcp__atlassian__editJiraIssue']) {
      assert.equal(forbiddenTool({ events: [{ kind: 'tool', name }] }), name);
    }
    assert.equal(forbiddenTool({ events: [{ kind: 'agent', name: 'Task' }] }), 'Task');
    assert.equal(forbiddenTool({ items: [{ role: 'tool', text: 'Bash · rm -rf /' }] }), 'Bash');
    assert.equal(forbiddenTool({ items: [{ role: 'tool', text: 'Glob · **/*.ts' }, { role: 'assistant', text: 'Bash is fine' }] }), null);
  });

  it('lets only the dock-duet MCP tools through, never another MCP', () => {
    assert.equal(forbiddenTool({ events: [{ kind: 'tool', name: 'mcp__dock-duet__dock_pr' }, { kind: 'tool', name: 'mcp__dock-duet__dock_qa_run' }] }), null);
    assert.equal(forbiddenTool({ items: [{ role: 'tool', text: 'mcp__dock-duet__dock_jobs · {}' }] }), null);
    for (const name of ['mcp__atlassian__editJiraIssue', 'mcp__dock-duet2__dock_pr', 'mcp__dock-duet__', 'mcp__dock-duet__x/../y', 'xmcp__dock-duet__dock_pr', 'mcp__dock-duet', 'mcp__dock-duet__dock_unknown']) {
      assert.equal(forbiddenTool({ events: [{ kind: 'tool', name }] }), name);
    }
  });

  it('stops a Duet turn that uses a forbidden tool, after recording it', async () => {
    const t = setup();
    await t.chat.activity({ sessionId: 'duet', replyTo: 1, events: [{ kind: 'tool', name: 'Bash' }] }, 'dock');
    assert.deepEqual(t.calls, ['refused:duet:Bash:true', 'activity', 'stop:duet']);
    t.calls.length = 0;
    await t.chat.delta({ sessionId: 'duet', replyTo: 1, items: [{ role: 'tool', text: 'WebFetch · https://x' }] }, 'dock');
    assert.deepEqual(t.calls, ['refused:duet:WebFetch:true', 'delta', 'stop:duet']);
  });

  it('leaves other sessions and read-only Duet turns alone', async () => {
    const t = setup();
    await t.chat.activity({ sessionId: 'task', replyTo: 1, events: [{ kind: 'tool', name: 'Bash' }] }, 'dock');
    await t.chat.activity({ sessionId: 'duet', replyTo: 1, events: [{ kind: 'tool', name: 'Read' }] }, 'dock');
    await t.chat.ask({ sessionId: 'task', kind: 'permission' }, 'dock');
    assert.deepEqual(t.calls, ['activity', 'activity', 'ask']);
  });

  it('ExitPlanMode and TodoWrite neither stop nor discard a Duet turn', async () => {
    const t = setup();
    assert.equal(forbiddenTool({ events: [{ kind: 'tool', name: 'ExitPlanMode' }, { kind: 'tool', name: 'TodoWrite' }] }), null);
    assert.equal(forbiddenTool({ items: [{ role: 'tool', text: 'TodoWrite · plan' }] }), null);
    await t.chat.activity({ sessionId: 'duet', replyTo: 1, events: [{ kind: 'tool', name: 'ExitPlanMode' }] }, 'dock');
    await t.chat.delta({ sessionId: 'duet', replyTo: 1, items: [{ role: 'tool', text: 'TodoWrite · plan' }] }, 'dock');
    assert.deepEqual(t.calls, ['activity', 'delta']);
    assert.match(DUET_PROTOCOL, /Never call ExitPlanMode or TodoWrite; just answer with the duet block./);
    await assert.rejects(() => t.chat.ask({ sessionId: 'duet', kind: 'plan' }, 'dock'), /read-only/);
  });

  it('answers a Duet permission request for its own MCP tool and refuses every other one', async () => {
    const calls: string[] = [];
    const chat: DuetGuardChat = {
      activity: async () => null,
      delta: async () => null,
      ask: async () => { calls.push('ask'); return { id: 7, closed: false }; },
      stopTurn: async () => null,
    };
    guardDuetChat(chat, {
      title: async () => 'Duet-Danu-20261213',
      refused: async (_id, what) => { calls.push(`refused:${what}`); },
      refuseAsk: () => new Error('Duet sessions are read-only'),
      allowAsk: async (id, ask) => { calls.push(`allow:${id}:${ask}`); },
    });
    assert.deepEqual(await chat.ask({ sessionId: 'duet', kind: 'permission', body: { tool: 'mcp__dock-duet__dock_qa_run' } }, 'dock'), { id: 7, closed: false });
    await chat.ask({ sessionId: 'duet', kind: 'permission', body: JSON.stringify({ tool: 'mcp__dock-duet__dock_pr' }) }, 'dock');
    assert.deepEqual(calls, ['ask', 'allow:duet:7', 'ask', 'allow:duet:7']);
    calls.length = 0;
    for (const tool of ['Bash', 'mcp__atlassian__editJiraIssue', 'mcp__dock-duet__dock_unknown', 'mcp__dock-duet2__dock_pr']) {
      await assert.rejects(() => chat.ask({ sessionId: 'duet', kind: 'permission', body: { tool } }, 'dock'), /read-only/);
    }
    await assert.rejects(() => chat.ask({ sessionId: 'duet', kind: 'plan', body: { tool: 'mcp__dock-duet__dock_pr' } }, 'dock'), /read-only/);
    assert.equal(calls.filter((call) => call.startsWith('allow') || call === 'ask').length, 0);
  });

  it('refuses every permission or plan request of a Duet session', async () => {
    const t = setup();
    await assert.rejects(() => t.chat.ask({ sessionId: 'duet', kind: 'permission' }, 'dock'), /read-only/);
    await assert.rejects(() => t.chat.ask({ sessionId: 'duet', kind: 'plan' }, 'dock'), /read-only/);
    assert.deepEqual(t.calls, ['refused:duet:a permission request:false', 'refused:duet:a plan request:false']);
  });
});
