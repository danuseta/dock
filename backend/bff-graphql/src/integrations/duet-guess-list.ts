import type { TicketStateStore } from './duet-dossier';

/** A build of the developer with the guessed decisions that still wait on an answer. */
export interface PendingGuesses { key: string; stage: string | null; decisions: Array<{ n: number; text: string }>; acFile: string | null }

export const MAX_GUESS_LINES = 12;
const MAX_TEXT = 160;

const shorten = (text: string) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= MAX_TEXT ? flat : `${flat.slice(0, MAX_TEXT - 1).trimEnd()}…`;
};

/**
 * The GUESS lines Duet answers itself: builds at the pull request stage first, then the rest, each ticket with the file
 * that holds its Jira AC text. Cut at `max` lines; the rest comes on a later wake.
 */
export function guessLines(pending: PendingGuesses[], max = MAX_GUESS_LINES): string[] {
  const ordered = [...pending].filter((item) => item.decisions.length)
    .sort((a, b) => Number(b.stage === 'pr') - Number(a.stage === 'pr') || a.decisions.length - b.decisions.length || a.key.localeCompare(b.key));
  const lines: string[] = [];
  let left = ordered.reduce((sum, item) => sum + item.decisions.length, 0);
  for (const item of ordered) {
    if (lines.length >= max - 1) break;
    lines.push(`${item.key}: ${item.decisions.length} GUESS open; Jira AC text: ${item.acFile ?? 'not readable, use contract, epic, docs or code'}`);
    for (const decision of item.decisions) {
      if (lines.length >= max - 1) break;
      lines.push(`${item.key} D-${decision.n}: ${shorten(decision.text)}`);
      left -= 1;
    }
  }
  if (left > 0) lines.push(`${left} more GUESS come on a later wake`);
  return lines;
}

/** A GUESS line shown this many times without an answer goes to the developer's decisions and leaves the list. */
export const MAX_SHOWS = 2;
const LINE_ID = /^([A-Z][A-Z0-9]+-\d+) D-(\d+):/;

/** Leaves out the GUESS already handed to the developer ("KEY:n" ids). */
export function withoutAsked(pending: PendingGuesses[], asked: Set<string>): PendingGuesses[] {
  return pending.map((item) => ({ ...item, decisions: item.decisions.filter((decision) => !asked.has(`${item.key}:${decision.n}`)) })).filter((item) => item.decisions.length);
}

/** Counts how often each GUESS reached Duet in a wake, so a skipped one does not hold the list forever. */
export class GuessShows {
  private readonly shown = new Map<string, number>();
  ready: Promise<void> = Promise.resolve();

  constructor(private readonly state?: TicketStateStore, private readonly developer: () => string = () => '') {}

  async restore(): Promise<void> {
    for (const row of await this.state?.loadState(this.developer()).catch(() => []) ?? []) {
      if (row.kind === 'guess-show' && Number.isFinite(Number(row.value))) this.shown.set(row.ref, Math.max(this.shown.get(row.ref) ?? 0, Number(row.value)));
    }
  }

  async split(pending: PendingGuesses[]): Promise<{ keep: PendingGuesses[]; giveUp: Array<{ key: string; n: number }> }> {
    await this.ready;
    const giveUp: Array<{ key: string; n: number }> = [];
    const keep = pending.map((item) => ({
      ...item,
      decisions: item.decisions.filter((decision) => {
        if ((this.shown.get(`${item.key}:${decision.n}`) ?? 0) < MAX_SHOWS) return true;
        giveUp.push({ key: item.key, n: decision.n });
        return false;
      }),
    })).filter((item) => item.decisions.length);
    return { keep, giveUp };
  }

  async count(lines: string[]): Promise<void> {
    await this.ready;
    for (const line of lines) {
      const match = LINE_ID.exec(line);
      if (!match) continue;
      const ref = `${match[1]}:${match[2]}`;
      const next = (this.shown.get(ref) ?? 0) + 1;
      this.shown.set(ref, next);
      void this.state?.saveState(this.developer(), { ticketKey: match[1], kind: 'guess-show', ref, value: String(next) }).catch(() => undefined);
    }
  }

  /** Changes whenever a GUESS is answered, handed over or shown again, so each change wakes Duet once. */
  signature(pending: PendingGuesses[]): string {
    return pending.flatMap((item) => item.decisions.map((decision) => `${item.key}:${decision.n}:${this.shown.get(`${item.key}:${decision.n}`) ?? 0}`)).sort().join(',');
  }
}
