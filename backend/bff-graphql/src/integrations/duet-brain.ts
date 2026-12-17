import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { statusScript } from './ledger-confirm';

const run = promisify(execFile);
const CHECK_MS = 5 * 60_000;
const STATUS_TIMEOUT_MS = 8_000;
const CALL_TIMEOUT_MS = 15_000;
const SAVE_TIMEOUT_MS = 18_000;
const MAX_BUFFER = 1 << 20;
const REMOTE_MODES = new Set(['remote', 'hybrid']);

export type BrainEnv = Record<string, string | undefined>;

export interface DuetBrainDeps {
  script(): string;
  exists(file: string): boolean;
  env(): BrainEnv;
  run(file: string, args: string[], options: { timeout: number; env: BrainEnv }): Promise<string>;
  python?: string;
  now?(): number;
}

export interface BrainNote { title: string; points: string[]; decision: string }

/** BRAIN_* values Claude Code sessions get from the settings env, under what this process already has. */
export function brainEnv(base: BrainEnv, settings: unknown): BrainEnv {
  const env: BrainEnv = {};
  const values = settings && typeof settings === 'object' && !Array.isArray(settings) ? (settings as Record<string, unknown>).env : null;
  if (values && typeof values === 'object' && !Array.isArray(values)) {
    for (const [key, value] of Object.entries(values)) if (key.startsWith('BRAIN_') && typeof value === 'string' && base[key] === undefined) env[key] = value;
  }
  return { ...base, ...env };
}

/** Brain counts as set up when its hooks are on and it points at a vault (BRAIN_ROOT) or a Brain server (remote or hybrid). */
export function brainConfigured(env: BrainEnv): boolean {
  if (env.BRAIN_HOOKS === 'off') return false;
  return REMOTE_MODES.has(String(env.BRAIN_MODE ?? '').trim().toLowerCase()) || Boolean(env.BRAIN_ROOT?.trim());
}

export class DuetBrain {
  private checked: { at: number; ok: boolean } | null = null;
  private pending: Promise<boolean> | null = null;

  constructor(private readonly deps: DuetBrainDeps) {}

  async available(): Promise<boolean> {
    const now = this.deps.now?.() ?? Date.now();
    if (this.checked && now - this.checked.at < CHECK_MS) return this.checked.ok;
    this.pending ??= this.check().catch(() => false).then((ok) => {
      this.checked = { at: this.deps.now?.() ?? Date.now(), ok };
      this.pending = null;
      return ok;
    });
    return this.pending;
  }

  retrieve(query: string): Promise<string> {
    return this.brain(['retrieve', '--max-files', '6', '--', query], CALL_TIMEOUT_MS);
  }

  search(query: string): Promise<string> {
    return this.brain(['search', '--limit', '20', '--', query], CALL_TIMEOUT_MS);
  }

  read(file: string): Promise<string> {
    return this.brain(['read', '--limit', '200', '--', file], CALL_TIMEOUT_MS);
  }

  save(note: BrainNote): Promise<string> {
    return this.brain([
      'save', '--project=qonflo', '--topic=duet', `--title=${note.title}`, '--context=Saved by Duet, the DOCK lead agent.',
      ...note.points.map((point) => `--point=${point}`), `--decision=${note.decision}`,
    ], SAVE_TIMEOUT_MS);
  }

  private async check(): Promise<boolean> {
    const script = this.deps.script();
    if (!this.deps.exists(script) || !brainConfigured(this.deps.env())) return false;
    await this.brain(['status'], STATUS_TIMEOUT_MS);
    return true;
  }

  private brain(args: string[], timeout: number): Promise<string> {
    const python = this.deps.python ?? (process.platform === 'win32' ? 'python' : 'python3');
    return this.deps.run(python, [this.deps.script(), ...args], { timeout, env: this.deps.env() });
  }
}

const claudeSettings = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(path.dirname(path.dirname(statusScript())), 'settings.json'), 'utf8')) as unknown;
  } catch {
    return null;
  }
};

export const duetBrain = new DuetBrain({
  script: () => path.join(path.dirname(statusScript()), 'brain.py'),
  exists: (file) => fs.existsSync(file),
  env: () => brainEnv(process.env, claudeSettings()),
  run: async (file, args, options) => (await run(file, args, { ...options, maxBuffer: MAX_BUFFER, windowsHide: true })).stdout,
});
