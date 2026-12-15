import assert from 'node:assert/strict';
import test from 'node:test';
import { JiraClient, JiraRateLimitError, jiraAnswered, jiraPausedUntil, pauseOnRateLimit, resetJiraPause } from '../integrations/jira';

const credentials = { domain: 'example.invalid', email: 'a@example.invalid', apiToken: 't' };

test('a 429 pauses Jira calls at least a minute, longer when Retry-After asks; other statuses do not', () => {
  resetJiraPause();
  pauseOnRateLimit(500, undefined, 1_000);
  assert.equal(jiraPausedUntil(), 0);
  pauseOnRateLimit(429, '5', 1_000);
  assert.equal(jiraPausedUntil(), 61_000, 'a short Retry-After does not shorten the minute');
  resetJiraPause();
  pauseOnRateLimit(429, '300', 1_000);
  assert.equal(jiraPausedUntil(), 301_000);
  resetJiraPause();
});

test('each 429 after a pause ends doubles the next pause up to 15 minutes, and an answer from Jira starts over', () => {
  resetJiraPause();
  let now = 0;
  const pauses: number[] = [];
  for (let round = 0; round < 6; round += 1) {
    pauseOnRateLimit(429, '5', now);
    pauses.push(jiraPausedUntil() - now);
    now = jiraPausedUntil();
  }
  assert.deepEqual(pauses, [60_000, 120_000, 240_000, 480_000, 900_000, 900_000]);
  pauseOnRateLimit(429, undefined, now - 1);
  assert.equal(jiraPausedUntil(), now, 'a 429 still in flight during a pause does not stretch it');
  jiraAnswered();
  pauseOnRateLimit(429, undefined, now);
  assert.equal(jiraPausedUntil() - now, 60_000);
  resetJiraPause();
});

test('while paused, a Jira call fails at once with a 429 marked paused and sends nothing', async () => {
  resetJiraPause();
  pauseOnRateLimit(429, '60');
  const failure = await new JiraClient().getTicketDetails(credentials, 'QRD-1').then(() => null, (error: unknown) => error);
  assert.ok(failure instanceof JiraRateLimitError);
  assert.equal(failure.response.status, 429);
  assert.equal(failure.paused, true);
  resetJiraPause();
});
