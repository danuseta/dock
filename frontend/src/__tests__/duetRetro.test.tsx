import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DuetFeed } from '../duet/DuetFeed';
import { DuetRetroCard } from '../duet/DuetRetroCard';
import { retroRows } from '../duet/retro';
import type { DuetFeedItem, DuetRetro, DuetRetroWeek } from '../duet/types';

const week = (over: Partial<DuetRetroWeek> = {}): DuetRetroWeek => ({ from: '2026-12-06', to: '2026-12-12', needYou: 5, claimsCorrected: 2, ownerMessages: 4, qaUtilisation: 0.5, judgeGrade: 'B', turns: 70, held: 4, failed: 1, undone: 1, ...over });
const retro = (over: Partial<DuetRetro> = {}): DuetRetro => ({
  weekStart: '2026-12-06', current: week(), previous: week({ from: '2026-11-29', to: '2026-12-05', needYou: 1, qaUtilisation: 0.8, held: 4 }),
  holdReasons: [{ reason: 'impact # untested', count: 3 }], changes: ['Fix the hold.', 'Cite the tool.', 'Check the QA queue.'], ...over,
});

const item = (over: Partial<DuetFeedItem> = {}): DuetFeedItem => ({ id: 'a1', kind: 'Queued task QRD-1001', ticketKey: 'QRD-1001', result: 'queued', at: '2026-12-12T03:00:00.000Z', undoable: true, ...over });

test('retro rows show this week, the week before and the change with its direction', () => {
  const rows = retroRows(retro());
  const needYou = rows.find((row) => row.key === 'needYou');
  assert.deepEqual([needYou?.now, needYou?.before, needYou?.delta, needYou?.worse], ['5', '1', '+4', true]);
  const qa = rows.find((row) => row.key === 'qa');
  assert.deepEqual([qa?.now, qa?.before, qa?.delta, qa?.worse], ['50%', '80%', '-30 pts', true]);
  assert.equal(rows.find((row) => row.key === 'held')?.worse, null);
});

test('the retro card renders the numbers, the hold reasons and the 3 lines', () => {
  const markup = renderToStaticMarkup(<DuetRetroCard retro={retro()} />);
  assert.match(markup, /Weekly retro/);
  assert.match(markup, /2026-12-06 to 2026-12-12, against 2026-11-29 to 2026-12-05/);
  assert.match(markup, /data-metric="needYou"/);
  assert.match(markup, />\+4</);
  assert.match(markup, /impact # untested/);
  assert.equal((markup.match(/<li>(?:Fix the hold|Cite the tool|Check the QA queue)\.<\/li>/g) ?? []).length, 3);
});

test('a quiet week says nothing stands out and no retro renders nothing', () => {
  assert.match(renderToStaticMarkup(<DuetRetroCard retro={retro({ changes: [], holdReasons: [] })} />), /Nothing stands out this week/);
  assert.equal(renderToStaticMarkup(<DuetRetroCard retro={null} />), '');
});

test('the feed shows Undo only on an undoable action', () => {
  const markup = renderToStaticMarkup(<DuetFeed items={[item(), item({ id: 'a2', kind: 'Queued discord-post QRD-1001', undoable: false })]} onUndo={() => undefined} />);
  assert.equal((markup.match(/>Undo</g) ?? []).length, 1);
  assert.match(markup, /aria-label="Undo Queued task QRD-1001"/);
  assert.doesNotMatch(markup, /aria-label="Undo Queued discord-post/);
});

test('the feed has no Undo without a handler', () => {
  assert.doesNotMatch(renderToStaticMarkup(<DuetFeed items={[item()]} />), />Undo</);
});
