import assert from 'node:assert';
import test from 'node:test';
import { TicketGrader, gradeHash, gradeItems, parseVerdicts, relevanceOf, relevancePrompt, type GradeInput, type JudgeVerdict } from '../integrations/ticket-grade';

const be: GradeInput = {
  key: 'QRD-1', title: '[BE] Export contacts', userStory: 'As an agent, I want to export contacts.',
  acceptanceCriteria: '- Export selected as CSV\n- Empty state when nothing matches', reference: 'https://docs.example/spec', figmaUrl: null,
};
const fe: GradeInput = { ...be, key: 'QRD-2', title: '[FE] Contact list: bulk export', figmaUrl: 'https://www.figma.com/design/abc' };
const ids = (input: GradeInput) => gradeItems(input).filter((item) => !item.ok).map((item) => item.id);

test('grade rules: a complete BE ticket has no missing item; an FE ticket needs a UX flow', () => {
  assert.deepStrictEqual(ids(be), []);
  assert.deepStrictEqual(gradeItems(be).map((item) => item.id), ['title', 'story', 'ac', 'reference'], 'a BE ticket is not asked for a UX flow');
  assert.deepStrictEqual(ids(fe), ['ux']);
  assert.deepStrictEqual(ids({ ...fe, description: 'UX flow: open the list, tick contacts, press Export.' }), []);
  assert.deepStrictEqual(ids({ ...fe, figmaUrl: 'https://www.figma.com/proto/abc' }), [], 'a Figma prototype is a flow');
  assert.deepStrictEqual(ids({ ...be, title: 'Contact list', description: 'Repo: FE' }), ['ux'], 'the Repo: FE line counts as FE');
});

test('grade rules: missing title, user story, AC and reference are each listed', () => {
  assert.deepStrictEqual(ids({ ...be, title: '[BE] ', userStory: ' ', acceptanceCriteria: null, reference: 'see Slack', figmaUrl: null }), ['title', 'story', 'ac', 'reference']);
  assert.strictEqual(gradeItems(be).find((item) => item.id === 'ac')?.text, 'Acceptance criteria: 2 lines');
  assert.deepStrictEqual(ids({ ...be, reference: null, figmaUrl: 'https://www.figma.com/design/x' }), [], 'a Figma link is a reference');
});

test('relevance: verdicts map to AC lines, a line without a verdict fits, no answer is not checked', () => {
  const lines = ['Filter by tag', 'Export CSV to email', 'Empty state'];
  assert.deepStrictEqual(relevanceOf(lines, null), { checked: false, lines: [] });
  const checked = relevanceOf(lines, [{ n: 1, fits: true, reason: null }, { n: 2, fits: false, reason: 'Not in the user story' }]);
  assert.strictEqual(checked.checked, true);
  assert.deepStrictEqual(checked.lines.map((line) => [line.n, line.fits, line.reason]), [[1, true, null], [2, false, 'Not in the user story'], [3, true, null]]);
});

test('parseVerdicts reads the JSON array out of the answer and drops rows that do not fit the lines', () => {
  const answer = 'Sure:\n[{"n":1,"fits":true},{"n":2,"fits":false,"reason":"  copied from QRD-1650 "},{"n":9,"fits":false},{"n":"x","fits":true},{"n":3,"fits":false}]';
  assert.deepStrictEqual(parseVerdicts(answer, 3), [
    { n: 1, fits: true, reason: null },
    { n: 2, fits: false, reason: 'copied from QRD-1650' },
    { n: 3, fits: false, reason: 'Does not fit the title or the user story' },
  ]);
  for (const bad of ['', 'no json', '[', '{"n":1}', '[{"n":1,"fits":"yes"}]']) assert.strictEqual(parseVerdicts(bad, 3), null, bad);
  assert.match(relevancePrompt({ key: 'QRD-1', title: 'T', userStory: '', lines: ['a', 'b'] }), /1\. a\n2\. b\n.*JSON array/s);
});

function grader(start: { ticket?: GradeInput | null; verdicts?: JudgeVerdict[] | null } = {}) {
  const state = { ticket: start.ticket === undefined ? fe : start.ticket, verdicts: start.verdicts === undefined ? [] as JudgeVerdict[] : start.verdicts, asked: 0, cache: new Map<string, unknown>(), fail: false };
  const service = new TicketGrader({
    ticket: async () => state.ticket,
    judge: async () => {
      state.asked += 1;
      if (state.fail) throw new Error('claude not found');
      return state.verdicts;
    },
    cacheGet: async (key) => state.cache.get(key) ?? null,
    cacheSet: async (key, value) => { state.cache.set(key, JSON.parse(JSON.stringify(value))); },
    now: () => new Date('2026-12-09T01:10:00.000Z'),
  });
  return { state, service };
}

test('relevance is asked once per title, user story and AC: a poll reads the stored answer, a change or Grade again asks again', async () => {
  const { state, service } = grader({ ticket: { ...fe, description: 'UX flow: list, tick, export' }, verdicts: [{ n: 2, fits: false, reason: 'Not in the title' }] });
  const first = await service.grade('qrd-2');
  assert.strictEqual(state.asked, 1);
  assert.deepStrictEqual([first?.key, first?.ready, first?.held, first?.gradedAt], ['QRD-2', false, true, '2026-12-09T01:10:00.000Z']);
  assert.deepStrictEqual(first?.relevance.lines.filter((line) => !line.fits).map((line) => line.reason), ['Not in the title']);

  await service.grade('QRD-2');
  await service.grade('QRD-2');
  assert.strictEqual(state.asked, 1, 'polls do not ask again');

  state.ticket = { ...state.ticket!, description: 'Changed description only' };
  await service.grade('QRD-2');
  assert.strictEqual(state.asked, 1, 'a field outside title, user story and AC does not ask again');

  state.verdicts = [];
  state.ticket = { ...state.ticket!, description: 'UX flow: list, tick, export', acceptanceCriteria: '- Export selected as CSV' };
  const changed = await service.grade('QRD-2');
  assert.strictEqual(state.asked, 2, 'a changed AC asks again');
  assert.deepStrictEqual([changed?.ready, changed?.held], [true, false]);

  await service.grade('QRD-2', true);
  assert.strictEqual(state.asked, 3, 'Grade again asks again');
  assert.strictEqual(state.cache.has('QRD-2'), true);
  assert.strictEqual(gradeHash(state.ticket!), (state.cache.get('QRD-2') as { hash: string }).hash);
});

test('Claude unavailable: relevance is not checked, nothing is held for it, and it is not asked again on the next poll', async () => {
  const { state, service } = grader({ ticket: { ...be } });
  state.fail = true;
  const graded = await service.grade('QRD-1');
  assert.deepStrictEqual([graded?.relevance.checked, graded?.ready, graded?.held], [false, true, false]);
  await service.grade('QRD-1');
  assert.strictEqual(state.asked, 1);
  const unanswered = grader({ ticket: { ...be }, verdicts: null });
  assert.strictEqual((await unanswered.service.grade('QRD-1'))?.relevance.checked, false);
});

test('a ticket without AC is not sent to Claude; a missing ticket has no grade and is not held', async () => {
  const { state, service } = grader({ ticket: { ...be, acceptanceCriteria: '' } });
  const graded = await service.grade('QRD-1');
  assert.deepStrictEqual([state.asked, graded?.ready, graded?.relevance.checked], [0, false, true]);
  const gone = grader({ ticket: null });
  assert.strictEqual(await gone.service.grade('QRD-9'), null);
  assert.strictEqual(await gone.service.held('QRD-9'), false);
});

test('Start anyway lifts the hold for that ticket only', async () => {
  const { state, service } = grader();
  assert.strictEqual(await service.held('QRD-2'), true, 'an FE ticket without a UX flow is held');
  const lifted = await service.startAnyway('qrd-2');
  assert.deepStrictEqual([lifted?.ready, lifted?.startAnyway, lifted?.held], [false, true, false]);
  assert.strictEqual(await service.held('QRD-2'), false);
  state.ticket = { ...fe, key: 'QRD-3' };
  assert.strictEqual(await service.held('QRD-3'), true, 'another ticket stays held');
});
