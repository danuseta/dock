import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { SprintFileRefusal, SprintFilesService, sprintFileName, sprintFolder } from '../integrations/sprint-files';

const body = (text: string) => Readable.from([Buffer.from(text)]);

test('sprint files land in the sprint folder, keep a clean name, never overwrite, and list readable text', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sprint-files-'));
  try {
    const service = new SprintFilesService(() => root);
    assert.equal(sprintFolder('QRD Sprint 30'), 'sprint-30');
    assert.equal(sprintFolder('Org Chat wave'), 'org-chat-wave');
    assert.equal(sprintFileName('../../etc/passwd'), 'passwd');
    assert.throws(() => sprintFileName('.env'), SprintFileRefusal);
    const first = await service.receive('QRD Sprint 30', 'timeline.html', body('<p>Lane D</p>'), null);
    const second = await service.receive('QRD Sprint 30', 'timeline.html', body('<p>v2</p>'), null);
    await service.receive('QRD Sprint 30', 'lanes.pdf', body('%PDF'), null);
    assert.equal(first.path, path.join(root, 'sprint-30', 'sources', 'timeline.html'));
    assert.equal(second.name, 'timeline (1).html');
    assert.deepEqual((await service.list('QRD Sprint 30')).map((file) => [file.name, file.readable]), [['lanes.pdf', false], ['timeline (1).html', true], ['timeline.html', true]]);
    assert.equal(await service.text('QRD Sprint 30', 'timeline.html'), '<p>Lane D</p>');
    assert.equal(await service.text('QRD Sprint 30', 'lanes.pdf'), null);
    await assert.rejects(service.receive('QRD Sprint 30', 'empty.txt', body(''), null), (error: unknown) => error instanceof SprintFileRefusal && error.status === 400);
    await assert.rejects(service.receive('QRD Sprint 30', 'big.zip', body('x'), 60 * 1024 * 1024), (error: unknown) => error instanceof SprintFileRefusal && error.status === 413);
    assert.equal(await service.remove('QRD Sprint 30', 'lanes.pdf'), true);
    assert.equal(await service.remove('QRD Sprint 30', 'lanes.pdf'), false);
    assert.deepEqual((await readdir(path.join(root, 'sprint-30', 'sources'))).sort(), ['timeline (1).html', 'timeline.html']);
    assert.deepEqual(await service.list('QRD Sprint 31'), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
