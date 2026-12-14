import assert from 'node:assert';
import test from 'node:test';
import { PR_REVIEW_SECTIONS, approvalDots, ciLabel, waitingOnYouCount, type PrReview, type PrReviewRow } from '../lib/prReview';

const row = (id: string): PrReviewRow => ({ id, ticket: null, title: id, author: null, initials: '?', sentence: '', waitingSince: '2026-12-09T00:00:00.000Z', overdue: false, approvals: 0, required: 2, link: '', linkLabel: 'Thread', checks: 'none', threadUrl: '', prUrl: null });

test('the badge counts the pull requests waiting on the owner only', () => {
  const review: PrReview = { configured: true, syncedAt: null, githubAt: null, githubLogin: null, error: null, waitingOnYou: [row('a'), row('b')], yoursWaiting: [row('c')], yoursComments: [row('d')] };
  assert.strictEqual(waitingOnYouCount(review), 2);
  assert.strictEqual(waitingOnYouCount(null), 0);
});

test('the three sections come in the spec order', () => {
  assert.deepStrictEqual(PR_REVIEW_SECTIONS.map((section) => section.title), ['Waiting on you', 'Yours, waiting on others', 'Yours, with comments']);
});

test('the CI label names each check state', () => {
  assert.strictEqual(ciLabel('passing'), 'CI passing');
  assert.strictEqual(ciLabel('pending'), 'checks running');
  assert.strictEqual(ciLabel('failing'), 'CI failing');
  assert.strictEqual(ciLabel('none'), 'No CI');
});

test('approval dots fill one per approval up to the required count', () => {
  assert.deepStrictEqual(approvalDots({ approvals: 1, required: 2 }), [true, false]);
  assert.deepStrictEqual(approvalDots({ approvals: 3, required: 2 }), [true, true]);
  assert.deepStrictEqual(approvalDots({ approvals: 0, required: 1 }), [false]);
});
