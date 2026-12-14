import assert from 'node:assert/strict';
import test from 'node:test';
import { JiraClient, JiraRateLimitError, jiraPausedUntil, pauseOnRateLimit, resetJiraPause } from '../integrations/jira';

const credentials = { domain: 'example.invalid', email: 'a@example.invalid', apiToken: 't' };

test('a 429 pauses Jira calls for Retry-After seconds, or a minute without it; other statuses do not', () => {
  resetJiraPause();
  pauseOnRateLimit(500, undefined, 1_000);
  assert.equal(jiraPausedUntil(), 0);
  pauseOnRateLimit(429, '30', 1_000);
  assert.equal(jiraPausedUntil(), 31_000);
  pauseOnRateLimit(429, undefined, 2_000);
  assert.equal(jiraPausedUntil(), 62_000);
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
