import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DuetCapacity } from '../duet/DuetCapacity';
import { DuetDrafts } from '../duet/DuetDrafts';
import { DuetPipeline } from '../duet/DuetPipeline';
import { DuetRiskCard } from '../duet/DuetRiskCard';
import type { DuetCapacity as Capacity, DuetDraft, DuetRisk } from '../duet/types';

const noop = () => undefined;
const capacity = (over: Partial<Capacity> = {}): Capacity => ({ enabled: true, offAt: '23:00', now: '2026-12-12T13:00:00.000Z', slots: [], rows: [], ...over });
const risk = (over: Partial<DuetRisk> = {}): DuetRisk => ({ enabled: true, total: 4, done: 1, byStatus: [{ status: 'UAT MERGED', count: 3 }, { status: 'Done', count: 1 }], atRisk: [], ...over });
const draft = (over: Partial<DuetDraft> = {}): DuetDraft => ({ id: 'd1', kind: 'blocker', ticketKey: 'QRD-1001', channel: 'discord', text: 'Hi, QRD-1001 has been waiting.', evidence: null, context: 'Waits', at: '2026-12-12T08:00:00.000Z', state: 'draft', result: null, ...over });

test('capacity: the empty state, the off state and a late ETA', () => {
  assert.match(renderToStaticMarkup(<DuetCapacity capacity={capacity()} />), /Nothing is waiting for a QA slot/);
  assert.match(renderToStaticMarkup(<DuetCapacity capacity={null} />), /switched off in Settings/);
  const markup = renderToStaticMarkup(<DuetCapacity capacity={capacity({
    slots: [{ key: 'QRD-1001', startAt: '2026-12-12T13:00:00.000Z', endAt: '2026-12-12T14:00:00.000Z', running: true }],
    rows: [{ key: 'QRD-1001', state: 'qa', etaAt: '2026-12-12T16:30:00.000Z', minutes: 60, position: 1, warnings: ["Won't finish before 23:00"] }],
  })} />);
  assert.match(markup, /Coder off at 23:00 WIB/);
  assert.match(markup, /Won&#x27;t finish before 23:00/);
  assert.match(markup, /23:30/);
  assert.match(markup, /aria-label="QA slot timeline"/);
});

test('risk card: burndown, at-risk tickets and the empty state', () => {
  assert.match(renderToStaticMarkup(<DuetRiskCard risk={risk()} />), /No ticket is at risk/);
  const markup = renderToStaticMarkup(<DuetRiskCard risk={risk({ atRisk: [{ key: 'QRD-1001', level: 'high', reasons: ['3 REVISION runs'] }] })} />);
  assert.match(markup, /1\/4 done/);
  assert.match(markup, /QRD-1001/);
  assert.match(markup, /3 REVISION runs/);
  assert.match(renderToStaticMarkup(<DuetRiskCard risk={risk({ total: 0, done: 0, byStatus: [] })} />), /No ticket in the active sprint/);
  assert.match(renderToStaticMarkup(<DuetRiskCard risk={null} />), /switched off in Settings/);
});

test('teammate blockers: empty state, a draft with a Send button, a sent draft is hidden', () => {
  assert.match(renderToStaticMarkup(<DuetDrafts drafts={[]} onSend={noop} />), /No teammate blocker waits long enough/);
  const markup = renderToStaticMarkup(<DuetDrafts drafts={[draft(), draft({ id: 'd2', ticketKey: 'QRD-1002', state: 'sent' })]} onSend={noop} />);
  assert.match(markup, /Send draft for QRD-1001/);
  assert.doesNotMatch(markup, /QRD-1002/);
  assert.match(markup, /Master PIN/);
  assert.match(renderToStaticMarkup(<DuetDrafts drafts={[draft({ state: 'failed', result: 'Held: no Discord thread for QRD-1001' })]} onSend={noop} />), /Held: no Discord thread/);
  assert.doesNotMatch(renderToStaticMarkup(<DuetDrafts drafts={[draft({ state: 'failed', result: 'Held' })]} onSend={noop} />), /Dismiss draft/);
  assert.match(renderToStaticMarkup(<DuetDrafts drafts={[draft({ state: 'failed', result: 'Held' })]} onSend={noop} onDismiss={noop} />), /Dismiss draft for QRD-1001/);
  assert.doesNotMatch(renderToStaticMarkup(<DuetDrafts drafts={[draft()]} onSend={noop} onDismiss={noop} />), /Dismiss draft/);
});

test('pipeline: a UAT ticket shows whether it is deployed and the SHA', () => {
  const markup = renderToStaticMarkup(<DuetPipeline onOpen={noop} tickets={[
    { key: 'QRD-1001', title: 'One', state: 'uat-merged', since: '2026-12-12T08:00:00.000Z', reason: '', deploy: { deployed: true, sha: 'abc1234', summary: 'deployed' } },
    { key: 'QRD-1002', title: 'Two', state: 'uat-merged', since: '2026-12-12T08:00:00.000Z', reason: '', deploy: { deployed: false, sha: null, summary: 'deploying' } },
  ]} />);
  assert.match(markup, /Deployed abc1234/);
  assert.match(markup, /Not deployed/);
});
