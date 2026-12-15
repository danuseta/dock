import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_AGENDA_TEMPLATE, DEFAULT_DUET_DAILY, EMPTY_AGENDA, agendaDate, agendaFrom, buildAgenda, dailyDue, readDuetDaily, validateDuetDaily, type AgendaData } from '../integrations/duet-agenda';
import { decideStart, holdDecision, readStartDecisions, withStartDecisions } from '../integrations/duet-start';

const none: AgendaData = { due: [], myPrsWaiting: [], reviewsOwed: [], qaQueue: [], openDecisions: [], blockers: [] };
const wib = (iso: string) => new Date(`${iso}+07:00`);

describe('agenda', () => {
  it('fills the template, links every item and leaves out a line whose list is empty', () => {
    const agenda = buildAgenda(DEFAULT_AGENDA_TEMPLATE, { ...none, due: [{ label: 'QRD-1689', href: '/detail/QRD-1689' }], qaQueue: [{ label: 'QRD-1653 antre', href: '/qa-queue?key=QRD-1653' }, { label: 'QRD-1683 jalan', href: null }] }, '2026-12-09');
    assert.equal(agenda.empty, false);
    assert.equal(agenda.text, '## Agenda Rabu 9 Des\nDue hari ini: [QRD-1689](/detail/QRD-1689)\nQA: [QRD-1653 antre](/qa-queue?key=QRD-1653), QRD-1683 jalan');
    assert.deepEqual(agenda.lines.map((line) => line.text), ['## Agenda Rabu 9 Des', 'Due hari ini: QRD-1689', 'QA: QRD-1653 antre, QRD-1683 jalan']);
    assert.deepEqual(agenda.lines[2].items.map((item) => item.href), ['/qa-queue?key=QRD-1653', null]);
  });

  it('a day with nothing on it gets one line', () => {
    const agenda = buildAgenda(DEFAULT_AGENDA_TEMPLATE, none, '2026-12-12');
    assert.deepEqual([agenda.text, agenda.empty, agenda.lines.length], [EMPTY_AGENDA, true, 1]);
  });

  it('keeps plain lines and unknown placeholders of a custom template', () => {
    const agenda = buildAgenda('Halo {{name}}\nBlocker {{blockers}} dan {{due}}', { ...none, blockers: [{ label: 'QRD-1579 nunggu QRD-1500', href: '/detail/QRD-1579' }] }, '2026-12-09');
    assert.deepEqual(agenda.lines.map((line) => line.text), ['Halo {{name}}', 'Blocker QRD-1579 nunggu QRD-1500 dan ']);
  });

  it('builds the lists from what Duet reads', () => {
    const data = agendaFrom({
      date: '2026-12-09',
      board: {
        deadline: '2026-12-09T10:00:00.000Z',
        tickets: [
          { key: 'QRD-1689', title: 'a', status: 'In Progress', labels: [], waitsOn: [], waitKeys: [], teammate: false, since: null, reviewWait: null },
          { key: 'QRD-1694', title: 'b', status: 'PR Review', labels: [], waitsOn: [], waitKeys: [], teammate: false, since: null, reviewWait: { prs: ['https://github.com/o/ms-client-dashboard-frontend/pull/9'], since: null } },
          { key: 'QRD-1579', title: 'c', status: 'To Do', labels: [], waitsOn: ['QRD-1500'], waitKeys: ['QRD-1500'], teammate: true, since: null, reviewWait: null },
          { key: 'QRD-1600', title: 'd', status: 'UAT CHECK', labels: [], waitsOn: [], waitKeys: [], teammate: false, since: null, reviewWait: null },
        ],
      },
      threads: [{ kind: 'pr', state: 'YOURS_IN_PROGRESS', title: 'PR', url: 'https://discord.com/x', tickets: ['QRD-1730'] }, { kind: 'pr', state: 'NOT_YOURS', title: 'x', url: 'u', tickets: [] }],
      qaJobs: [{ ticketKey: 'QRD-1653', state: 'queued' }],
      guesses: [{ key: 'QRD-1672', count: 2 }],
    });
    assert.deepEqual(data.due.map((item) => item.label), ['QRD-1689', 'QRD-1694']);
    assert.deepEqual(data.myPrsWaiting, [{ label: 'PR FE 1694', href: 'https://github.com/o/ms-client-dashboard-frontend/pull/9' }]);
    assert.deepEqual(data.reviewsOwed, [{ label: 'QRD-1730', href: 'https://discord.com/x' }]);
    assert.deepEqual(data.qaQueue, [{ label: 'QRD-1653 antre', href: '/qa-queue?key=QRD-1653' }]);
    assert.deepEqual(data.openDecisions, [{ label: 'QRD-1672 (2 GUESS)', href: '/decisions' }]);
    assert.deepEqual(data.blockers, [{ label: 'QRD-1579 nunggu QRD-1500', href: '/detail/QRD-1579' }]);
    assert.deepEqual(agendaFrom({ date: '2026-12-08', board: { deadline: '2026-12-09T10:00:00.000Z', tickets: [] }, threads: [], qaJobs: [], guesses: [] }).due, [], 'nothing is due before the sprint ends');
    assert.equal(agendaDate('2026-12-14'), 'Senin 14 Des');
  });
});

describe('daily session schedule', () => {
  it('opens on a work day once the start hour came, once a day', () => {
    assert.equal(dailyDue(DEFAULT_DUET_DAILY, wib('2026-12-09T09:00:00'), '2026-12-08'), true);
    assert.equal(dailyDue(DEFAULT_DUET_DAILY, wib('2026-12-09T08:59:00'), '2026-12-08'), false, 'before the start hour');
    assert.equal(dailyDue(DEFAULT_DUET_DAILY, wib('2026-12-09T13:20:00'), '2026-12-08'), true, 'the workspace booted after the start hour');
    assert.equal(dailyDue(DEFAULT_DUET_DAILY, wib('2026-12-09T13:20:00'), '2026-12-09'), false, 'not twice a day');
    assert.equal(dailyDue(DEFAULT_DUET_DAILY, wib('2026-12-12T09:30:00'), '2026-12-11'), false, 'Saturday is not a work day');
    assert.equal(dailyDue({ ...DEFAULT_DUET_DAILY, workDays: [6] }, wib('2026-12-12T09:30:00'), null), true);
    assert.equal(dailyDue({ ...DEFAULT_DUET_DAILY, enabled: false }, wib('2026-12-09T10:00:00'), null), false);
    assert.equal(dailyDue({ ...DEFAULT_DUET_DAILY, startHour: 7 }, wib('2026-12-09T07:00:00'), null), true);
  });

  it('reads saved settings over the defaults and refuses wrong values', () => {
    assert.deepEqual(readDuetDaily(null), DEFAULT_DUET_DAILY);
    assert.deepEqual(readDuetDaily('{"startHour":8,"workDays":[1,2,3,4,5,6],"showOnHome":false}'), { ...DEFAULT_DUET_DAILY, startHour: 8, workDays: [1, 2, 3, 4, 5, 6], showOnHome: false });
    assert.deepEqual(readDuetDaily('{"startHour":30,"template":""}'), DEFAULT_DUET_DAILY);
    assert.deepEqual(validateDuetDaily({ ...DEFAULT_DUET_DAILY, template: ' x ' }), { ...DEFAULT_DUET_DAILY, template: 'x' });
    assert.throws(() => validateDuetDaily({ ...DEFAULT_DUET_DAILY, workDays: [] }), /workDays/);
    assert.throws(() => validateDuetDaily({ ...DEFAULT_DUET_DAILY, startHour: 23 }), /startHour/);
    assert.throws(() => validateDuetDaily({ ...DEFAULT_DUET_DAILY, template: '  ' }), /template/);
  });
});

describe('Can it start?', () => {
  const at = '2026-12-09T01:00:00.000Z';
  it('answers yes, stacked or hold with a reason', () => {
    assert.equal(decideStart('QRD-1', { waitsOn: null, stackedOn: null, how: null }, at).answer, 'yes');
    const stacked = decideStart('QRD-1690', { waitsOn: null, stackedOn: 'QRD-1681', how: null }, at);
    assert.deepEqual([stacked.answer, stacked.dependsOn], ['stacked', 'QRD-1681']);
    assert.match(stacked.reason, /stack di branch PR QRD-1681/);
    assert.deepEqual([decideStart('QRD-2', { waitsOn: 'QRD-9', stackedOn: null, how: null }, at).answer, decideStart('QRD-2', { waitsOn: 'QRD-9', stackedOn: null, how: 'against the fixtures it names' }, at).answer], ['hold', 'yes']);
    const board = decideStart('QRD-3', { waitsOn: null, stackedOn: null, how: null }, at, ['QRD-7']);
    assert.deepEqual([board.answer, board.dependsOn], ['hold', 'QRD-7'], 'a Jira blocker the cron does not know still holds');
  });

  it('changes the cron state only for decided tickets', () => {
    const state = { blocked: new Set(['QRD-2', 'QRD-5']), stacked: new Map([['QRD-3', 'QRD-8']]), waitsOn: new Map([['QRD-2', 'QRD-9'], ['QRD-5', 'QRD-6']]) };
    const decisions = new Map([
      ['QRD-1', holdDecision('QRD-1', null, at)],
      ['QRD-2', decideStart('QRD-2', { waitsOn: null, stackedOn: 'QRD-9', how: null }, at)],
      ['QRD-3', decideStart('QRD-3', { waitsOn: null, stackedOn: null, how: null }, at)],
    ]);
    const next = withStartDecisions(state, decisions);
    assert.deepEqual([...next.blocked].sort(), ['QRD-1', 'QRD-5']);
    assert.deepEqual([...next.stacked], [['QRD-2', 'QRD-9']]);
    assert.deepEqual(next.waitsOn.get('QRD-1'), 'Duet');
    assert.deepEqual(next.waitsOn.get('QRD-5'), 'QRD-6');
    assert.equal(withStartDecisions(state, new Map()), state);
  });

  it('reads only well-formed stored decisions', () => {
    const read = readStartDecisions([{ ticketKey: 'QRD-1', answer: 'hold', reason: 'r', dependsOn: null, by: 'developer', at }, { ticketKey: 'QRD-2', answer: 'maybe' }, 'x']);
    assert.deepEqual([...read.keys()], ['QRD-1']);
    assert.equal(read.get('QRD-1')?.by, 'developer');
    assert.equal(readStartDecisions(null).size, 0);
  });
});
