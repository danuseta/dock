import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeScore, duetScore, type ScoreMetrics, type ScoreRows, type ScoreSource } from '../integrations/duet-score';

const rows = (patch: Partial<ScoreRows> = {}): ScoreRows => ({ grades: [], needYou: 0, ownerMessages: 0, claims: { total: 0, corrected: 0 }, qaJobs: [], statusMoves: [], turns: null, ...patch });
const at = (iso: string) => new Date(iso);

describe('Duet scorecard', () => {
  it('computes each metric from the rows of one WIB day', () => {
    const score = computeScore('2026-12-03', rows({
      grades: ['B', 'A', null, 'C'],
      needYou: 4,
      ownerMessages: 3,
      claims: { total: 5, corrected: 2 },
      qaJobs: [
        { startedAt: at('2026-12-03T01:00:00Z'), finishedAt: at('2026-12-03T02:00:00Z') },
        { startedAt: at('2026-12-03T01:30:00Z'), finishedAt: at('2026-12-03T02:30:00Z') },
        { startedAt: at('2026-12-02T10:00:00Z'), finishedAt: at('2026-12-02T23:00:00Z') },
      ],
      statusMoves: [
        { ticketKey: 'QRD-1001', target: 'UAT MERGED', finishedAt: at('2026-12-02T03:00:00Z') },
        { ticketKey: 'QRD-1001', target: 'UAT CHECK', finishedAt: at('2026-12-03T03:00:00Z') },
        { ticketKey: 'QRD-1002', target: 'UAT MERGED', finishedAt: at('2026-12-03T01:00:00Z') },
      ],
      turns: 40,
    }), at('2026-12-04T00:00:00Z'));
    assert.deepEqual(score, {
      date: '2026-12-03', judgeGrade: 'C', needYou: 4, claimsCorrected: 2, laptopInterventions: 3,
      qaUtilisation: Math.round(90 / 885 * 100) / 100, leadTimes: [{ state: 'UAT MERGED', hours: 24, count: 1 }], quotaUsed: 40,
    });
  });

  it('tells null for what the rows cannot say', () => {
    const score = computeScore('2026-12-03', rows(), at('2026-12-04T00:00:00Z'));
    assert.equal(score.judgeGrade, null);
    assert.equal(score.claimsCorrected, null);
    assert.equal(score.quotaUsed, null);
    assert.deepEqual(score.leadTimes, []);
  });

  it('keeps a day older than 48 hours once computed and recomputes the recent ones', async () => {
    const saved = new Map<string, ScoreMetrics>();
    let reads = 0;
    const source: ScoreSource = {
      rows: async () => { reads += 1; return rows({ needYou: reads }); },
      cached: async (date) => saved.get(date) ?? null,
      save: async (date, metrics) => { saved.set(date, metrics); },
    };
    const now = at('2026-12-03T05:00:00Z');
    const first = await duetScore(source, 4, now);
    assert.deepEqual(first.map((day) => day.date), ['2026-12-03', '2026-12-02', '2026-12-01', '2026-11-30']);
    assert.deepEqual([...saved.keys()].sort(), ['2026-11-30']);
    reads = 10;
    const second = await duetScore(source, 4, now);
    assert.deepEqual(second.map((day) => day.needYou), [11, 12, 13, first[3].needYou]);
  });
});
