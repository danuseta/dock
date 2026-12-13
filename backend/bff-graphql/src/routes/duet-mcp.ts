import express, { Router } from 'express';
import { PinRateLimiter } from '../auth/session';
import { type DuetMcp } from '../integrations/duet-mcp';
import { duetMcp, rememberToolsFetch } from '../integrations/duet-live';
import { OrchestratorService, orchestratorService } from '../integrations/orchestrator';
import { ingestAuth } from './orchestrator';

const BUDGET = 60;
const WINDOW_MS = 60_000;

export function createDuetMcpRouter(
  service: OrchestratorService = orchestratorService,
  limiter = new PinRateLimiter(10, 15 * 60 * 1000),
  mcp: Pick<DuetMcp, 'list' | 'call'> = duetMcp,
  now: () => number = Date.now,
): Router {
  const router = Router();
  const calls = new Map<string, number[]>();
  router.use(ingestAuth(service, limiter));
  router.get('/tools', async (_request, response) => {
    void rememberToolsFetch();
    response.json({ tools: await mcp.list() });
  });
  router.post('/call', express.json({ limit: '8kb' }), async (request, response) => {
    const machine = String(response.locals.machine ?? '');
    const recent = (calls.get(machine) ?? []).filter((at) => now() - at < WINDOW_MS);
    if (recent.length >= BUDGET) {
      response.status(429).json({ text: 'too many tool calls this minute', isError: true });
      return;
    }
    calls.set(machine, [...recent, now()]);
    const body = request.body && typeof request.body === 'object' ? request.body : {};
    response.json(await mcp.call(String(body.name ?? ''), body.arguments));
  });
  return router;
}
