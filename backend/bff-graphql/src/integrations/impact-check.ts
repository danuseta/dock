export type ImpactResult = { status: 'pass' | 'hit' | 'unknown'; hits: Array<{ ticketKey: string; files: string[]; acLines: string[] }> };

export interface ImpactTicket { key: string; status: string | null; sprintState: string | null }
export interface ImpactAcLine { label: string; text: string | null; paths: string[] }

export interface ImpactDeps {
  /** Repo-relative paths a pull request changes; null when GitHub cannot be read. */
  changedFiles(prUrl: string): Promise<string[] | null>;
  tickets(): Promise<ImpactTicket[] | null>;
  acLines(key: string): Promise<ImpactAcLine[]>;
  /** Open pull requests of another ticket. */
  pullRequests(key: string): Promise<string[]>;
}

const PULL = /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/;
const DONE = new Set(['done', 'readyforproduction', 'rfp', 'closed']);
const flat = (status: string | null) => String(status ?? '').toLowerCase().replace(/[^a-z]/g, '');

const clean = (path: string) => path.replace(/\\/g, '/').replace(/^\.?\//, '').replace(/^(?:a|b)\//, '').trim();

export function samePath(a: string, b: string): boolean {
  const x = clean(a);
  const y = clean(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  return short.includes('/') && long.endsWith(`/${short}`);
}

/** Every path a page of GitHub's pull request files names: added, modified and removed files, and both names of a renamed one. */
export function pullFilePaths(rows: Array<{ filename?: unknown; previous_filename?: unknown } | null>): string[] {
  return rows.flatMap((row) => [row?.filename, row?.previous_filename]).map((name) => String(name ?? '')).filter(Boolean);
}

export function impactHits(changed: string[], others: Array<{ key: string; files: string[]; ac: ImpactAcLine[] }>): ImpactResult['hits'] {
  const hits: ImpactResult['hits'] = [];
  for (const other of others) {
    const files = new Set<string>();
    const acLines = new Set<string>();
    for (const path of changed) {
      if (other.files.some((file) => samePath(file, path))) files.add(path);
      for (const line of other.ac) {
        if (line.paths.some((ref) => samePath(ref, path))) {
          files.add(path);
          acLines.add(`${line.label}${line.text ? ` ${line.text}` : ''}`);
        }
      }
    }
    if (files.size) hits.push({ ticketKey: other.key, files: [...files].sort(), acLines: [...acLines] });
  }
  return hits;
}

let liveDeps: Promise<ImpactDeps> | null = null;
const HIT_TTL_MS = 24 * 3600_000;
const recent = new Map<string, { key: string; by: string; at: number }>();

export function recentImpactHits(now = Date.now()): Array<{ key: string; by: string }> {
  for (const [id, hit] of recent) if (now - hit.at > HIT_TTL_MS) recent.delete(id);
  return [...recent.values()].map(({ key, by }) => ({ key, by }));
}

async function createLiveDeps(): Promise<ImpactDeps> {
  const [{ GitHubAPI }, { JiraAPI }, { blackboard }, { loadAcTrace }, { orchestratorService }] = await Promise.all([
    import('../datasources/GitHubAPI'), import('../datasources/JiraAPI'), import('./blackboard'), import('./ac-trace'), import('./orchestrator'),
  ]);
  const github = new GitHubAPI();
  const jira = new JiraAPI();
  return {
    changedFiles: async (url) => {
      const match = PULL.exec(url);
      const client = match ? await github.client() : null;
      if (!match || !client) return null;
      const files: string[] = [];
      for (let page = 1; page <= 30; page += 1) {
        const rows = await client.getPullFiles(match[1], match[2], Number(match[3]), page);
        files.push(...pullFilePaths(rows));
        if (rows.length < 100) break;
      }
      return files;
    },
    tickets: async () => {
      const rows = await jira.getTickets();
      return Array.isArray(rows) ? rows.map((row: any) => ({ key: String(row.key), status: row.status ?? null, sprintState: row.sprintState ?? null })) : null;
    },
    acLines: async (key) => {
      const run = (await orchestratorService.list()).find((item) => item.key === key);
      const trace = await loadAcTrace(blackboard, key, run ? { ac: run.ac, prBe: run.prBe, prFe: run.prFe } : null);
      return (trace?.lines ?? []).map((line) => ({ label: line.label, text: line.text, paths: line.refs.map((ref) => ref.path) }));
    },
    pullRequests: async (key) => ((await github.cachedPullRequestsForTicket(key)) ?? []).filter((pr) => pr.status === 'open' || pr.status === 'draft').map((pr) => pr.url),
  };
}

/** The files a pull request changes, read the way the impact check reads them; null when GitHub cannot be read. */
export async function pullChangedFiles(url: string): Promise<string[] | null> {
  return (await (liveDeps ??= createLiveDeps())).changedFiles(url);
}

export async function impactCheck(key: string, prs: string[], deps?: ImpactDeps): Promise<ImpactResult> {
  const use = deps ?? await (liveDeps ??= createLiveDeps());
  try {
    const changed: string[] = [];
    for (const url of prs) {
      const files = await use.changedFiles(url);
      if (files === null) return { status: 'unknown', hits: [] };
      changed.push(...files);
    }
    const tickets = await use.tickets();
    if (tickets === null) return { status: 'unknown', hits: [] };
    const self = key.toUpperCase();
    const others = tickets.filter((ticket) => ticket.key.toUpperCase() !== self && String(ticket.sprintState ?? '').toUpperCase() === 'ACTIVE' && !DONE.has(flat(ticket.status)));
    const rows: Array<{ key: string; files: string[]; ac: ImpactAcLine[] }> = [];
    for (const other of others) {
      const files: string[] = [];
      for (const url of await use.pullRequests(other.key)) {
        if (prs.includes(url)) continue;
        files.push(...((await use.changedFiles(url)) ?? []));
      }
      rows.push({ key: other.key, files, ac: await use.acLines(other.key) });
    }
    const hits = impactHits([...new Set(changed)], rows);
    for (const hit of hits) recent.set(`${self}>${hit.ticketKey}`, { key: hit.ticketKey, by: self, at: Date.now() });
    return { status: hits.length ? 'hit' : 'pass', hits };
  } catch (error) {
    console.warn(`[ImpactCheck] ${key}:`, error instanceof Error ? error.message : 'unknown error');
    return { status: 'unknown', hits: [] };
  }
}
