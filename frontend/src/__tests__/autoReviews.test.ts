import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { AUTHOR_ARGUED, AUTO_REVIEW_LABEL, isArguedHold, latestByTicket, prLabel, type AutoReviewRow } from '../agents/autoReviews';
import { revisedRound, signalOf } from '../lib/attention';
import { savedValues, sectionInput } from '../settings/sections';

const row = (id: string, ticketKey: string, status: string): AutoReviewRow => ({
  id, ticketKey, status, prUrl: 'https://github.com/qonekid/ms-admin-worker-backend/pull/412', headSha: 'abc1234def', threadUrl: 'https://discord.com/channels/g/t', sessionId: null, detail: null, startedAt: '2026-10-27T03:00:00Z', finishedAt: null,
});

test('the newest auto review of a ticket gives its badge; every status has a label', () => {
  const latest = latestByTicket([row('b', 'QRD-1', 'lgtm'), row('a', 'QRD-1', 'blockers'), row('c', 'QRD-2', 'running')]);
  assert.equal(latest.get('QRD-1')?.id, 'b');
  assert.equal(latest.get('QRD-2')?.status, 'running');
  assert.equal(prLabel('https://github.com/qonekid/ms-admin-worker-backend/pull/412'), 'qonekid/ms-admin-worker-backend#412');
  for (const status of ['running', 'deciding', 'lgtm', 'clean', 'blockers', 'failed']) assert.ok(AUTO_REVIEW_LABEL[status], status);
});

test('both auto review settings are off until turned on, and the Review save sends them as true or false', () => {
  const off = savedValues({}).review;
  assert.deepEqual([off.autoReviewOnIt, off.autoLgtm], ['false', 'false']);
  const on = sectionInput('review', { ...savedValues({ autoReviewOnIt: true, autoLgtm: true }).review });
  assert.deepEqual([on.autoReviewOnIt, on.autoLgtm], ['true', 'true']);
  const section = readFileSync(new URL('../settings/sections/ReviewSection.tsx', import.meta.url), 'utf8');
  assert.match(section, /Review when I say on it/);
  assert.match(section, /disabled=\{values\.autoReviewOnIt !== 'true'\}/, 'auto LGTM only with auto review on');
  const agents = readFileSync(new URL('../pages/AgentsPage.tsx', import.meta.url), 'utf8');
  assert.match(agents, /<AutoReviewList rows=\{autoReviews\}/);
  assert.match(agents, /<AutoReviewBadge row=\{autoByTicket\.get\(run\.key\)\}/);
});

test('the review findings toggle is on until saved off, and a reported round marks the session', () => {
  assert.equal(savedValues({}).review.reviewFindingsToTask, 'true');
  assert.equal(savedValues({ reviewFindingsToTask: false }).review.reviewFindingsToTask, 'false');
  assert.equal(sectionInput('review', { ...savedValues({}).review }).reviewFindingsToTask, 'true');
  assert.deepEqual([signalOf('REVIEW_REVISED').label, signalOf('REVIEW_REVISED').rank], ['REVISED', 5]);
  assert.deepEqual([signalOf('REVIEW_ROUND_FAILED').label, signalOf('REVIEW_ROUND_FAILED').rank], ['FINDINGS', 3]);
  assert.equal(revisedRound({ reviewRound: { status: 'reported', summary: 'QRD-1: 1 valid, pushed' } })?.summary, 'QRD-1: 1 valid, pushed');
  assert.equal(revisedRound({ reviewRound: { status: 'sent' } }), null);
  assert.equal(revisedRound({}), null);
});

test('a post held on an argued blocker shows Accept and Keep on Agents, and the detail matches the backend', () => {
  assert.equal(isArguedHold({ postStatus: 'pending', postDetail: AUTHOR_ARGUED }), true);
  assert.equal(isArguedHold({ postStatus: 'sent', postDetail: AUTHOR_ARGUED }), false);
  assert.equal(isArguedHold({ postStatus: 'pending', postDetail: null }), false);
  const backend = readFileSync(new URL('../../../backend/bff-graphql/src/integrations/auto-review.ts', import.meta.url), 'utf8');
  assert.ok(backend.includes(`export const AUTHOR_ARGUED = '${AUTHOR_ARGUED}'`), 'same text as the backend');
  const list = readFileSync(new URL('../agents/AutoReviewList.tsx', import.meta.url), 'utf8');
  assert.match(list, /Accept the argument/);
  assert.match(list, /Keep the blocker/);
  const agents = readFileSync(new URL('../pages/AgentsPage.tsx', import.meta.url), 'utf8');
  assert.match(agents, /onKeep=\{\(id\) => decideArgued\(keepBlocker/);
  assert.match(agents, /onAccept=\{\(id\) => decideArgued\(acceptArgument/);
});
