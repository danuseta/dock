import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkShell, findBinary, isFile, runShell, shellEnv, type ShellDeps } from '../integrations/duet-ops';
import { parseDuetReply, validateOp } from '../integrations/duet-protocol';

const WT = '/home/coder/wt-1001-be';

function deps(over: Partial<ShellDeps> = {}) {
  const calls: Array<{ file: string; args: string[] }> = [];
  const killed: string[] = [];
  const value: ShellDeps = {
    worktrees: async () => [WT],
    repos: async () => ['acme/ms-be'],
    myKeys: async () => new Set(['QRD-1001']),
    stopRunner: (key) => { killed.push(key); return true; },
    exec: async (file, args) => { calls.push({ file, args }); return file === 'git' && args.includes('rev-parse') ? 'refs/remotes/origin/feat/QRD-1001-x\n' : 'ok output'; },
    query: async (name, key) => [{ name, key }],
    hooksDir: () => '/tmp/dock-nohooks',
    taskLive: async () => false,
    ...over,
  };
  return { value, calls, killed };
}

test('the allowlist runs exactly five forms through execFile arguments', async () => {
  const d = deps();
  const fetched = await checkShell(`git -C ${WT} fetch origin`, d.value);
  assert.ok(fetched.ok && 'args' in fetched && fetched.args.slice(-4).join(' ') === `-C ${WT} fetch origin` && fetched.args.includes('core.hooksPath=/tmp/dock-nohooks'));
  assert.deepEqual(await checkShell(`git -C ${WT} merge --ff-only`, d.value), { ok: true, merge: WT });
  assert.deepEqual(await checkShell('kill qa-runner qrd-1001', d.value), { ok: true, kill: 'QRD-1001' });
  assert.deepEqual(await checkShell('sqlite jobs qrd-1001', d.value), { ok: true, query: 'jobs', key: 'QRD-1001' });
  assert.deepEqual(await checkShell('sqlite events QRD-1001', d.value), { ok: true, query: 'events', key: 'QRD-1001' });
  const gh = await checkShell('gh pr view 1568 ACME/ms-be', d.value);
  assert.ok(gh.ok && 'args' in gh && gh.args.slice(0, 5).join(' ') === 'pr view 1568 --repo acme/ms-be');
});

test('the named sqlite query returns only its columns as JSON, free SQL is refused', async () => {
  const d = deps();
  const out = await runShell('sqlite jobs QRD-1001', d.value);
  assert.equal(out.ok, true);
  assert.match(out.text, /"name":"jobs"/);
  for (const cmd of ['sqlite3 -readonly dock SELECT 1', 'sqlite jobs QRD-1001 SELECT 1', 'sqlite settings QRD-1001', 'sqlite jobs']) {
    assert.equal((await checkShell(cmd, d.value)).ok, false, cmd);
  }
  assert.equal((await checkShell('sqlite jobs QRD-2002', d.value)).ok, false);
});

test('merge takes no ref, resolves the origin upstream and runs with the hardening flags', async () => {
  const d = deps();
  assert.equal((await checkShell(`git -C ${WT} merge --ff-only origin/main`, d.value)).ok, false);
  assert.equal((await runShell(`git -C ${WT} merge --ff-only`, d.value)).ok, true);
  assert.equal(d.calls.length, 2);
  const [revParse, merge] = d.calls;
  assert.deepEqual(revParse.args.slice(-5), ['-C', WT, 'rev-parse', '--symbolic-full-name', '@{upstream}']);
  assert.deepEqual(merge.args.slice(-6), ['-C', WT, 'merge', '--ff-only', '--end-of-options', 'refs/remotes/origin/feat/QRD-1001-x']);
  for (const call of d.calls) {
    for (const flag of ['core.hooksPath=/tmp/dock-nohooks', 'core.fsmonitor=false', 'gc.auto=0', 'maintenance.auto=false', 'submodule.recurse=false', 'fetch.recurseSubmodules=false', 'protocol.allow=never', 'protocol.https.allow=always', 'protocol.ssh.allow=always']) {
      assert.ok(call.args.includes(flag), flag);
    }
  }
  const other = deps({ exec: async () => 'upstream/main\n' });
  assert.equal((await runShell(`git -C ${WT} merge --ff-only`, other.value)).ok, false);
  assert.equal(other.calls.length, 0);
  const short = deps({ exec: async () => 'origin/main\n' });
  assert.equal((await runShell(`git -C ${WT} merge --ff-only`, short.value)).ok, false);
  assert.equal(short.calls.length, 0);
  const none = deps({ exec: async () => { throw new Error('fatal: no upstream configured'); } });
  assert.equal((await runShell(`git -C ${WT} merge --ff-only`, none.value)).ok, false);
});

test('merge is refused while the Task session of the ticket is live', async () => {
  const live = deps({ taskLive: async () => true });
  const out = await runShell(`git -C ${WT} merge --ff-only`, live.value);
  assert.equal(out.ok, false);
  assert.match(out.text, /Task session/);
  assert.equal(live.calls.length, 0);
});

test('a hooks directory that cannot be proven empty refuses the shell op', async () => {
  const refused = deps({ hooksDir: () => { throw new Error('the empty hooks directory is not empty'); } });
  const out = await runShell(`git -C ${WT} fetch origin`, refused.value);
  assert.equal(out.ok, false);
  assert.match(out.text, /not empty/);
  assert.equal(refused.calls.length, 0);
});

test('the child env is minimal: no DOCK secrets, GH_TOKEN only when given', () => {
  const source = { PATH: '/bin', HOME: '/home/x', ENCRYPTION_KEY: 'k', DATABASE_URL: 'd', GH_TOKEN: 'ghp_x' };
  const env = shellEnv(source, 'linux');
  assert.deepEqual(Object.keys(env).sort(), ['GIT_CONFIG_NOSYSTEM', 'GIT_LFS_SKIP_SMUDGE', 'GIT_TERMINAL_PROMPT', 'HOME', 'PATH']);
  assert.equal(env.ENCRYPTION_KEY, undefined);
  assert.equal(shellEnv(source, 'linux', 'tok').GH_TOKEN, 'tok');
  assert.ok('SystemRoot' in shellEnv({ ...source, SystemRoot: 'C:\\Windows' }, 'win32'));
});

test('the child env passes only the named auth and Coder variables', () => {
  const source = { PATH: '/bin', GIT_ASKPASS: '/a', SSH_AUTH_SOCK: '/s', GIT_SSH_COMMAND: 'ssh', CODER_URL: 'https://c', CODER_SESSION_TOKEN: 'x', CODER_AGENT_SECRET: 'y', LOCALAPPDATA: 'C:\\L', TEMP: 'C:\\T', ENCRYPTION_KEY: 'k' };
  const linux = shellEnv(source, 'linux');
  assert.equal(linux.GIT_ASKPASS, '/a');
  assert.equal(linux.SSH_AUTH_SOCK, '/s');
  assert.equal(linux.GIT_SSH_COMMAND, 'ssh');
  assert.equal(linux.CODER_URL, 'https://c');
  assert.equal(linux.GIT_CONFIG_NOSYSTEM, '1');
  for (const name of ['CODER_SESSION_TOKEN', 'CODER_AGENT_SECRET', 'LOCALAPPDATA', 'TEMP', 'ENCRYPTION_KEY']) assert.equal(name in linux, false, name);
  const win = shellEnv(source, 'win32');
  assert.equal(win.LOCALAPPDATA, 'C:\\L');
  assert.equal(win.TEMP, 'C:\\T');
  assert.equal('GIT_CONFIG_NOSYSTEM' in win, false);
  assert.equal('ENCRYPTION_KEY' in win, false);
});

test('binaries are found by absolute path on PATH', () => {
  const exists = (file: string) => file === '/usr/bin/git';
  assert.equal(findBinary('git', '/opt/bin:/usr/bin', 'linux', exists), '/usr/bin/git');
  assert.equal(findBinary('gh', '/opt/bin:/usr/bin', 'linux', exists), null);
});

test('anything off the allowlist is refused: other commands, other worktrees, -c, option injection, other tickets, other repos', async () => {
  const d = deps();
  const refused = async (cmd: unknown, why: RegExp) => {
    const out = await checkShell(cmd, d.value);
    assert.equal(out.ok, false, String(cmd));
    assert.match(out.ok ? '' : out.error, why, String(cmd));
  };
  await refused('rm -rf /', /not on the shell allowlist/);
  await refused('curl http://x', /not on the shell allowlist/);
  await refused('git -C /home/coder/wt-9999-be fetch origin', /worktree of one of your tickets/);
  await refused(`git -C ${WT} -c core.pager=evil fetch origin`, /git runs only as/);
  await refused(`git -c alias.x=evil -C ${WT} fetch origin`, /git runs only as/);
  await refused(`git -C ${WT} fetch --upload-pack=evil origin`, /git runs only as/);
  await refused(`git -C ${WT} fetch evil`, /git runs only as/);
  await refused(`git -C ${WT} merge --ff-only origin/main`, /git runs only as/);
  await refused(`git -C ${WT} merge --ff-only main`, /git runs only as/);
  await refused(`git -C ${WT} merge origin/main`, /git runs only as/);
  await refused(`git -C ${WT} push origin main`, /git runs only as/);
  await refused(`git -C ${WT} fetch origin; rm -rf /`, /git runs only as/);
  await refused('kill qa-runner QRD-2002', /not one of your tickets/);
  await refused('kill 1234', /kill runs only as/);
  await refused('kill -9 qa-runner QRD-1001', /kill runs only as/);
  await refused('sqlite3 -readonly dock SELECT 1', /not on the shell allowlist/);
  await refused('gh pr view 1 other/repo', /repositories set in Settings/);
  await refused('gh pr merge 1 acme/ms-be', /gh runs only as/);
  await refused('gh pr view 1 acme/ms-be --web', /gh runs only as/);
  await refused('', /needs a cmd/);
  await refused({ cmd: 'x' }, /needs a cmd/);
  await refused(`git -C ${WT} fetch origin\nrm -rf /`, /control characters/);
  assert.deepEqual(d.calls, []);
});

test('runShell frames and masks the output, kills only through the runner, and reports a failing command', async () => {
  const d = deps({ exec: async () => 'ghp_abcdefghijklmnopqrstuvwxyz0123 done' });
  const out = await runShell('gh pr view 7 acme/ms-be', d.value);
  assert.equal(out.ok, true);
  assert.ok(!out.text.includes('ghp_abc'));
  assert.match(out.text, /secret removed/);
  assert.deepEqual(await runShell('kill qa-runner QRD-1001', d.value), { ok: true, text: 'stopped the QA runner of QRD-1001' });
  assert.deepEqual(d.killed, ['QRD-1001']);
  const none = deps({ stopRunner: () => false });
  assert.equal((await runShell('kill qa-runner QRD-1001', none.value)).ok, false);
  const broken = deps({ exec: async () => { throw new Error('exit 1'); } });
  assert.equal((await runShell(`git -C ${WT} fetch origin`, broken.value)).ok, false);
  const refused = await runShell('ls', d.value);
  assert.deepEqual([refused.ok, d.calls.length], [false, 0]);
});

test('stop, clear-qa-labels, shell and qa first parse; a bad stop target is refused', () => {
  assert.deepEqual(validateOp({ type: 'stop', ticketKey: 'qrd-1001', what: 'qa' }), { ok: true, value: { type: 'stop', ticketKey: 'QRD-1001', what: 'qa' } });
  assert.equal(validateOp({ type: 'stop', ticketKey: 'QRD-1001', what: 'review' }).ok, false);
  assert.equal(validateOp({ type: 'stop', what: 'qa' }).ok, false);
  assert.deepEqual(validateOp({ type: 'clear-qa-labels', ticketKey: 'QRD-1001' }), { ok: true, value: { type: 'clear-qa-labels', ticketKey: 'QRD-1001' } });
  assert.deepEqual(validateOp({ type: 'shell', cmd: ' kill qa-runner QRD-1001 ' }), { ok: true, value: { type: 'shell', cmd: 'kill qa-runner QRD-1001' } });
  assert.equal(validateOp({ type: 'shell', cmd: '' }).ok, false);
  assert.deepEqual(validateOp({ type: 'qa', ticketKey: 'QRD-1001', first: true }), { ok: true, value: { type: 'qa', ticketKey: 'QRD-1001', prs: [], first: true } });
  assert.deepEqual(validateOp({ type: 'qa', ticketKey: 'QRD-1001' }), { ok: true, value: { type: 'qa', ticketKey: 'QRD-1001', prs: [] } });
  const parsed = parseDuetReply('```duet\n{"say":[{"text":"x","actions":[{"id":"a","label":"Stop","op":{"type":"stop","ticketKey":"QRD-1001","what":"qa"}}]}]}\n```');
  assert.ok(parsed.ok && parsed.reply.refused.some((line) => /put stop in "do"/.test(line)), 'a button cannot carry the op');
});

test('a directory named like the binary is skipped', () => {
  const win = process.platform === 'win32';
  const name = win ? 'git.exe' : 'git';
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dock-bin-test-'));
  try {
    const first = path.join(root, 'first');
    const second = path.join(root, 'second');
    fs.mkdirSync(path.join(first, name), { recursive: true });
    fs.mkdirSync(second);
    fs.writeFileSync(path.join(second, name), '');
    assert.equal(isFile(path.join(first, name)), false);
    assert.equal(findBinary('git', `${first}${win ? ';' : ':'}${second}`, win ? 'win32' : 'linux', isFile), `${second}${win ? '\\' : '/'}${name}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
