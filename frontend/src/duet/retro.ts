import type { DuetRetro, DuetRetroWeek } from './types';

export interface RetroRow { key: string; label: string; now: string; before: string; delta: string; worse: boolean | null }

const percent = (value: number | null) => (value === null ? '-' : `${Math.round(value * 100)}%`);
const signed = (value: number) => (value > 0 ? `+${value}` : String(value));

const count = (key: string, label: string, now: number, before: number, lowerIsBetter: boolean): RetroRow => ({
  key, label, now: String(now), before: String(before), delta: signed(now - before), worse: now === before ? null : lowerIsBetter ? now > before : now < before,
});

export function retroRows(retro: DuetRetro): RetroRow[] {
  const { current, previous } = retro;
  const week = (pick: (value: DuetRetroWeek) => number) => [pick(current), pick(previous)] as const;
  const use = [current.qaUtilisation, previous.qaUtilisation] as const;
  return [
    count('needYou', 'Needs you', ...week((value) => value.needYou), true),
    count('claims', 'Claims corrected', ...week((value) => value.claimsCorrected), true),
    count('messages', 'Your messages', ...week((value) => value.ownerMessages), true),
    {
      key: 'qa', label: 'QA slot use', now: percent(use[0]), before: percent(use[1]),
      delta: use[0] === null || use[1] === null ? '-' : `${signed(Math.round((use[0] - use[1]) * 100))} pts`,
      worse: use[0] === null || use[1] === null || use[0] === use[1] ? null : use[0] < use[1],
    },
    count('held', 'Held or refused ops', ...week((value) => value.held), true),
    count('failed', 'Failed ops', ...week((value) => value.failed), true),
    count('undone', 'Actions you undid', ...week((value) => value.undone), true),
    count('turns', 'Duet turns', ...week((value) => value.turns), true),
  ];
}
