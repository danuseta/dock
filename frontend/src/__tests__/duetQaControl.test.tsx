import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DuetQaControl } from '../duet/DuetQaControl';
import type { DuetQaControl as Control } from '../duet/types';

const control = (over: Partial<Control> = {}): Control => ({ active: null, queue: [], preflight: null, heals: [], quarantined: [], flakyQuarantine: true, ...over });
const noop = () => undefined;

test('an empty panel says nothing runs and nothing waits', () => {
  const markup = renderToStaticMarkup(<DuetQaControl control={control()} onStop={noop} onFirst={noop} />);
  assert.match(markup, /QA control/);
  assert.match(markup, /No QA run is active and nothing waits in the queue/);
  assert.doesNotMatch(markup, /Stop QA/);
  assert.match(renderToStaticMarkup(<DuetQaControl control={null} onStop={noop} onFirst={noop} />), /No QA run is active/);
});

test('the active run shows its ticket, TC progress and a Stop button', () => {
  const markup = renderToStaticMarkup(<DuetQaControl control={control({ active: { key: 'QRD-1001', runId: '20261203T091000Z', done: 3, total: 9, startedAt: null } })} onStop={noop} onFirst={noop} />);
  assert.match(markup, /QRD-1001/);
  assert.match(markup, /3\/9 TC/);
  assert.match(markup, /aria-label="Stop QA QRD-1001"/);
  assert.doesNotMatch(markup, /No QA run is active/);
});

test('the queue lists the order and offers move up on every row but the first', () => {
  const queue = [
    { jobId: 'j1', key: 'QRD-1001', state: 'queued', position: 1, first: true, holdReason: null },
    { jobId: 'j2', key: 'QRD-1002', state: 'held', position: 2, first: false, holdReason: 'one QA at a time' },
    { jobId: 'j3', key: 'QRD-1003', state: 'queued', position: 3, first: false, holdReason: null },
  ];
  const markup = renderToStaticMarkup(<DuetQaControl control={control({ queue })} onStop={noop} onFirst={noop} />);
  assert.doesNotMatch(markup, /Move QRD-1001 up/);
  assert.match(markup, /Move QRD-1002 up/);
  assert.match(markup, /Move QRD-1003 up/);
  assert.match(markup, /one QA at a time/);
});

test('preflight, auto-heal and quarantined TCs are listed', () => {
  const markup = renderToStaticMarkup(<DuetQaControl control={control({
    preflight: { key: 'QRD-1001', runId: 'r', ok: false, at: null, checks: [{ id: 'be-worktree', state: 'ok', detail: 'wt-1001-be at head' }, { id: 'fe-worktree', state: 'refused', detail: 'wt-1001-fe lacks the merge' }] },
    heals: [{ key: 'QRD-1001', tc: 'TC002', service: 'vite', at: '2026-12-03T09:11:00.000Z', ok: true }, { key: 'QRD-1001', tc: 'TC003', service: 'redis', at: null, ok: false }],
    quarantined: [{ key: 'QRD-1002', tcs: ['TC007', 'TC008'] }],
  })} onStop={noop} onFirst={noop} />);
  for (const text of ['Preflight QRD-1001', 'wt-1001-be at head', 'wt-1001-fe lacks the merge', 'TC002: vite restarted', 'TC003: redis did not come back', 'Flaky, quarantined', 'TC007, TC008']) assert.match(markup, new RegExp(text));
});
