import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Transform, type Readable, type TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { defaultBlackboardRoot } from './blackboard';

export const SPRINT_FILE_MAX_BYTES = 50 * 1024 * 1024;
export const SPRINT_FILES_MAX = 60;
const READABLE = /\.(html?|md|markdown|txt|json|csv|ya?ml)$/i;
const TEMP = /^\.upload-/;

export class SprintFileRefusal extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export interface SprintFile { name: string; size: number; modifiedAt: string; readable: boolean; path: string }

export const sprintFolder = (sprint: string): string => {
  const name = sprint.trim();
  const number = /sprint\s*#?\s*(\d+)/i.exec(name)?.[1];
  const slug = number ? `sprint-${number}` : name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  if (!slug) throw new SprintFileRefusal(400, 'A sprint name is required');
  return slug;
};

export function sprintFileName(raw: string): string {
  const base = path.basename(String(raw ?? '').replace(/\\/g, '/')).normalize('NFC');
  const clean = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').replace(/\s+/g, ' ').trim().slice(0, 140);
  if (!clean || clean === '.' || clean === '..' || clean.startsWith('.')) throw new SprintFileRefusal(400, 'The file needs a name');
  return clean;
}

export const readableSprintFile = (name: string) => READABLE.test(name);

class SizeGate extends Transform {
  size = 0;
  constructor(private readonly limit: number) { super(); }
  _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback) {
    this.size += chunk.length;
    if (this.size > this.limit) done(new SprintFileRefusal(413, 'The file is larger than 50 MB'));
    else done(null, chunk);
  }
}

export class SprintFilesService {
  constructor(private readonly root: () => string = defaultBlackboardRoot) {}

  dir(sprint: string): string {
    return path.join(this.root(), sprintFolder(sprint), 'sources');
  }

  private file(sprint: string, name: string): string {
    return path.join(this.dir(sprint), sprintFileName(name));
  }

  async list(sprint: string): Promise<SprintFile[]> {
    const dir = this.dir(sprint);
    const names = await readdir(dir).catch(() => [] as string[]);
    const rows = await Promise.all(names.filter((name) => !TEMP.test(name) && !name.startsWith('.')).map(async (name) => {
      const info = await stat(path.join(dir, name)).catch(() => null);
      return info?.isFile() ? { name, size: info.size, modifiedAt: info.mtime.toISOString(), readable: readableSprintFile(name), path: path.join(dir, name) } : null;
    }));
    return rows.filter((row): row is SprintFile => !!row).sort((a, b) => a.name.localeCompare(b.name));
  }

  async receive(sprint: string, rawName: string, body: Readable, declared: number | null): Promise<SprintFile> {
    const name = sprintFileName(rawName);
    if (declared !== null && declared > SPRINT_FILE_MAX_BYTES) throw new SprintFileRefusal(413, 'The file is larger than 50 MB');
    const dir = this.dir(sprint);
    await mkdir(dir, { recursive: true });
    if ((await this.list(sprint)).length >= SPRINT_FILES_MAX) throw new SprintFileRefusal(409, `A sprint keeps at most ${SPRINT_FILES_MAX} files. Remove some first.`);
    const temp = path.join(dir, `.upload-${randomUUID()}`);
    const gate = new SizeGate(SPRINT_FILE_MAX_BYTES);
    try {
      await pipeline(body, gate, createWriteStream(temp, { flags: 'wx' }));
      if (gate.size === 0) throw new SprintFileRefusal(400, 'The file is empty');
      const target = await this.freeName(dir, name);
      await rename(temp, path.join(dir, target));
      const info = await stat(path.join(dir, target));
      return { name: target, size: info.size, modifiedAt: info.mtime.toISOString(), readable: readableSprintFile(target), path: path.join(dir, target) };
    } finally {
      await rm(temp, { force: true }).catch(() => undefined);
    }
  }

  private async freeName(dir: string, name: string): Promise<string> {
    const ext = path.extname(name);
    const stem = name.slice(0, name.length - ext.length);
    for (let n = 0; n < 1000; n += 1) {
      const candidate = n ? `${stem} (${n})${ext}` : name;
      if (!(await stat(path.join(dir, candidate)).catch(() => null))) return candidate;
    }
    throw new SprintFileRefusal(409, 'Too many files with this name');
  }

  async find(sprint: string, name: string): Promise<SprintFile | null> {
    const target = sprintFileName(name);
    return (await this.list(sprint)).find((file) => file.name === target) ?? null;
  }

  async remove(sprint: string, name: string): Promise<boolean> {
    const found = await this.find(sprint, name);
    if (!found) return false;
    await rm(found.path, { force: true });
    return true;
  }

  async text(sprint: string, name: string): Promise<string | null> {
    const found = await this.find(sprint, name);
    if (!found || !found.readable) return null;
    return readFile(this.file(sprint, found.name), 'utf8');
  }
}

export const sprintFilesService = new SprintFilesService();
