import fs from 'node:fs';
import { framed } from './duet-mcp';
import { maskSecrets } from './duet-senders';

export const SHELL_FORMS = [
  'git -C <worktree> fetch origin',
  'git -C <worktree> merge --ff-only',
  'kill qa-runner <KEY>',
  'sqlite jobs|events <KEY>',
  'gh pr view <number> <owner/repo>',
] as const;

export type SqliteName = 'jobs' | 'events';

export interface ShellDeps {
  worktrees(): Promise<string[]>;
  repos(): Promise<string[]>;
  myKeys(): Promise<Set<string>>;
  stopRunner(key: string): Promise<boolean> | boolean;
  exec(file: 'git' | 'gh', args: string[]): Promise<string>;
  query(name: SqliteName, key: string): Promise<unknown[]>;
  hooksDir(): string;
  taskLive(worktree: string): Promise<boolean>;
}

export type ShellCheck =
  | { ok: true; file: 'git' | 'gh'; args: string[] }
  | { ok: true; merge: string }
  | { ok: true; kill: string }
  | { ok: true; query: SqliteName; key: string }
  | { ok: false; error: string };

const MAX_CMD = 1200;
const MAX_OUT = 3000;
const KEY = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,100}$/;
const UPSTREAM_PREFIX = 'refs/remotes/origin/';
const NUMBER = /^\d{1,7}$/;
const norm = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '');
const bad = (error: string): ShellCheck => ({ ok: false, error });

const PASSTHROUGH = (name: string, platform: NodeJS.Platform) => ['GIT_ASKPASS', 'SSH_AUTH_SOCK', 'GIT_SSH_COMMAND'].includes(name)
  || (/^CODER_/.test(name) && !/TOKEN|SECRET/i.test(name))
  || (platform === 'win32' && ['LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP'].includes(name));

export const isFile = (file: string) => {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

export function shellEnv(source: NodeJS.ProcessEnv, platform: NodeJS.Platform, token?: string): Record<string, string> {
  return {
    PATH: source.PATH ?? source.Path ?? '',
    HOME: source.HOME ?? source.USERPROFILE ?? '',
    GIT_TERMINAL_PROMPT: '0',
    GIT_LFS_SKIP_SMUDGE: '1',
    ...(platform === 'win32' ? { USERPROFILE: source.USERPROFILE ?? '', SystemRoot: source.SystemRoot ?? '' } : { GIT_CONFIG_NOSYSTEM: '1' }),
    ...Object.fromEntries(Object.entries(source).filter(([name, value]) => typeof value === 'string' && PASSTHROUGH(name, platform)) as Array<[string, string]>),
    ...(token ? { GH_TOKEN: token } : {}),
  };
}

export function findBinary(name: string, pathVar: string, platform: NodeJS.Platform, exists: (file: string) => boolean): string | null {
  const names = platform === 'win32' ? [`${name}.exe`, `${name}.cmd`] : [name];
  for (const dir of pathVar.split(platform === 'win32' ? ';' : ':')) {
    if (!dir) continue;
    for (const file of names) {
      const full = `${dir.replace(/[\\/]+$/, '')}${platform === 'win32' ? '\\' : '/'}${file}`;
      if (exists(full)) return full;
    }
  }
  return null;
}

export const gitArgs = (hooksDir: string, args: string[]) => [
  '-c', `core.hooksPath=${hooksDir}`,
  '-c', 'core.fsmonitor=false',
  '-c', 'gc.auto=0',
  '-c', 'maintenance.auto=false',
  '-c', 'submodule.recurse=false',
  '-c', 'fetch.recurseSubmodules=false',
  '-c', 'protocol.allow=never',
  '-c', 'protocol.https.allow=always',
  '-c', 'protocol.ssh.allow=always',
  ...args,
];

export async function checkShell(cmd: unknown, deps: Pick<ShellDeps, 'worktrees' | 'repos' | 'myKeys' | 'hooksDir'>): Promise<ShellCheck> {
  if (typeof cmd !== 'string' || !cmd.trim()) return bad('shell needs a cmd');
  if (cmd.length > MAX_CMD || /[\u0000-\u001f\u007f]/.test(cmd)) return bad('the cmd is too long or holds control characters');
  const tokens = cmd.trim().split(/\s+/);
  const [head, ...rest] = tokens;
  if (head === 'git') {
    if (rest[0] !== '-C' || rest.length < 4) return bad(`git runs only as: ${SHELL_FORMS[0]} or ${SHELL_FORMS[1]}`);
    const wanted = norm(rest[1]);
    const worktree = (await deps.worktrees()).find((path) => norm(path) === wanted);
    if (!worktree) return bad('git runs only in a worktree of one of your tickets');
    if (rest.length === 4 && rest[2] === 'fetch' && rest[3] === 'origin') return { ok: true, file: 'git', args: gitArgs(deps.hooksDir(), ['-C', worktree, 'fetch', 'origin']) };
    if (rest.length === 4 && rest[2] === 'merge' && rest[3] === '--ff-only') return { ok: true, merge: worktree };
    return bad(`git runs only as: ${SHELL_FORMS[0]} or ${SHELL_FORMS[1]}`);
  }
  if (head === 'kill') {
    const key = (rest[1] ?? '').toUpperCase();
    if (rest.length !== 2 || rest[0] !== 'qa-runner' || !KEY.test(key)) return bad(`kill runs only as: ${SHELL_FORMS[2]}`);
    if (!(await deps.myKeys()).has(key)) return bad(`${key} is not one of your tickets`);
    return { ok: true, kill: key };
  }
  if (head === 'sqlite') {
    const key = (rest[1] ?? '').toUpperCase();
    if (rest.length !== 2 || (rest[0] !== 'jobs' && rest[0] !== 'events') || !KEY.test(key)) return bad(`sqlite runs only as: ${SHELL_FORMS[3]}`);
    if (!(await deps.myKeys()).has(key)) return bad(`${key} is not one of your tickets`);
    return { ok: true, query: rest[0], key };
  }
  if (head === 'gh') {
    if (rest.length !== 4 || rest[0] !== 'pr' || rest[1] !== 'view' || !NUMBER.test(rest[2])) return bad(`gh runs only as: ${SHELL_FORMS[4]}`);
    const repo = (await deps.repos()).find((name) => name.toLowerCase() === rest[3].toLowerCase());
    if (!repo) return bad('gh pr view runs only for the repositories set in Settings');
    return { ok: true, file: 'gh', args: ['pr', 'view', rest[2], '--repo', repo, '--json', 'number,title,state,isDraft,mergeable,mergeStateStatus,reviewDecision,headRefName,baseRefName,statusCheckRollup,url'] };
  }
  return bad(`${String(head).slice(0, 40)} is not on the shell allowlist`);
}

export async function runShell(cmd: unknown, deps: ShellDeps): Promise<{ ok: boolean; text: string }> {
  try {
    const checked = await checkShell(cmd, deps);
    if (!checked.ok) return { ok: false, text: checked.error };
    if ('kill' in checked) {
      const stopped = await deps.stopRunner(checked.kill);
      return { ok: stopped, text: stopped ? `stopped the QA runner of ${checked.kill}` : `no verified QA runner of ${checked.kill} is running` };
    }
    if ('query' in checked) return { ok: true, text: framed(maskSecrets(JSON.stringify(await deps.query(checked.query, checked.key))).slice(0, MAX_OUT)) };
    if ('merge' in checked) {
      if (await deps.taskLive(checked.merge)) return { ok: false, text: 'the Task session of this ticket is live: wait for its turn to finish before merging' };
      const upstream = (await deps.exec('git', gitArgs(deps.hooksDir(), ['-C', checked.merge, 'rev-parse', '--symbolic-full-name', '@{upstream}']))).trim();
      if (!upstream.startsWith(UPSTREAM_PREFIX) || !BRANCH.test(upstream.slice(UPSTREAM_PREFIX.length)) || /\.\.|\/\/|\.lock$|[./]$|@\{/.test(upstream.slice(UPSTREAM_PREFIX.length))) return { ok: false, text: 'the worktree branch has no origin upstream to fast-forward to' };
      const out = await deps.exec('git', gitArgs(deps.hooksDir(), ['-C', checked.merge, 'merge', '--ff-only', '--end-of-options', upstream]));
      return { ok: true, text: framed(maskSecrets(out).slice(0, MAX_OUT)) || 'no output' };
    }
    const out = await deps.exec(checked.file, checked.args);
    return { ok: true, text: framed(maskSecrets(out).slice(0, MAX_OUT)) || 'no output' };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'failed';
    return { ok: false, text: framed(maskSecrets(message).slice(0, 500)) };
  }
}
