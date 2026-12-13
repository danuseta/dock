import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GuessShows, guessLines, withoutAsked } from '../integrations/duet-guess-list';

const decisions = (count: number) => Array.from({ length: count }, (_, index) => ({ n: index + 1, text: `decision ${index + 1}` }));

test('builds at the pull request stage come first, the smaller one first, each with its Jira AC file', () => {
  const lines = guessLines([
    { key: 'QRD-1672', stage: 'evidence', decisions: decisions(1), acFile: '/ac/QRD-1672.txt' },
    { key: 'QRD-1698', stage: 'pr', decisions: decisions(2), acFile: '/ac/QRD-1698.txt' },
    { key: 'QRD-1711', stage: 'pr', decisions: [{ n: 70, text: 'keep the folder link' }], acFile: null },
  ]);
  assert.deepEqual(lines, [
    'QRD-1711: 1 GUESS open; Jira AC text: not readable, use contract, epic, docs or code',
    'QRD-1711 D-70: keep the folder link',
    'QRD-1698: 2 GUESS open; Jira AC text: /ac/QRD-1698.txt',
    'QRD-1698 D-1: decision 1',
    'QRD-1698 D-2: decision 2',
    'QRD-1672: 1 GUESS open; Jira AC text: /ac/QRD-1672.txt',
    'QRD-1672 D-1: decision 1',
  ]);
});

test('a long list is cut and says how many come later; long decision text is shortened', () => {
  const lines = guessLines([{ key: 'QRD-1666', stage: 'pr', decisions: [{ n: 1, text: 'x'.repeat(500) }, ...decisions(40).slice(1)], acFile: '/ac/QRD-1666.txt' }], 10);
  assert.equal(lines.length, 10);
  assert.ok(lines[1].length < 240);
  assert.equal(lines.at(-1), '32 more GUESS come on a later wake');
  assert.deepEqual(guessLines([]), []);
});

test('the default list fits a wake: 12 lines of at most about 180 characters', () => {
  const lines = guessLines([{ key: 'QRD-1711', stage: 'pr', decisions: decisions(30).map((item) => ({ ...item, text: 'y'.repeat(400) })), acFile: '/ac/QRD-1711.txt' }]);
  assert.equal(lines.length, 12);
  assert.ok(lines.every((line) => line.length < 200));
});

test('a GUESS shown on two wakes without an answer is handed over and leaves the list', async () => {
  const shows = new GuessShows();
  const pending = [{ key: 'QRD-1698', stage: 'pr', decisions: decisions(3), acFile: null }];
  await shows.count(guessLines((await shows.split(pending)).keep));
  assert.deepEqual((await shows.split(pending)).giveUp, []);
  await shows.count(guessLines((await shows.split(pending)).keep));
  const { keep, giveUp } = await shows.split(pending);
  assert.deepEqual(keep, []);
  assert.deepEqual(giveUp.map((item) => item.n), [1, 2, 3]);
});

test('the signature changes when a GUESS is shown again, so the next wake comes', async () => {
  const shows = new GuessShows();
  const pending = [{ key: 'QRD-1698', stage: 'pr', decisions: decisions(2), acFile: null }];
  const first = shows.signature(pending);
  await shows.count(guessLines(pending));
  assert.notEqual(shows.signature(pending), first);
});

test('a GUESS already in the decisions is left out', () => {
  const pending = [{ key: 'QRD-1698', stage: 'pr', decisions: decisions(2), acFile: null }, { key: 'QRD-1672', stage: 'pr', decisions: decisions(1), acFile: null }];
  const left = withoutAsked(pending, new Set(['QRD-1698:2', 'QRD-1672:1']));
  assert.deepEqual(left.map((item) => [item.key, item.decisions.map((decision) => decision.n)]), [['QRD-1698', [1]]]);
});
