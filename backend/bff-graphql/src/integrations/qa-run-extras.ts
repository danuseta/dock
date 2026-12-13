import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MIN_TOUCH_FILES } from './duet-plan';

export interface QaHeal { tc: string; service: string; at: string | null; ok: boolean }
export interface QaPreflightCheck { id: string; state: string; detail: string }
export interface QaRunExtras {
  runId: string;
  state: string;
  partial: boolean;
  missingSpecs: string[];
  heals: QaHeal[];
  flaky: string[];
  healed: string[];
  failed: string[];
  tcs: Array<{ id: string; state: string }>;
  preflight: { ok: boolean; at: string | null; checks: QaPreflightCheck[] } | null;
  startedAt: string | null;
  commit: string | null;
  pid: number | null;
}

const RUN = /^\d{8}T\d{6}Z$/;
const KEY = /^[A-Z][A-Z0-9]+-\d+$/;
const INFRA_LINE = /ECONNREFUSED|ETIMEDOUT|net::ERR_|ERR_CONNECTION|(vite|dev server|backend|redis|mongo)[^\n]{0,40}(exited|crashed|died|not running|stopped|unreachable)|infra error/i;

export const qaRoot = () => process.env.QA_LOCAL_DIR || path.join(os.homedir(), 'qa-local');

const json = (file: string): unknown => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

const rec = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

export function newestRunId(key: string, root = qaRoot()): string | null {
  if (!KEY.test(key)) return null;
  try {
    return fs.readdirSync(path.join(root, 'runs', key)).filter((name) => RUN.test(name)).sort().pop() ?? null;
  } catch {
    return null;
  }
}

export function readRunExtras(key: string, runId: string, root = qaRoot()): QaRunExtras | null {
  if (!KEY.test(key) || !RUN.test(runId)) return null;
  const dir = path.join(root, 'runs', key, runId);
  const results = json(path.join(dir, 'results.json'));
  const raw = rec(results ?? json(path.join(dir, 'progress.json')));
  if (!Object.keys(raw).length) return null;
  const verdict = rec(raw.verdict);
  const pre = rec(raw.preflight);
  const tcs = (Array.isArray(raw.tcs) ? raw.tcs : []).map(rec);
  const missingSpecs = strings(raw.missingSpecs);
  const done = results !== null;
  const flat = (tc: Record<string, unknown>) => String(tc.qaStatus ?? tc.state ?? '').toLowerCase();
  return {
    runId,
    state: done ? 'done' : String(raw.state ?? ''),
    partial: raw.partial === true || verdict.partial === true,
    missingSpecs,
    heals: (Array.isArray(raw.heals) ? raw.heals : []).map(rec).map((heal) => ({ tc: String(heal.tc ?? ''), service: String(heal.service ?? ''), at: text(heal.at), ok: heal.ok === true })),
    flaky: tcs.filter((tc) => tc.flaky === true).map((tc) => String(tc.id)),
    healed: tcs.filter((tc) => tc.healed === true).map((tc) => String(tc.id)),
    failed: tcs.filter((tc) => flat(tc) === 'failed').map((tc) => String(tc.id)),
    tcs: tcs.map((tc) => ({ id: String(tc.id ?? ''), state: flat(tc) })),
    preflight: Object.keys(pre).length ? { ok: pre.ok === true, at: text(pre.at), checks: (Array.isArray(pre.checks) ? pre.checks : []).map(rec).map((check) => ({ id: String(check.id ?? ''), state: String(check.state ?? ''), detail: String(check.detail ?? '') })) } : null,
    startedAt: text(raw.startedAt),
    commit: [rec(rec(raw.stack).be).commit, rec(rec(raw.stack).fe).commit].filter((value): value is string => typeof value === 'string' && value !== '').join('+') || null,
    pid: typeof raw.pid === 'number' ? raw.pid : null,
  };
}

export function partialMissing(key: string, runId: string, root = qaRoot()): number {
  const extras = readRunExtras(key, runId, root);
  return extras?.partial ? Math.max(extras.missingSpecs.length, 1) : 0;
}

export function historyFlaky(key: string, commit: string | null, root = qaRoot()): string[] {
  const list = json(path.join(root, 'runs', key, '.tc-history.json'));
  if (!commit || !Array.isArray(list)) return [];
  const seen = new Map<string, { failed: boolean; passed: boolean }>();
  for (const entry of list.map(rec)) {
    if (entry.commit !== commit) continue;
    const id = String(entry.tc);
    const status = String(entry.status ?? '');
    const state = seen.get(id) ?? { failed: false, passed: false };
    if (status === 'Failed') state.failed = true;
    if (status === 'Passed' || status === 'Passed with Note') state.passed = true;
    seen.set(id, state);
  }
  return [...seen].filter(([, state]) => state.failed && state.passed).map(([id]) => id);
}

export function quarantinedTcs(key: string, runId: string, root = qaRoot()): string[] {
  const extras = readRunExtras(key, runId, root);
  return [...new Set([...(extras?.flaky ?? []), ...historyFlaky(key, extras?.commit ?? null, root)])];
}

const tail = (file: string): string => {
  try {
    const size = fs.statSync(file).size;
    const fd = fs.openSync(file, 'r');
    const buffer = Buffer.alloc(Math.min(size, 20_000));
    fs.readSync(fd, buffer, 0, buffer.length, Math.max(size - buffer.length, 0));
    fs.closeSync(fd);
    return buffer.toString('utf8');
  } catch {
    return '';
  }
};

export function logSignals(key: string, runId: string, root = qaRoot()): string[] {
  const dir = path.join(root, 'runs', key, runId);
  const raw = rec(json(path.join(dir, 'results.json')) ?? json(path.join(dir, 'progress.json')));
  const failed = (Array.isArray(raw.tcs) ? raw.tcs : []).map(rec).filter((tc) => String(tc.qaStatus ?? tc.state ?? '').toLowerCase() === 'failed');
  if (failed.some((tc) => tc.kind === 'assertion')) return [];
  const sources: Array<[string, string]> = [['playwright.log', tail(path.join(dir, 'logs', 'playwright.log'))], ...failed.map((tc): [string, string] => [String(tc.id), String(tc.error ?? '')])];
  const out: string[] = [];
  for (const [name, body] of sources) for (const line of body.split(/\r?\n/)) if (INFRA_LINE.test(line)) out.push(`${name}: ${line.trim().slice(0, 120)}`);
  return out.slice(0, 3);
}

const WORD = /[A-Za-z][A-Za-z0-9]{3,}/g;
const STOP = new Set(['test', 'page', 'expect', 'await', 'async', 'const', 'import', 'from', 'then', 'when', 'given', 'click', 'goto', 'true', 'false', 'locator', 'getByRole', 'getByText', 'toBeVisible', 'playwright', 'describe', 'step', 'login', 'name', 'button', 'text', 'src']);
const words = (value: string) => new Set((value.match(WORD) ?? []).map((word) => word.toLowerCase()).filter((word) => !STOP.has(word)));

export function touchHits(specBlock: string, files: string[]): number {
  const spec = words(specBlock);
  const touched = new Set<string>();
  for (const file of files) for (const word of words(file.replace(/\.[a-z]+$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2'))) touched.add(word);
  return [...spec].filter((word) => touched.has(word)).length;
}

export function touchMap(key: string, tcIds: string[], files: string[], root = qaRoot()): { files: number; hits: Record<string, number> } | null {
  if (files.length < MIN_TOUCH_FILES || !tcIds.length || !KEY.test(key)) return null;
  const dir = path.join(root, 'tests', key);
  let source = '';
  try {
    for (const name of fs.readdirSync(dir).filter((file) => /\.spec\.[jt]s$/.test(file))) source += `\n${fs.readFileSync(path.join(dir, name), 'utf8').slice(0, 200_000)}`;
  } catch {
    return null;
  }
  if (!source) return null;
  const hits: Record<string, number> = {};
  for (const id of tcIds) {
    const at = source.search(new RegExp(`(?<![A-Za-z0-9-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9-])`));
    if (at < 0) continue;
    const next = source.slice(at + id.length).search(/\btest\(/);
    hits[id] = touchHits(source.slice(at, next < 0 ? at + 4000 : at + id.length + next), files);
  }
  return Object.keys(hits).length ? { files: files.length, hits } : null;
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

export interface QaControlScan { active: (QaRunExtras & { key: string }) | null; latest: (QaRunExtras & { key: string }) | null; quarantined: Array<{ key: string; tcs: string[] }> }

export function qaControlScan(root = qaRoot()): QaControlScan {
  let keys: string[] = [];
  try {
    keys = fs.readdirSync(path.join(root, 'runs')).filter((name) => KEY.test(name));
  } catch {
    return { active: null, latest: null, quarantined: [] };
  }
  const newer = (a: QaRunExtras | null, b: QaRunExtras) => !a || (b.startedAt ?? '') > (a.startedAt ?? '');
  let active: (QaRunExtras & { key: string }) | null = null;
  let latest: (QaRunExtras & { key: string }) | null = null;
  const quarantined: Array<{ key: string; tcs: string[] }> = [];
  for (const key of keys) {
    const runId = newestRunId(key, root);
    const extras = runId ? readRunExtras(key, runId, root) : null;
    if (!extras) continue;
    if (newer(latest, extras)) latest = { ...extras, key };
    const running = extras.state !== 'done' && extras.state !== 'failed' && extras.pid !== null && alive(extras.pid);
    if (running && newer(active, extras)) active = { ...extras, key };
    const tcs = [...new Set([...extras.flaky, ...historyFlaky(key, extras.commit, root)])];
    if (tcs.length) quarantined.push({ key, tcs });
  }
  return { active, latest, quarantined };
}
