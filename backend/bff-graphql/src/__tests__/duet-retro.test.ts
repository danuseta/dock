import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { changeLines, clearRetroMemo, duetRetro, holdReasons, memoRetro, reasonOf, type RetroAction, type RetroSource } from '../integrations/duet-retro';
import type { ScoreRows } from '../integrations/duet-score';

const NOW = new Date('2026-12-12T08:00:00Z');
const at = (date: string, hour = 5) => new Date(`${date}T${String(hour).padStart(2, '0')}:00:00Z`);

const rowsFor = (needYou: Record<string, number>, ownerMessages: Record<string, number>, corrected: Record<string, number> = {}) => async (date: string): Promise<ScoreRows> => ({
  grades: date === '2026-12-10' ? ['B'] : [],
  needYou: needYou[date] ?? 0,
  ownerMessages: ownerMessages[date] ?? 0,
  claims: { total: corrected[date] ? 4 : 0, corrected: corrected[date] ?? 0 },
  qaJobs: [],
  statusMoves: [],
  turns: 10,
});

const source = (actions: RetroAction[], rows = rowsFor({ '2026-12-12': 3, '2026-12-11': 2, '2026-12-05': 1 }, { '2026-12-12': 4, '2026-12-04': 1 }, { '2026-12-11': 2 })): RetroSource => ({
  score: { rows, cached: async () => null, save: async () => undefined },
  actions: async () => actions,
});

const held = (date: string, reason: string): RetroAction => ({ did: 'Queued merge QRD-1001', result: `held: ${reason}`, at: at(date) });

beforeEach(() => clearRetroMemo());

describe('weekly retro', () => {
  it('sums the last 7 days against the 7 before from seeded rows', async () => {
    const actions: RetroAction[] = [
      held('2026-12-12', 'impact QRD-2002 untested'), held('2026-12-11', 'impact QRD-3003 untested'), held('2026-12-10', 'impact QRD-4004 untested'),
      { did: 'Refused status QRD-1001', result: 'QRD-1001 is hands-off', at: at('2026-12-09') },
      { did: 'Failed: merge', result: 'failed: boom', at: at('2026-12-08') },
      { did: 'Undid task QRD-1001', result: 'stopped job j1', at: at('2026-12-07') },
      held('2026-12-03', 'old'),
    ];
    const retro = await duetRetro(source(actions), null, NOW);
    assert.equal(retro.weekStart, '2026-12-06');
    assert.deepEqual([retro.current.from, retro.current.to, retro.previous.from, retro.previous.to], ['2026-12-06', '2026-12-12', '2026-11-29', '2026-12-05']);
    assert.equal(retro.current.needYou, 5);
    assert.equal(retro.previous.needYou, 1);
    assert.equal(retro.current.claimsCorrected, 2);
    assert.equal(retro.current.ownerMessages, 4);
    assert.equal(retro.previous.ownerMessages, 1);
    assert.equal(retro.current.judgeGrade, 'B');
    assert.equal(retro.current.turns, 70);
    assert.equal(retro.current.held, 4);
    assert.equal(retro.previous.held, 1);
    assert.equal(retro.current.failed, 1);
    assert.equal(retro.current.undone, 1);
    assert.deepEqual(retro.holdReasons[0], { reason: 'impact # untested', count: 3 });
  });

  it('turns the numbers into at most 3 rule-based lines', async () => {
    const actions = [held('2026-12-12', 'impact QRD-2002 untested'), held('2026-12-11', 'impact QRD-3003 untested'), held('2026-12-10', 'impact QRD-4004 untested')];
    const retro = await duetRetro(source(actions), null, NOW);
    assert.equal(retro.changes.length, 3);
    assert.match(retro.changes[0], /"impact # untested" held 3 ops/);
    assert.match(retro.changes[1], /2 claims were corrected/);
    assert.match(retro.changes[2], /QA slot ran 0% of work hours/);
  });

  it('says nothing when nothing stands out', () => {
    const week = { from: 'a', to: 'b', needYou: 1, claimsCorrected: 0, ownerMessages: 1, qaUtilisation: 0.8, judgeGrade: null, turns: 0, held: 0, failed: 0, undone: 0 };
    assert.deepEqual(changeLines(week, { ...week, needYou: 2, ownerMessages: 2 }, []), []);
  });

  it('flags undone and failed counts and a rising needs-you', () => {
    const week = { from: 'a', to: 'b', needYou: 6, claimsCorrected: 0, ownerMessages: 0, qaUtilisation: 0.9, judgeGrade: null, turns: 0, held: 0, failed: 3, undone: 3 };
    const lines = changeLines(week, { ...week, needYou: 2, failed: 0, undone: 0 }, []);
    assert.equal(lines.length, 3);
    assert.match(lines[0], /rose from 2 to 6/);
    assert.match(lines[1], /undid 3 actions/);
    assert.match(lines[2], /3 ops failed/);
  });

  it('groups hold reasons with numbers and ticket keys folded', () => {
    assert.equal(reasonOf('held: Impact QRD-1234 needs 2 runs'), 'impact # needs # runs');
    const reasons = holdReasons([held('2026-12-12', 'a 1'), held('2026-12-11', 'a 2'), held('2026-12-10', 'b')], { from: '2026-12-06', to: '2026-12-12' });
    assert.deepEqual(reasons, [{ reason: 'a #', count: 2 }, { reason: 'b', count: 1 }]);
  });

  it('refuses a week that is out of reach of the scorecard', async () => {
    await assert.rejects(() => duetRetro(source([]), '2026-10-01', NOW), RangeError);
  });

  it('memoizes for 10 minutes', async () => {
    let built = 0;
    const produce = async () => { built += 1; return duetRetro(source([]), null, NOW); };
    await memoRetro('k', NOW, produce);
    await memoRetro('k', new Date(NOW.getTime() + 9 * 60_000), produce);
    assert.equal(built, 1);
    await memoRetro('k', new Date(NOW.getTime() + 11 * 60_000), produce);
    assert.equal(built, 2);
  });

  it('clears the memo when it grows past 50 keys', async () => {
    let built = 0;
    const produce = async () => { built += 1; return duetRetro(source([]), null, NOW); };
    for (let index = 0; index < 52; index += 1) await memoRetro(`size:${index}`, NOW, produce);
    const before = built;
    await memoRetro('size:0', NOW, produce);
    assert.equal(built, before + 1);
  });
});
