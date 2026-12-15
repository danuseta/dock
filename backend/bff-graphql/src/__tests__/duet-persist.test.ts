import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Dossiers, MemoryDossierStore, MemoryTicketState } from '../integrations/duet-dossier';
import { GuessShows } from '../integrations/duet-guess-list';

describe('Duet persistence', () => {
  it('GUESS show counts survive a restart on the same state store', async () => {
    const state = new MemoryTicketState();
    const first = new GuessShows(state, () => 'Danu');
    first.count(['QRD-1001 D-2: pick one', 'QRD-1001 D-2: pick one']);
    const pending = [{ key: 'QRD-1001', stage: null, acFile: null, decisions: [{ n: 2, text: 'pick one' }] }];
    await new Promise((resolve) => setImmediate(resolve));
    const second = new GuessShows(state, () => 'Danu');
    assert.equal((await second.split(pending)).giveUp.length, 0, 'not restored yet');
    await second.restore();
    assert.deepEqual((await second.split(pending)).giveUp, [{ key: 'QRD-1001', n: 2 }]);
    assert.equal(second.signature(pending), first.signature(pending));
  });

  it('a count made before restore finishes is not lost', async () => {
    const state = new MemoryTicketState();
    await state.saveState('Danu', { ticketKey: 'QRD-1001', kind: 'guess-show', ref: 'QRD-1001:2', value: '1' });
    const shows = new GuessShows(state, () => 'Danu');
    shows.ready = shows.restore();
    await shows.count(['QRD-1001 D-2: pick one']);
    const pending = [{ key: 'QRD-1001', stage: null, acFile: null, decisions: [{ n: 2, text: 'pick one' }] }];
    assert.deepEqual((await shows.split(pending)).giveUp, [{ key: 'QRD-1001', n: 2 }]);
    await shows.restore();
    assert.equal(shows.signature(pending), 'QRD-1001:2:2');
  });

  it('the dossier keeps triage, decisions, attempts, last run and tested HEAD per ticket', async () => {
    const store = new MemoryDossierStore();
    const dossiers = new Dossiers(store, () => 'Danu', () => new Date('2026-12-03T02:00:00Z'));
    await dossiers.recordTriage('qrd-1001', { cause: 'code-bug', evidence: 'TC001 failed' });
    await dossiers.recordDecision('QRD-1001', 'Keep the old label');
    await dossiers.recordAttempt('QRD-1001', 'fix session', 'REVISION');
    await dossiers.recordRun('QRD-1001', 'r1', 'REVISION', { be: 'abc1234', fe: null });
    const read = await new Dossiers(store, () => 'Danu').read('QRD-1001');
    assert.equal(read.triage?.cause, 'code-bug');
    assert.deepEqual(read.decisions.map((item) => item.text), ['Keep the old label']);
    assert.deepEqual(read.attempts.map((item) => [item.what, item.result]), [['fix session', 'REVISION']]);
    assert.deepEqual([read.qaRunId, read.qaVerdict, read.testedHeadBe, read.testedHeadFe], ['r1', 'REVISION', 'abc1234', null]);
    assert.equal((await new Dossiers(store, () => 'Danu').read('QRD-1002')).triage, null);
  });
});
