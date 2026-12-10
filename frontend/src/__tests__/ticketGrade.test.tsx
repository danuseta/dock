import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { TicketGradeCard } from '../components/ticket/TicketGrade';
import { ticketReadiness } from '../lib/ticketDetail';
import { GRADE_HELD_TEXT, gradeCronLine, gradeLabel, type TicketGradeView } from '../lib/ticketGrade';

const needsFixes: TicketGradeView = {
  key: 'QRD-1702', ready: false, gradedAt: '2026-12-09T01:10:00.000Z', startAnyway: false, held: true,
  items: [
    { id: 'title', ok: true, text: 'Title ok' },
    { id: 'ux', ok: false, text: 'UX flow (FE ticket) missing' },
  ],
  relevance: { checked: true, lines: [
    { n: 1, text: 'Filter by tag in the contact list', fits: true, reason: null },
    { n: 2, text: 'Export CSV to email', fits: false, reason: 'Not in the title or the user story' },
  ] },
};
const ready = ticketReadiness({ key: 'QRD-1702', title: '[FE] Contact list', acceptanceCriteria: '- Filter by tag', figmaUrl: null, summary: null });

test('grade label and cron line: held, lifted by Start anyway, ready', () => {
  assert.deepEqual([gradeLabel(needsFixes), gradeCronLine(needsFixes)], ['Needs fixes', GRADE_HELD_TEXT]);
  assert.equal(gradeCronLine({ ready: false, held: false, startAnyway: true }), 'Hold lifted by Start anyway');
  assert.deepEqual([gradeLabel({ ready: true }), gradeCronLine({ ready: true, held: false, startAnyway: false })], ['Ready', 'Not held by the grade']);
});

test('the Ticket grade box shows the grade, the missing items, the AC lines that do not fit, Grade again and the readiness checks', () => {
  const html = renderToStaticMarkup(<TicketGradeCard grade={needsFixes} ready={ready} startOpen onGradeAgain={() => undefined} onNavigate={() => undefined} />);
  assert.match(html, /Ticket grade/);
  assert.match(html, />Needs fixes</);
  assert.match(html, /Cron does not start this ticket until it is graded ready or you start it/);
  assert.match(html, /UX flow \(FE ticket\) missing/);
  assert.match(html, /Export CSV to email.*Not in the title or the user story.*does not fit/s);
  assert.match(html, /Grade again/);
  assert.match(html, new RegExp(`${ready.done} of ${ready.total}`));
  assert.match(html, /Undecided references to other tickets|AC names no other ticket/, 'the readiness rows stay inside');
  assert.doesNotMatch(html, /ticket creator|Draft to/i, 'DOCK drafts no message to the ticket creator');
});

test('relevance not checked is said, a monitoring DOCK has no Grade again, and no grade yet shows Grading', () => {
  const unchecked = renderToStaticMarkup(<TicketGradeCard grade={{ ...needsFixes, ready: true, held: false, relevance: { checked: false, lines: [] } }} ready={null} startOpen onNavigate={() => undefined} />);
  assert.match(unchecked, /Not checked: Claude was not available/);
  assert.doesNotMatch(unchecked, /Grade again|Cron does not start/);
  assert.match(renderToStaticMarkup(<TicketGradeCard grade={null} loading ready={null} startOpen onNavigate={() => undefined} />), /Grading\.\.\./);
});

test('the ticket detail swaps the Ready to start box for the Ticket grade box and offers Start anyway while held', () => {
  const detail = readFileSync(fileURLToPath(new URL('../pages/TicketDetailPage.tsx', import.meta.url)), 'utf8');
  assert.match(detail, /<TicketGradeCard grade=\{grade\}/);
  assert.match(detail, /<Property label="Grade">/);
  assert.match(detail, /<Property label="Cron">/);
  assert.match(detail, /grade\?\.held && !monitoring && \(/);
  assert.match(detail, /Lifts the cron hold for this ticket only\./);
});
