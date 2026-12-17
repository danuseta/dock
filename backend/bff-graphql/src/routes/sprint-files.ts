import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Router, type Request, type Response } from 'express';
import { sessionManager, shouldRequirePin } from '../auth/session';
import { SprintFileRefusal, sprintFilesService, type SprintFilesService } from '../integrations/sprint-files';
import { StorageService } from '../storage/service';

export interface SprintFilesRouterOptions {
  service?: SprintFilesService;
  authorize?: (request: Request) => Promise<boolean>;
}

const queryText = (value: unknown) => (typeof value === 'string' ? value : '');

function refuse(response: Response, status: number, message: string) {
  if (response.headersSent) return;
  response.status(status).set('connection', 'close').json({ error: message });
}

const view = ({ name, size, modifiedAt, readable, path }: { name: string; size: number; modifiedAt: string; readable: boolean; path: string }) => ({ name, size, modifiedAt, readable, path });

export function createSprintFilesRouter(options: SprintFilesRouterOptions = {}): Router {
  const service = options.service ?? sprintFilesService;
  const storage = options.authorize ? null : new StorageService();
  const authorize = options.authorize ?? (async (request: Request) => (
    !shouldRequirePin(request, await (storage as StorageService).hasMasterPin()) || sessionManager.isAuthenticated(request)
  ));
  const router = Router();
  const failed = (response: Response, error: unknown, what: string) => {
    if (error instanceof SprintFileRefusal) {
      refuse(response, error.status, error.message);
      return;
    }
    console.error(`[SprintFiles] ${what} failed:`, error instanceof Error ? error.message : 'unknown error');
    refuse(response, 500, `${what[0].toUpperCase()}${what.slice(1)} failed`);
  };

  router.use(async (request, response, next) => {
    try {
      if (!await authorize(request)) {
        refuse(response, 401, 'Unlock DOCK to continue');
        return;
      }
      if (request.method !== 'GET' && request.get('x-dock-upload') !== '1') {
        refuse(response, 403, 'Upload header missing');
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  });

  router.get('/', async (request, response) => {
    try {
      response.set('cache-control', 'no-store').json({ files: (await service.list(queryText(request.query.sprint))).map(view) });
    } catch (error) {
      failed(response, error, 'list');
    }
  });

  router.post('/', async (request, response) => {
    const declared = Number(request.get('content-length'));
    try {
      const file = await service.receive(queryText(request.query.sprint), queryText(request.query.name), request, request.get('content-length') !== undefined && Number.isFinite(declared) ? declared : null);
      response.status(200).set('cache-control', 'no-store').json(view(file));
    } catch (error) {
      if (request.destroyed || request.aborted) return;
      failed(response, error, 'upload');
    }
  });

  router.get('/file', async (request, response) => {
    try {
      const found = await service.find(queryText(request.query.sprint), queryText(request.query.name));
      if (!found) {
        response.status(404).json({ error: 'Unknown file' });
        return;
      }
      response.status(200).set({
        'content-type': 'application/octet-stream',
        'content-length': String(found.size),
        'x-content-type-options': 'nosniff',
        'cache-control': 'private, no-store',
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(found.name)}`,
      });
      await pipeline(createReadStream(found.path), response);
    } catch (error) {
      if (response.headersSent || response.destroyed) {
        response.destroy();
        return;
      }
      failed(response, error, 'download');
    }
  });

  router.delete('/file', async (request, response) => {
    try {
      if (!await service.remove(queryText(request.query.sprint), queryText(request.query.name))) {
        response.status(404).json({ error: 'Unknown file' });
        return;
      }
      response.status(200).json({ ok: true });
    } catch (error) {
      failed(response, error, 'delete');
    }
  });

  return router;
}
