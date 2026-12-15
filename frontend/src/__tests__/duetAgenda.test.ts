import assert from 'node:assert/strict';
import test from 'node:test';
import { agendaParts, readBy, workDaysText } from '../duet/agenda';

test('an agenda line keeps its text and turns each item into a link part, in order', () => {
  const qa = { label: 'QRD-1653 antre', href: '/qa-queue?key=QRD-1653' };
  const run = { label: 'QRD-1683 jalan', href: null };
  assert.deepEqual(agendaParts({ text: 'QA: QRD-1653 antre, QRD-1683 jalan', items: [qa, run] }), ['QA: ', qa, ', ', run]);
  assert.deepEqual(agendaParts({ text: 'Hari ini kosong, nggak ada yang nunggu lo.', items: [] }), ['Hari ini kosong, nggak ada yang nunggu lo.']);
});

test('Can it start? says what the cron and a manual start do with the answer', () => {
  assert.match(readBy({ answer: 'hold', dependsOn: 'QRD-9' }), /Cron: waits · manual start: told it waits on QRD-9/);
  assert.match(readBy({ answer: 'stacked', dependsOn: 'QRD-1681' }), /stacked on QRD-1681/);
  assert.equal(readBy({ answer: 'yes', dependsOn: null }), 'Cron: starts it · manual start: allowed');
});

test('work days read as a short list', () => {
  assert.equal(workDaysText([1, 2, 3, 4, 5]), 'Mon–Fri');
  assert.equal(workDaysText([1, 3, 6]), 'Mon, Wed, Sat');
});
