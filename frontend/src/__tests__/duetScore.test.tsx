import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DuetScoreStrip } from '../duet/DuetScoreStrip';
import { scoreTiles } from '../duet/score';
import type { DuetScoreDay } from '../duet/types';

const day = (over: Partial<DuetScoreDay> = {}): DuetScoreDay => ({
  date: '2026-12-03', judgeGrade: 'B', needYou: 4, claimsCorrected: 2, laptopInterventions: 3, qaUtilisation: 0.5, leadTimes: [{ state: 'UAT MERGED', hours: 6, count: 2 }], quotaUsed: 40, ...over,
});

test('the strip shows today against the average of the days', () => {
  const markup = renderToStaticMarkup(<DuetScoreStrip days={[day(), day({ date: '2026-12-02', needYou: 2, qaUtilisation: 0.3 })]} />);
  assert.match(markup, /Needs you/);
  assert.match(markup, /2-day avg 3</);
  assert.match(markup, /50%/);
  assert.match(markup, /2-day avg 40%/);
  assert.match(markup, />B · 3 Dec</);
});

test('a metric whose value is null is hidden, not shown as 0', () => {
  const markup = renderToStaticMarkup(<DuetScoreStrip days={[day({ claimsCorrected: null, laptopInterventions: null, judgeGrade: null, quotaUsed: null, leadTimes: [] })]} />);
  assert.doesNotMatch(markup, /Claims corrected/);
  assert.doesNotMatch(markup, /Your messages/);
  assert.doesNotMatch(markup, /Judge grade/);
  assert.doesNotMatch(markup, /Turns today/);
  assert.doesNotMatch(markup, /Lead time/);
  assert.match(markup, /Needs you/);
});

test('no days renders nothing', () => {
  assert.equal(renderToStaticMarkup(<DuetScoreStrip days={[]} />), '');
});

test('the judge tile shows the newest graded day with its date', () => {
  const tile = scoreTiles([day({ judgeGrade: null }), day({ date: '2026-12-02', judgeGrade: 'C' })]).find((entry) => entry.key === 'judge');
  assert.equal(tile?.today, 'C · 2 Dec');
});
