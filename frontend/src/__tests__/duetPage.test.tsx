import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DuetMessageItem } from '../duet/DuetMessageItem';
import type { DuetMessage } from '../duet/types';
import { AgentCard } from '../agents/library/AgentCard';
import type { LibraryAgent } from '../agents/library/libraryLogic';

const message = (over: Partial<DuetMessage> = {}): DuetMessage => ({
  id: 'm1', role: 'duet', level: 'need-you', text: 'FE #1348 is green. Merge it?', at: '2026-12-03T12:52:00+07:00', resolved: null, unseen: false,
  actions: [{ id: 'merge', label: 'Merge', primary: true, href: null }, { id: 'open', label: 'Open QRD-1647', primary: false, href: '/blackboard?ticket=QRD-1647' }], ...over,
});

test('a Duet message shows its action buttons until it is resolved', () => {
  const open = renderToStaticMarkup(<DuetMessageItem message={message()} onAct={() => undefined} />);
  assert.match(open, />Merge</);
  assert.match(open, />Open QRD-1647</);
});

test('a resolved message drops the buttons and shows the done mark with the answer', () => {
  const done = renderToStaticMarkup(<DuetMessageItem message={message({ resolved: 'Merge · 13:05' })} onAct={() => undefined} />);
  assert.match(done, /Merge · 13:05/);
  assert.doesNotMatch(done, /<button/);
  assert.match(done, /<svg/);
});

test('a done button of an open message shows its done mark while the other buttons stay', () => {
  const markup = renderToStaticMarkup(<DuetMessageItem message={message({ actions: [{ id: 'uat-move-QRD-1', label: 'Move QRD-1 to UAT CHECK', primary: true, href: null, done: 'Move QRD-1 to UAT CHECK · 10:12' }, { id: 'uat-move-QRD-2', label: 'Move QRD-2 to UAT CHECK', primary: true, href: null }] })} onAct={() => undefined} />);
  assert.match(markup, /Move QRD-1 to UAT CHECK · 10:12/);
  assert.doesNotMatch(markup, />Move QRD-1 to UAT CHECK<\/button>/);
  assert.match(markup, />Move QRD-2 to UAT CHECK<\/button>/);
});

test('a message shows an evidence chip for each claim it quotes', () => {
  const claim = (id: string, over: Record<string, unknown>) => ({ id, ticketKey: 'QRD-1001', text: 'FE is green', evidenceRef: null, verified: false, critic: null, at: '2026-12-03T12:00:00+07:00', ...over });
  const markup = renderToStaticMarkup(<DuetMessageItem message={message()} onAct={() => undefined} claims={[claim('c1', { verified: true, critic: 'ok' }), claim('c2', { critic: 'corrected' }), claim('c3', {})]} />);
  assert.match(markup, /data-chip="verified"/);
  assert.match(markup, /data-chip="corrected"/);
  assert.match(markup, /data-chip="unconfirmed"/);
  assert.doesNotMatch(renderToStaticMarkup(<DuetMessageItem message={message()} onAct={() => undefined} />), /data-chip/);
});

test('your own message sits on the right and carries no buttons', () => {
  const mine = renderToStaticMarkup(<DuetMessageItem message={message({ role: 'user', text: 'Hold FE #1254', actions: [] })} onAct={() => undefined} />);
  assert.match(mine, /Hold FE #1254/);
  assert.match(mine, /self-end/);
  assert.doesNotMatch(mine, /<button/);
});

test('the Duet card in the library carries the lead badge and the lead bypass profile', () => {
  const duet: LibraryAgent = { slug: 'duet', source: 'custom', kind: 'lead', description: 'Lead agent.', model: 'opus', tools: ['Read'], guardProfile: 'duet-read-only', hasHooks: true, dispatchable: false, locked: { slug: true, tools: false, hooks: true } };
  const markup = renderToStaticMarkup(<AgentCard agent={duet} onOpen={() => undefined} />);
  assert.match(markup, /Lead · 1 per developer/);
  assert.match(markup, /Read-only · actions through Conductor gates/);
  const plain = renderToStaticMarkup(<AgentCard agent={{ ...duet, slug: 'sous-verifier', kind: null, guardProfile: 'read', source: 'kit' }} onOpen={() => undefined} />);
  assert.doesNotMatch(plain, /Lead · 1 per developer/);
});
