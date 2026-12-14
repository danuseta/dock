import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { MergeCard } from '../settings/sections/MergeCard';
import { MERGE_RULES, averageText, clock, stageCells, waitingOn, type MergeGatePr } from '../lib/mergeGate';

const pr = (extra: Partial<MergeGatePr> = {}): MergeGatePr => ({ url: 'https://github.com/o/fe/pull/1670', number: 1670, side: 'fe', status: 'open', checks: 'passing', approvals: 2, reviewers: ['alvin', 'yusril'], conflict: false, ...extra });

test('the merge gate says what it waits on: draft, conflict, CI, then approvals', () => {
  assert.equal(waitingOn({ needed: 2, prs: [] }), 'no pull request');
  assert.equal(waitingOn({ needed: 2, prs: [pr({ status: 'merged' })] }), 'merged');
  assert.equal(waitingOn({ needed: 2, prs: [pr({ status: 'draft' })] }), 'waiting: draft');
  assert.equal(waitingOn({ needed: 2, prs: [pr({ conflict: true })] }), 'waiting: conflict');
  assert.equal(waitingOn({ needed: 2, prs: [pr({ checks: 'pending' })] }), 'waiting: CI');
  assert.equal(waitingOn({ needed: 2, prs: [pr({ approvals: 1 })] }), 'waiting: approvals');
  assert.equal(waitingOn({ needed: 1, prs: [pr({ approvals: 1 })] }), 'ready to merge');
});

test('a running light run shows the times so far and marks the next stage', () => {
  const cells = stageCells({ state: 'running', stages: [{ name: 'scout', seconds: 25 }, { name: 'brief', seconds: 15 }] });
  assert.deepEqual(cells.slice(0, 4).map((cell) => `${cell.name} ${cell.time} ${cell.state}`), ['scout 0:25 done', 'brief 0:15 done', 'merge … now', 'resolve — todo']);
  assert.equal(stageCells({ state: 'done', stages: [] }).some((cell) => cell.state === 'now'), false);
  assert.equal(clock(400), '6:40');
  assert.equal(averageText({ runs: 14, averageSeconds: 400 }), '6:40 · 14 runs');
  assert.equal(averageText({ runs: 0, averageSeconds: null }), 'no timed run yet');
});

test('Settings › Sous flow shows the Merge table and the light runner takes merge conflicts', () => {
  const html = renderToStaticMarkup(<MergeCard />);
  for (const text of ['Story, Task, mixed', '-2', 'Bug', '[UAT Fix]', '[HOTFIX]', 'distinct GitHub reviewers']) assert.ok(html.includes(text), text);
  assert.deepEqual(Object.fromEntries(MERGE_RULES), { 'Story, Task, mixed': '-2', Bug: '-1', '[UAT Fix]': '-1', '[HOTFIX]': '-2' });
  assert.match(readFileSync(new URL('../settings/sections/SousFlowSection.tsx', import.meta.url), 'utf8'), /<MergeCard \/>/);
  const card = readFileSync(new URL('../settings/sections/LightRunnerCard.tsx', import.meta.url), 'utf8');
  assert.ok(card.includes("'lightForConflicts', 'Merge conflicts with develop'"));
  assert.ok(card.includes('Average time, last 7 days'));
  assert.match(readFileSync(new URL('../pages/TicketDetailPage.tsx', import.meta.url), 'utf8'), /<MergeGateCard ticketKey=\{ticket\.key\} \/>/);
});
