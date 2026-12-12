import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conductorJobLines, doneLines, DUET_VOICE, wakePrompt } from '../integrations/duet-prompt';

const job = (kind: string, ticketKey: string, state: string, extra: { holdReason?: string; result?: string } = {}) => ({
  kind, ticketKey, state, holdReason: extra.holdReason ?? null, result: extra.result ?? null, createdAt: new Date('2026-12-05T04:53:22.000Z'),
});

test('the Conductor jobs tell Duet a held QA has not started and that the running one came from its own queue', () => {
  const lines = conductorJobLines([
    job('qa', 'QRD-1641', 'done', { result: 'QA session started' }),
    job('qa', 'QRD-1659', 'held', { holdReason: '1 of 1 QA sandboxes in use' }),
  ]);
  assert.match(lines[0], /queued by you or by DOCK/);
  assert.equal(lines[1], '- qa QRD-1641: done, QA session started (queued 11:53 WIB)');
  assert.equal(lines[2], '- qa QRD-1659: held, 1 of 1 QA sandboxes in use (queued 11:53 WIB)');
  assert.deepEqual(conductorJobLines([]), []);
});

test('a wake prompt carries the voice and puts the Conductor before a long plan, so the jobs are never cut', () => {
  const plan = Array.from({ length: 80 }, (_, index) => `- [id${index}] ${index}. QA QRD-${2000 + index}: a long plan line to fill the prompt with text (running)`);
  const prompt = wakePrompt({ lines: ['- [Session] QA-QRD-1641 (9) started'], facts: { plan }, conductor: 'Taking new work\n- qa QRD-1659: held, 1 of 1 QA sandboxes in use (queued 11:53 WIB)' });
  assert.ok(prompt.includes('- qa QRD-1659: held'));
  assert.ok(prompt.includes(DUET_VOICE));
  assert.ok(prompt.indexOf('## Conductor') < prompt.indexOf('Plan now'));
});

test('a developer message in the events makes Duet answer it first; a wake without one does not', () => {
  const asked = wakePrompt({ lines: ['- [You] Developer: antre lagi QA 1670'], facts: { plan: [] }, conductor: null });
  assert.match(asked, /Your first say item answers that message directly/);
  const quiet = wakePrompt({ lines: ['- [Session] QA-QRD-1641 (9) started'], facts: { plan: [] }, conductor: null });
  assert.doesNotMatch(quiet, /Your first say item answers/);
});

test('the GUESS list reaches Duet as its own job on every wake', () => {
  const prompt = wakePrompt({ lines: [], facts: { plan: [], guesses: ['QRD-1698 D-1: keep the mentions loader in the run service'] }, conductor: null });
  assert.match(prompt, /## GUESS to answer \(your own job/);
  assert.ok(prompt.includes('QRD-1698 D-1: keep the mentions loader'));
  assert.doesNotMatch(wakePrompt({ lines: [], facts: { plan: [] }, conductor: null }), /GUESS to answer/);
});

test('the GUESS list and a long developer message come before a long plan, so neither is cut', () => {
  const plan = Array.from({ length: 80 }, (_, index) => `[id${index}] ${index}. QA QRD-${2000 + index}: a long plan line to fill the prompt with text (running)`);
  const guesses = Array.from({ length: 12 }, (_, index) => `QRD-1711 D-${index + 1}: ${'g'.repeat(150)}`);
  const long = wakePrompt({ lines: [`Developer: ${'m'.repeat(1990)} END`], facts: { plan, guesses }, conductor: 'Taking new work' });
  assert.ok(long.length <= 7800);
  assert.ok(long.includes(' END'));
  assert.ok(long.includes('QRD-1711 D-1:'));
  const short = wakePrompt({ lines: ['Developer: cek GUESS ya'], facts: { plan, guesses }, conductor: 'Taking new work' });
  assert.ok(short.includes('QRD-1711 D-12:'));
  assert.ok(short.indexOf('GUESS to answer') < short.indexOf('Plan now'));
});

test('a build stopped before the pr stage reaches Duet as work to send', () => {
  const prompt = wakePrompt({ lines: [], facts: { plan: [], unfinished: ['QRD-1672: ledger stage evidence, no demo video yet (the Discord post waits on it)'] }, conductor: null });
  assert.match(prompt, /## Builds with a pull request still before the pr stage/);
  assert.ok(prompt.includes('QRD-1672: ledger stage evidence'));
});

test('the wake prompt opens its data with what DOCK did for Duet, then the bug, approval and grade facts', () => {
  const done = doneLines([
    { at: new Date('2026-12-05T04:10:00.000Z'), did: 'qa', result: 'QA session started', ticketKey: 'QRD-1001' },
    { at: new Date('2026-12-05T03:00:00.000Z'), did: 'propose-uat-ready', result: 'asked to move', ticketKey: 'QRD-1002' },
  ]);
  assert.deepEqual(done, ['10:00 WIB QRD-1002 propose-uat-ready: asked to move', '11:10 WIB QRD-1001 qa: QA session started']);
  const prompt = wakePrompt({
    lines: ['- [Session] QA-QRD-1001 started'],
    facts: {
      plan: [],
      done,
      bugged: ['QRD-1001: QA comment on Jira; triage: code-bug (QA comment: "Hasil QA QRD-1001: REVISION"); QA comment text: /home/dev/.local/state/dock/duet-qa/QRD-1001.txt'],
      mergeOrder: ['QRD-1001 merge 1/1: BE #1 then FE #2 (not ready: CI or approval; approvals BE 1/2, FE 2/2)'],
      held: ['QRD-1003: AC missing', 'QRD-1003 grade: Acceptance criteria missing, User story missing'],
    },
    conductor: null,
  });
  assert.ok(prompt.indexOf('## Done for you since your last turn') < prompt.indexOf('## Events since your last turn'));
  assert.ok(prompt.indexOf('## Done for you since your last turn') < prompt.indexOf('## Tickets hit by bugs'));
  assert.ok(prompt.includes('11:10 WIB QRD-1001 qa: QA session started'));
  assert.ok(prompt.includes('duet-qa/QRD-1001.txt'));
  assert.ok(prompt.includes('approvals BE 1/2, FE 2/2'));
  assert.ok(prompt.includes('QRD-1003 grade: Acceptance criteria missing, User story missing'));
  assert.doesNotMatch(wakePrompt({ lines: [], facts: { plan: [] }, conductor: null }), /Done for you/);
});

test('the done-for-you section keeps only the newest dozen actions', () => {
  const actions = Array.from({ length: 30 }, (_, index) => ({ at: new Date(Date.UTC(2026, 11, 5, 3, index)), did: 'qa', result: `r${index}`, ticketKey: 'QRD-1001' }));
  const lines = doneLines(actions);
  assert.equal(lines.length, 12);
  assert.ok(lines.at(-1)!.endsWith('r29'));
});
