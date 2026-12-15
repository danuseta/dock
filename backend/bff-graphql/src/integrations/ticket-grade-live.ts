import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { JiraAPI } from '../datasources/JiraAPI';
import { StorageService } from '../storage/service';
import { GRADE_CACHE, TicketGrader, parseVerdicts, relevancePrompt, type RelevanceJudge } from './ticket-grade';

const run = promisify(execFile);
const storage = new StorageService();
const jira = new JiraAPI();
const JUDGE_TIMEOUT_MS = 90_000;

export const claudeRelevanceJudge: RelevanceJudge = async (input) => {
  const bin = process.env.DOCK_CLAUDE_BIN?.trim() || 'claude';
  try {
    const { stdout } = await run(bin, ['-p', relevancePrompt(input), '--model', 'haiku', '--output-format', 'text'], {
      timeout: JUDGE_TIMEOUT_MS, maxBuffer: 1 << 20, windowsHide: true,
    });
    return parseVerdicts(stdout, input.lines.length);
  } catch (error) {
    console.warn('[Ticket grade] AC relevance not checked:', error instanceof Error ? error.message.split('\n')[0] : 'unknown error');
    return null;
  }
};

export const ticketGrader = new TicketGrader({
  ticket: (key) => jira.getTicket(key),
  judge: claudeRelevanceJudge,
  cacheGet: (key) => storage.getCache(GRADE_CACHE, key),
  cacheSet: (key, value) => storage.upsertCache(GRADE_CACHE, key, value, 0),
  now: () => new Date(),
});
