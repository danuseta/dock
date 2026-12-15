import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DuetBus, youMessageId, type StoredEvent } from '../integrations/duet-bus';
import { parseDuetReply } from '../integrations/duet-protocol';
import { wakePrompt } from '../integrations/duet-prompt';
import type { DuetMessageRow } from '../integrations/duet-store';
import { createDuetResolvers, type DuetFacade } from '../resolvers/duet';

const block = (data: unknown) => `Done.\n\`\`\`duet\n${JSON.stringify(data)}\n\`\`\``;

function memoryBus() {
  const rows: StoredEvent[] = [];
  let ids = 0;
  const now = new Date('2026-12-03T02:00:00Z');
  const bus = new DuetBus({
    store: {
      createEvent: async (row) => {
        const stored = { ...row, id: `e${++ids}`, receivedAt: new Date(now.getTime() + ids * 1000), readAt: null, turnMessageId: null };
        rows.push(stored);
        return stored;
      },
      unread: async () => rows.filter((row) => !row.readAt),
      markRead: async () => undefined,
      hasEvent: async () => false,
    },
    developer: () => 'Danu',
    myKeys: async () => new Set(['QRD-1']),
    myDiscordIds: async () => [],
    now: () => now,
  });
  return { bus, rows };
}

const row = (over: Partial<DuetMessageRow>): DuetMessageRow => ({ id: 'm1', developer: 'Danu', role: 'duet', level: 'info', text: 'x', actions: null, resolved: null, at: new Date('2026-12-03T07:05:00Z'), ...over });

describe('Duet replies', () => {
  it('the reply block keeps a say replyTo and drops an empty one', () => {
    const parsed = parseDuetReply(block({ say: [{ text: 'a', replyTo: ' m7 ' }, { text: 'b', replyTo: '' }, { text: 'c', replyTo: 42 }] }));
    assert.ok(parsed.ok);
    if (parsed.ok) assert.deepEqual(parsed.reply.say.map((item) => item.replyTo), ['m7', undefined, undefined]);
  });

  it('every owner message keeps its own wake line with its id; other events still coalesce', async () => {
    const { bus, rows } = memoryBus();
    await bus.emit({ source: 'You', kind: 'you.message', summary: 'Developer: first', dedupKey: 'message:m1' });
    await bus.emit({ source: 'You', kind: 'you.message', summary: 'Developer: second', dedupKey: 'message:m2' });
    await bus.emit({ source: 'GitHub', kind: 'github.ci', ticketKey: 'QRD-1', summary: 'CI green', dedupKey: 'c1' });
    await bus.emit({ source: 'GitHub', kind: 'github.ci', ticketKey: 'QRD-1', summary: 'CI green', dedupKey: 'c2' });
    assert.deepEqual(bus.coalesce(rows), ['[You] [id m1] Developer: first', '[You] [id m2] Developer: second', '[GitHub] CI green (x2)']);
    assert.deepEqual(rows.map(youMessageId), ['m1', 'm2', null, null]);
  });

  it('a wake with a developer message asks for replyTo; a wake without one does not', () => {
    const lines = ['[You] [id m1] Developer: first'];
    for (const mcp of [false, true]) {
      assert.match(wakePrompt({ lines, facts: { plan: [], mcp }, conductor: null }), /One say item per developer message, with "replyTo": the \[id \.\.\.\] of the message it answers; event reports have no replyTo/);
      assert.doesNotMatch(wakePrompt({ lines: ['[QA] QA LOLOS'], facts: { plan: [], mcp }, conductor: null }), /One say item per developer message/);
    }
  });

  it('the feed resolves a quote from the loaded page, loads only the missing ones, and keeps null for a gone target', async () => {
    const { withQuotes } = await import('../integrations/duet-live');
    const asked = row({ id: 'u1', role: 'user', text: 'kenapa belum di-merge?', at: new Date('2026-12-03T07:05:00Z') });
    const answer = row({ id: 'd1', text: 'Ditahan gate', replyToId: 'u1' });
    const older = row({ id: 'd2', text: 'Laporan lama', replyToId: 'u0' });
    const gone = row({ id: 'd3', text: 'Yang dikutip sudah hilang', replyToId: 'u-missing' });
    const report = row({ id: 'd4', text: 'QA selesai' });
    const loads: string[][] = [];
    const views = await withQuotes([asked, answer, older, gone, report], null, async (ids) => {
      loads.push(ids);
      return [row({ id: 'u0', role: 'user', text: 'pesan lama '.repeat(60), at: new Date('2026-12-02T03:00:00Z') })];
    });
    assert.deepEqual(loads, [['u0', 'u-missing']]);
    assert.deepEqual(views[1].replyTo, { id: 'u1', role: 'user', text: 'kenapa belum di-merge?', at: '2026-12-03T07:05:00.000Z' });
    assert.equal(views[2].replyTo?.id, 'u0');
    assert.equal(views[2].replyTo?.text.length, 300);
    assert.equal(views[3].replyTo, null);
    assert.equal(views[4].replyTo, null);
    assert.equal(views[0].replyTo, null);
    assert.deepEqual(await withQuotes([report], null, async () => { throw new Error('not called'); }).then((list) => list[0].replyTo), null);
  });

  it('sendDuetMessage passes the reply target to the facade', async () => {
    const calls: Array<[string, string | null | undefined]> = [];
    const duet = { send: async (text: string, replyToId?: string | null) => { calls.push([text, replyToId]); return { text }; } } as unknown as DuetFacade;
    const r = createDuetResolvers({ duet: () => duet, conductor: () => { throw new Error('unused'); }, mode: () => 'workspace' });
    await r.Mutation.sendDuetMessage(null, { text: 'escalated kenapa?', replyToId: 'd1' });
    await r.Mutation.sendDuetMessage(null, { text: 'plain' });
    assert.deepEqual(calls, [['escalated kenapa?', 'd1'], ['plain', null]]);
  });
});
