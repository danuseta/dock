import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DuetStore } from '../integrations/duet-store';

describe('Duet live wiring', () => {
  it('every Duet source does nothing while Duet is not active', async () => {
    delete process.env.DOCK_MODE;
    const live = await import('../integrations/duet-live');
    const emitted: unknown[] = [];
    live.duetBus.emit = async (input) => { emitted.push(input); return null; };
    await live.duetSources.jiraTick([{ key: 'QRD-1', status: 'UAT BUG / Improvement' }]);
    await live.duetSources.githubTick();
    await live.duetSources.qaTick();
    await live.duetSources.discordTick();
    await live.duetSources.turnEnded({ sessionId: 'x', ticketKey: 'QRD-1', failed: true });
    await live.duetSources.ledger({ key: 'QRD-1', prBe: 'https://github.com/o/r/pull/1', prFe: null, decisions: [{ n: 1, status: 'GUESS', text: 'x' }] });
    await live.duetSources.orchestratorEvent('QRD-1', 'JIRA_MOVE_FAILED', 'no transition');
    assert.deepEqual(emitted, []);
    live.startDuet();
    assert.equal(emitted.length, 0);
  });

  it('unread asks the database for non-lead events only', async () => {
    let where: Record<string, unknown> | null = null;
    const db = { duetEvent: { findMany: async (args: { where: Record<string, unknown> }) => { where = args.where; return []; } } };
    await new DuetStore(db as never).unread('Danu', 10, new Date('2026-12-03T02:00:00Z'));
    assert.equal(where!.forLead, false);
    assert.equal(where!.readAt, null);
  });
});
