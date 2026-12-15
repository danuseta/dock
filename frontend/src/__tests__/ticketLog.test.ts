import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { dayOf, entriesOn, formatClock, formatTotal, logDays, logText, stageTimes, type TicketLogEntry } from '../lib/ticketLog';

const local = (day: number, hhmm: string) => {
  const [hours, minutes] = hhmm.split(':').map(Number);
  return new Date(2026, 11, day, hours, minutes).toISOString();
};
const entry = (day: number, hhmm: string, stage: string, text = stage, source = 'ledger'): TicketLogEntry => ({ at: local(day, hhmm), stage, text, source });

const day9 = [
  entry(9, '08:02', 'jira', 'Picked up by cron.'),
  entry(9, '08:10', 'plan'),
  entry(9, '08:14', 'code', 'T1 started', 'stream'),
  entry(9, '08:52', 'decide', 'D-3: CSV header'),
  entry(9, '09:05', 'review'),
  entry(9, '09:12', 'pr'),
  entry(9, '10:30', 'qa', 'Local QA: 7 of 7 passed.'),
];

test('time per stage runs from one line to the next; a decision keeps the stage it was made in', () => {
  const times = stageTimes(day9);
  assert.equal(formatTotal(times.total), '2h 28m');
  assert.deepEqual(times.stages.map((item) => [item.stage, formatClock(item.ms)]), [['jira', '0:08'], ['plan', '0:04'], ['code', '0:51'], ['review', '0:07'], ['pr', '1:18']]);
  assert.deepEqual(stageTimes([day9[0]]), { total: 0, stages: [] });
});

test('the days come newest first, and a day shows only its own lines', () => {
  const all = [...day9, entry(8, '17:00', 'code')];
  assert.deepEqual(logDays(all), [dayOf(local(9, '08:02')), dayOf(local(8, '17:00'))]);
  assert.equal(entriesOn(all, dayOf(local(8, '17:00'))).length, 1);
});

test('copy as text has the ticket, every line with its source, and the time per stage', () => {
  const text = logText({ key: 'QRD-1653', stage: 'pr' }, '2026-12-09', day9);
  assert.match(text, /^QRD-1653 · 2026-12-09 · stage PR · total 2h 28m/);
  assert.match(text, /08:14 {2}code {3}T1 started {2}\(stream\)/);
  assert.match(text, /Time per stage: jira 0:08, plan 0:04, code 0:51, review 0:07, PR 1:18$/);
});

test('Logs sits in the System group between Workspace and System Settings, with its route', () => {
  const layout = readFileSync(new URL('../components/AppLayout.tsx', import.meta.url), 'utf8');
  assert.match(layout, /path: '\/workspace'[^\n]*\r?\n\s*\{ path: '\/logs', label: 'Logs', icon: ScrollText, badge: 0, group: 'System' \},\r?\n\s*\{ path: '\/settings'/);
  const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  assert.match(app, /case '\/logs': return <LogsPage \/>;/);
  assert.match(app, /path === '\/logs'/);
});
