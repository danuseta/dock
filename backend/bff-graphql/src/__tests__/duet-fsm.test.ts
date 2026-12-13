import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FSM_STATES, FSM_TABLE, readFsm, step, stateOf, writeFsm, type FsmFacts } from '../integrations/duet-fsm';

const facts = (over: Partial<FsmFacts> = {}): FsmFacts => ({ status: 'In Progress', labels: [], waitsOn: [], inReview: false, mergeReady: false, handsOff: false, qaActive: false, ...over });

describe('duet fsm', () => {
  it('has ten states, each with an exit condition', () => {
    assert.equal(FSM_STATES.length, 10);
    for (const state of FSM_STATES) assert.ok(FSM_TABLE[state].exit.length > 0, state);
  });

  it('blocked: a ticket that waits on another ticket, until nothing is open', () => {
    assert.equal(stateOf(facts({ status: 'To Do', waitsOn: ['QRD-1002'] })), 'blocked');
    assert.equal(stateOf(facts({ status: 'In Progress', waitsOn: ['QRD-1002'] })), 'blocked');
    assert.equal(step('blocked', facts({ status: 'To Do' })).state, 'todo');
  });

  it('todo: To Do with nothing to wait on', () => {
    const next = step(null, facts({ status: 'To Do' }));
    assert.equal(next.state, 'todo');
  });

  it('build: In Progress with no pull request, left when a PR waits for review', () => {
    assert.equal(stateOf(facts()), 'build');
    const next = step('todo', facts());
    assert.equal(next.state, 'build');
    assert.equal(next.changed, true);
  });

  it('review: an open PR waiting for approval', () => {
    assert.equal(step('build', facts({ inReview: true })).state, 'review');
  });

  it('uat-merged: merged and no QA running', () => {
    const next = step('review', facts({ status: 'UAT MERGED' }));
    assert.equal(next.state, 'uat-merged');
  });

  it('qa: UAT MERGED with a QA run live, and back to uat-merged when it ends', () => {
    assert.equal(stateOf(facts({ status: 'UAT MERGED', qaActive: true })), 'qa');
    assert.equal(step('qa', facts({ status: 'UAT MERGED' })).state, 'uat-merged');
  });

  it('uat-check: moved after QA', () => {
    assert.equal(step('qa', facts({ status: 'UAT CHECK' })).state, 'uat-check');
  });

  it('uat-bug: UAT BUG and leaves when the fix merges', () => {
    const next = step('uat-check', facts({ status: 'UAT BUG/IMPROVEMENT' }));
    assert.equal(next.state, 'uat-bug');
    assert.equal(step('uat-bug', facts({ status: 'UAT MERGED' })).state, 'uat-merged');
  });

  it('rfp: UAT TESTED with QA-DONE-PASSED and Ready for Production and Done without', () => {
    assert.equal(stateOf(facts({ status: 'Ready for Production' })), 'rfp');
    assert.equal(stateOf(facts({ status: 'Done' })), 'rfp');
  });

  it('held: a hands-off ticket wins over every status', () => {
    for (const status of ['To Do', 'In Progress', 'UAT MERGED', 'UAT CHECK', 'UAT BUG/IMPROVEMENT']) assert.equal(stateOf(facts({ status, handsOff: true })), 'held', status);
    assert.equal(step('held', facts({ status: 'To Do' })).state, 'todo');
  });

  it('does not report a change when the state is the same', () => {
    assert.equal(step('build', facts()).changed, false);
  });

  it('round-trips a record and rejects a broken one', () => {
    const record = { state: 'qa' as const, since: '2026-12-12T02:00:00.000Z', from: 'uat-merged' as const };
    assert.deepEqual(readFsm(writeFsm(record)), record);
    assert.equal(readFsm('{"state":"nope","since":"x"}'), null);
    assert.equal(readFsm('not json'), null);
  });
});
