import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { doneToday, markDoneToday, wibToday } from '../duet/doneToday';
import { DuetMessageItem } from '../duet/DuetMessageItem';
import { DuetProgressPanel } from '../duet/DuetProgressPanel';
import { deadlineLabel, statusPill, type DuetMessage, type DuetProgress } from '../duet/types';

const message = (over: Partial<DuetMessage> = {}): DuetMessage => ({ id: 'm1', role: 'duet', level: 'info', text: 'Today', at: '2026-12-05T08:00:00+07:00', resolved: null, unseen: false, actions: [], ...over });

test('a Status column maps English and Indonesian words to pills and other columns stay plain', () => {
  assert.equal(statusPill('Running'), 'running');
  assert.equal(statusPill('antre'), 'queued');
  assert.equal(statusPill('Nunggu'), 'waiting');
  assert.equal(statusPill('selesai'), 'done');
  assert.equal(statusPill('gagal'), 'failed');
  assert.equal(statusPill('QRD-1'), null);
  const markup = renderToStaticMarkup(<DuetMessageItem message={message({ table: { columns: ['Ticket', 'Status'], rows: [['running', 'running'], ['QRD-2', 'unknown']] } })} onAct={() => undefined} />);
  assert.match(markup, /<table/);
  assert.match(markup, /overflow-x-auto/);
  assert.equal((markup.match(/text-status-open/g) ?? []).length, 1);
  assert.match(markup, />unknown</);
});

test('an undo action renders as a normal button', () => {
  const markup = renderToStaticMarkup(<DuetMessageItem message={message({ actions: [{ id: 'undo:1', label: 'Undo move', primary: false, href: null }] })} onAct={() => undefined} />);
  assert.match(markup, />Undo move<\/button>/);
});

test('the deadline label counts whole days', () => {
  const now = new Date(2026, 11, 5, 15, 0);
  assert.equal(deadlineLabel('2026-12-08', now), '3 days left');
  assert.equal(deadlineLabel('2026-12-05', now), 'Deadline today');
  assert.equal(deadlineLabel('2026-12-04', now), '1 day past the deadline');
  assert.equal(deadlineLabel(null, now), null);
});

test('the progress panel lists every ticket with its bucket, next step and blockers', () => {
  const progress: DuetProgress = { date: '2026-12-05', sprint: 'Sprint 26', deadline: null, total: 2, done: 1, running: 0, todo: 0, waiting: 1, percent: 50, tickets: [
    { key: 'QRD-1', title: 'First', status: 'UAT CHECK', bucket: 'done', next: null, waitsOn: [] },
    { key: 'QRD-2', title: 'Second', status: 'To Do', bucket: 'waiting', next: 'Merge FE', waitsOn: ['QRD-1', 'QRD-9'] },
  ] };
  const markup = renderToStaticMarkup(<DuetProgressPanel progress={progress} collapsible={false} />);
  assert.match(markup, /50%/);
  assert.match(markup, /QRD-1/);
  assert.match(markup, /Next: Merge FE/);
  assert.match(markup, /Waits on QRD-1, QRD-9/);
  assert.equal(renderToStaticMarkup(<DuetProgressPanel progress={null} collapsible={false} />), '');
});

test('Done for today stops the heartbeat for the rest of the WIB day only', () => {
  const store = new Map<string, string>();
  const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } };
  const evening = Date.parse('2026-12-05T15:00:00Z');
  assert.equal(wibToday(evening), '2026-12-05');
  assert.equal(doneToday(storage, evening), false);
  markDoneToday(storage, evening);
  assert.equal(doneToday(storage, Date.parse('2026-12-05T16:30:00Z')), true, '23:30 WIB the same day');
  assert.equal(doneToday(storage, Date.parse('2026-12-05T17:00:00Z')), false, 'the next WIB day beats again');
});

test('a Duet message renders its markdown: bold first line, bullets and a link, with single line breaks kept', () => {
  const html = renderToStaticMarkup(<DuetMessageItem message={message({ text: '**1641 belum bisa ke RFP**\n- Jira UAT TESTED\n**Perlu lo:** pindahin manual?\nPR: [FE](https://github.com/o/r/pull/1)' })} onAct={() => undefined} />);
  assert.match(html, /<strong>1641 belum bisa ke RFP<\/strong>/);
  assert.match(html, /<li[^>]*>Jira UAT TESTED/);
  assert.match(html, /<a href="https:\/\/github.com\/o\/r\/pull\/1"[^>]*>FE<\/a>/);
  assert.match(html, /<strong>Perlu lo:<\/strong> pindahin manual\?<br\/>/);
  assert.match(html, /<\/ul>\s*<p[^>]*><strong>Perlu lo:/);
});

test('raw HTML in a Duet message is shown as text, never rendered', () => {
  const html = renderToStaticMarkup(<DuetMessageItem message={message({ text: '<img src=x onerror=alert(1)>' })} onAct={() => undefined} />);
  assert.doesNotMatch(html, /<img/);
});
