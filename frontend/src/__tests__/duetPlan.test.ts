import assert from 'node:assert/strict';
import test from 'node:test';
import { actionTarget, filterPlan, moveTarget, reorder, workableLine, type PlanItem } from '../duet/types';

const item = (id: string, over: Partial<PlanItem> = {}): PlanItem => ({
  id, date: '2026-12-03', position: 0, kind: 'Fix', ticketKey: `QRD-${id}`, title: `Item ${id}`, why: '', after: null, weight: 'light', state: 'queued', locked: false,
  session: null, sessionId: null, gate: null, mergeOrder: null, mergeText: null, updatedBy: 'duet', updatedAt: '2026-12-03T08:00:00+07:00', ...over,
});

test('a plan item moves one place or many, never a locked item and never across one', () => {
  const plan = [item('1'), item('2', { locked: true }), item('3'), item('4')];
  assert.equal(moveTarget(plan, '1', 1), null, 'the next place is locked');
  assert.equal(moveTarget(plan, '1', 3), null, 'a locked item sits between');
  assert.equal(moveTarget(plan, '2', 0), null, 'a locked item stays');
  assert.equal(moveTarget(plan, '4', 2), 2);
  assert.equal(moveTarget(plan, '3', 3), 3);
  assert.equal(moveTarget(plan, '3', 4), null, 'past the end');
  assert.equal(moveTarget(plan, '3', 1), null, 'the locked item is in the way');
});

test('reorder keeps every item and renumbers the positions', () => {
  const next = reorder([item('1'), item('2'), item('3')], '3', 0);
  assert.deepEqual(next.map((row) => [row.id, row.position]), [['3', 0], ['1', 1], ['2', 2]]);
});

test('the Merge order filter lists the merge items as 1/3 .. 3/3, the others by state', () => {
  const plan = [
    item('a', { mergeOrder: 3, mergeText: 'merge 3/3: BE #1552 then FE #1254', state: 'blocked' }),
    item('b'),
    item('c', { mergeOrder: 1, mergeText: 'merge 1/3: BE #1568 then FE #1343' }),
    item('d', { mergeOrder: 2, mergeText: 'merge 2/3: FE #1348', state: 'done' }),
    item('e', { kind: 'Waiting' }),
  ];
  assert.deepEqual(filterPlan(plan, 'merge').map((row) => row.mergeText?.slice(0, 11)), ['merge 1/3: ', 'merge 2/3: ', 'merge 3/3: ']);
  assert.deepEqual(filterPlan(plan, 'open').map((row) => row.id), ['a', 'b', 'c', 'e']);
  assert.deepEqual(filterPlan(plan, 'waiting').map((row) => row.id), ['a', 'e']);
  assert.equal(filterPlan(plan, 'all').length, 5);
  assert.deepEqual(plan.map((row) => row.id), ['a', 'b', 'c', 'd', 'e'], 'the plan itself keeps its order');
});

test('the Next up line counts what is workable and what is held', () => {
  assert.deepEqual(workableLine({ workable: 5, held: ['waits BE #1552', 'needs second account'] }), { workable: 'Workable today 5', held: 'held 2 (waits BE #1552, needs second account)' });
  assert.equal(workableLine({ workable: 3, held: [] }).held, 'none held');
});

test('a message action with an href is followed in the browser, one without goes to the server', () => {
  assert.deepEqual(actionTarget({ href: '/sessions?session=abc' }), { kind: 'navigate', to: '/sessions?session=abc' });
  assert.deepEqual(actionTarget({ href: 'https://github.com/qonflo/pull/1' }), { kind: 'external', to: 'https://github.com/qonflo/pull/1' });
  assert.deepEqual(actionTarget({ href: null }), { kind: 'answer' });
});
