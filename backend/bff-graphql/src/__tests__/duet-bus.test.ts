import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DuetBus, type DuetBusStore, type StoredEvent } from '../integrations/duet-bus';

function memoryStore(): DuetBusStore & { rows: StoredEvent[] } {
  const rows: StoredEvent[] = [];
  let id = 0;
  return {
    rows,
    createEvent: async (row) => {
      if (rows.some((item) => item.dedupKey === row.dedupKey)) return null;
      const stored = { ...row, id: `e${++id}`, receivedAt: new Date(Date.UTC(2026, 11, 3, 2, 0, id)), readAt: null, turnMessageId: null };
      rows.push(stored);
      return stored;
    },
    unread: async (developer, max, now) => rows.filter((row) => row.developer === developer && !row.readAt && (!row.dueAt || row.dueAt <= now)).slice(0, max),
    markRead: async (ids, turnMessageId, now) => { for (const row of rows) if (ids.includes(row.id)) Object.assign(row, { readAt: now, turnMessageId }); },
    hasEvent: async (dedupKey) => rows.some((row) => row.dedupKey === dedupKey),
  };
}

function setup() {
  const store = memoryStore();
  const woken: string[] = [];
  const bus = new DuetBus({ store, developer: () => 'Danu', myKeys: async () => new Set(['QRD-1348', 'QRD-1641']), myDiscordIds: async () => ['111111'], now: () => new Date(Date.UTC(2026, 11, 3, 3)) });
  bus.onEvent = (event) => woken.push(event.kind);
  return { store, bus, woken };
}

describe('DuetBus', () => {
  it('drops a repeated dedupKey', async () => {
    const { bus, store, woken } = setup();
    assert.ok(await bus.emit({ source: 'GitHub', kind: 'github.ci', ticketKey: 'QRD-1348', summary: 'CI green on FE #1348', dedupKey: 'ci:1' }));
    assert.equal(await bus.emit({ source: 'GitHub', kind: 'github.ci', ticketKey: 'QRD-1348', summary: 'CI green on FE #1348', dedupKey: 'ci:1' }), null);
    assert.equal(store.rows.length, 1);
    assert.deepEqual(woken, ['github.ci']);
  });

  it('keeps only events that are mine', async () => {
    const { bus, store } = setup();
    assert.equal(await bus.emit({ source: 'Jira', kind: 'jira.status-changed', ticketKey: 'QRD-9999', summary: 'not mine', dedupKey: 'j:1' }), null);
    assert.ok(await bus.emit({ source: 'Machine', kind: 'machine.load-high', summary: 'load 20', dedupKey: 'm:1' }));
    assert.ok(await bus.emit({ source: 'Discord', kind: 'discord.message', summary: 'hey', dedupKey: 'd:1', payload: { mentions: ['111111'] } }));
    assert.equal(await bus.emit({ source: 'Discord', kind: 'discord.message', summary: 'hey', dedupKey: 'd:2', payload: { mentions: ['222'] } }), null);
    assert.equal(store.rows.length, 2);
  });

  it('forLead events never reach unread or the wake lines', async () => {
    const { bus } = setup();
    await bus.emit({ source: 'Discord', kind: 'discord.review-request', summary: 'Review asked: teammate PR', dedupKey: 'r:1', forLead: true });
    await bus.emit({ source: 'QA', kind: 'qa.run-finished', ticketKey: 'QRD-1641', summary: 'QA LOLOS', dedupKey: 'q:1' });
    const unread = await bus.unread('Danu', 50);
    assert.deepEqual(unread.map((event) => event.kind), ['qa.run-finished']);
    assert.deepEqual(bus.coalesce(unread), ['[QA] QA LOLOS']);
  });

  it('coalesces CI x3 into one line', async () => {
    const { bus } = setup();
    for (const n of [1, 2, 3]) await bus.emit({ source: 'GitHub', kind: 'github.ci', ticketKey: 'QRD-1348', summary: 'CI green on FE #1348', dedupKey: `ci:${n}` });
    await bus.emit({ source: 'GitHub', kind: 'github.approved', ticketKey: 'QRD-1348', summary: 'FE #1348 approved', dedupKey: 'ok:1' });
    assert.deepEqual(bus.coalesce(await bus.unread('Danu', 50)), ['[GitHub] CI green on FE #1348 (x3)', '[GitHub] FE #1348 approved']);
  });

  it('a reminder waits for its due time', async () => {
    const { bus } = setup();
    await bus.emit({ source: 'Duet', kind: 'duet.remind', summary: 'Reminder: check QA', dedupKey: 'rem:1', dueAt: new Date(Date.UTC(2026, 11, 3, 5)) });
    assert.equal((await bus.unread('Danu', 50)).length, 0);
  });
});
