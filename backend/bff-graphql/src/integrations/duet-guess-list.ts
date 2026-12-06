/** A build of the developer with the guessed decisions that still wait on an answer. */
export interface PendingGuesses { key: string; stage: string | null; decisions: Array<{ n: number; text: string }>; acFile: string | null }

export const MAX_GUESS_LINES = 25;
const MAX_TEXT = 220;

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
