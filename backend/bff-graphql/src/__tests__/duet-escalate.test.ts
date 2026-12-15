import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { digestBuckets, digestPushDue, escalate, levelOf, tierOf, ticketOf } from '../integrations/duet-escalate';

describe('Duet escalation', () => {
  it('maps levels to tiers and back; L0 has no message level', () => {
    assert.deepEqual(['info', 'important', 'need-you'].map((level) => tierOf(level as 'info')), ['L1', 'L2', 'L3']);
    assert.deepEqual(['L0', 'L1', 'L2', 'L3'].map((tier) => levelOf(tier as 'L0')), [null, 'info', 'important', 'need-you']);
  });

  it('a gated L3 under the quota stays L3 and one over it needs a reason', () => {
    assert.deepEqual(escalate({ tier: 'L3', used: 4, quota: 5, gated: true }), { tier: 'L3', downgraded: false });
    assert.deepEqual(escalate({ tier: 'L3', used: 5, quota: 5, gated: true }), { tier: 'L2', downgraded: true });
    assert.deepEqual(escalate({ tier: 'L3', used: 5, quota: 5, gated: true, reason: '   ' }), { tier: 'L2', downgraded: true });
    assert.deepEqual(escalate({ tier: 'L3', used: 9, quota: 5, gated: true, reason: 'the deploy waits' }), { tier: 'L3', downgraded: false });
  });

  it('an ungated L3 and the lower tiers are never changed', () => {
    assert.equal(escalate({ tier: 'L3', used: 99, quota: 5 }).tier, 'L3');
    for (const tier of ['L0', 'L1', 'L2'] as const) assert.equal(escalate({ tier, used: 99, quota: 5, gated: true }).tier, tier);
  });

  it('groups L2 items in windows of the digest hours, newest first, with the ticket named in the text', () => {
    const origin = new Date('2026-12-11T17:00:00Z');
    const rows = [
      { id: 'a', at: new Date('2026-12-12T01:10:00Z'), text: 'QRD-1001 waits on CI' },
      { id: 'b', at: new Date('2026-12-12T00:05:00Z'), text: 'plain note' },
      { id: 'c', at: new Date('2026-12-12T01:50:00Z'), text: 'QRD-1002 QA done' },
    ];
    const buckets = digestBuckets(rows, 2, origin);
    assert.equal(buckets.length, 2);
    assert.deepEqual(buckets[0].items.map((item) => item.id), ['c', 'a']);
    assert.deepEqual(buckets[0].items.map((item) => item.ticketKey), ['QRD-1002', 'QRD-1001']);
    assert.equal(buckets[0].from, '2026-12-12T01:00:00.000Z');
    assert.equal(buckets[0].to, '2026-12-12T03:00:00.000Z');
    assert.equal(ticketOf('no key here'), null);
  });
});

describe('Duet escalation ceiling and digest push', () => {
  it('a reason keeps a gated need-you only up to twice the quota', () => {
    assert.equal(escalate({ tier: 'L3', used: 9, quota: 5, gated: true, reason: 'the deploy waits' }).tier, 'L3');
    assert.deepEqual(escalate({ tier: 'L3', used: 10, quota: 5, gated: true, reason: 'the deploy waits' }), { tier: 'L2', downgraded: true });
  });

  it('a digest push is due only with pending items and once per window', () => {
    const now = new Date('2026-12-12T05:00:00Z');
    assert.equal(digestPushDue({ last: null, now, hours: 2, pending: 0 }), false);
    assert.equal(digestPushDue({ last: null, now, hours: 2, pending: 3 }), true);
    assert.equal(digestPushDue({ last: new Date('2026-12-12T03:30:00Z'), now, hours: 2, pending: 3 }), false);
    assert.equal(digestPushDue({ last: new Date('2026-12-12T02:59:00Z'), now, hours: 2, pending: 3 }), true);
  });
});
