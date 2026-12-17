import axios, { AxiosInstance } from 'axios';
import { StorageService } from '../storage/service';
import { atlassianMockBase } from './mock-base';

export interface JiraCredentials {
  domain: string;
  email: string;
  apiToken: string;
}

export interface JiraProject {
  id: string;
  key: string;
  name: string;
}

function cleanDomain(domain: string): string {
  return domain.replace(/^https?:\/\//i, '').replace(/\/+$/, '').trim();
}

/**
 * The site DOCK sends Jira and Confluence requests to: `https://<domain>`, or DOCK_ATLASSIAN_BASE_URL when it is set.
 * Staging sets it to the local fake Atlassian server so a test DOCK never reaches the real site.
 */
export function atlassianBaseUrl(domain: string, env: NodeJS.ProcessEnv = process.env): string {
  const override = env.DOCK_ATLASSIAN_BASE_URL?.trim().replace(/\/+$/, '') || atlassianMockBase(env);
  return override || `https://${cleanDomain(domain)}`;
}

function cleanProjectKeys(projectKeys: string[] = []): string[] {
  return [...new Set(projectKeys
    .map((key) => key.trim().toUpperCase())
    .filter((key) => /^[A-Z][A-Z0-9_]{0,19}$/.test(key)))];
}

const RATE_LIMIT_PAUSE_MS = 60_000;
const RATE_LIMIT_MAX_PAUSE_MS = 15 * 60_000;
let pausedUntil = 0;
let limitStreak = 0;

export class JiraRateLimitError extends Error {
  readonly response = { status: 429 };
  readonly paused = true;
  constructor(until: number) {
    super(`Jira rate limit: paused until ${new Date(until).toISOString()}`);
  }
}

export function jiraPausedUntil(): number {
  return pausedUntil;
}

export function pauseOnRateLimit(status: number | undefined, retryAfter: unknown, now = Date.now()): void {
  if (status !== 429) return;
  const seconds = Number(retryAfter);
  const asked = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0;
  if (now < pausedUntil) {
    pausedUntil = Math.max(pausedUntil, now + asked);
    return;
  }
  const backoff = Math.min(RATE_LIMIT_PAUSE_MS * 2 ** limitStreak, RATE_LIMIT_MAX_PAUSE_MS);
  limitStreak += 1;
  pausedUntil = now + Math.max(asked, backoff);
}

export function jiraAnswered(): void {
  limitStreak = 0;
}

const MAX_IN_FLIGHT = 4;
let inFlight = 0;
const waiting: Array<() => void> = [];

export async function takeJiraSlot(): Promise<void> {
  if (inFlight < MAX_IN_FLIGHT) {
    inFlight += 1;
    return;
  }
  await new Promise<void>((resolve) => waiting.push(resolve));
}

export function releaseJiraSlot(): void {
  const next = waiting.shift();
  if (next) next();
  else inFlight = Math.max(0, inFlight - 1);
}

export function jiraInFlight(): number {
  return inFlight;
}

export function resetJiraPause(): void {
  pausedUntil = 0;
  limitStreak = 0;
  inFlight = 0;
  waiting.length = 0;
}

export class JiraClient {
  private getClient(credentials: JiraCredentials): AxiosInstance {
    const auth = Buffer.from(`${credentials.email.trim()}:${credentials.apiToken.trim()}`).toString('base64');
    const client = axios.create({
      baseURL: atlassianBaseUrl(credentials.domain),
      headers: { Authorization: `Basic ${auth}`, Accept: 'application/json' },
      timeout: 10000,
    });
    client.interceptors.request.use(async (config) => {
      if (Date.now() < pausedUntil) throw new JiraRateLimitError(pausedUntil);
      await takeJiraSlot();
      if (Date.now() < pausedUntil) {
        releaseJiraSlot();
        throw new JiraRateLimitError(pausedUntil);
      }
      return config;
    });
    client.interceptors.response.use((response) => {
      releaseJiraSlot();
      jiraAnswered();
      return response;
    }, (error) => {
      if (!error?.paused) releaseJiraSlot();
      pauseOnRateLimit(error?.response?.status, error?.response?.headers?.['retry-after']);
      throw error;
    });
    return client;
  }

  async fetchAssignedTickets(credentials: JiraCredentials, projectKeys: string[] = []) {
    const projects = cleanProjectKeys(projectKeys);
    const projectClause = projects.length > 0 ? `project in (${projects.join(',')}) AND ` : '';
    const response = await this.getClient(credentials).post('/rest/api/3/search/jql', {
      jql: `${projectClause}assignee = currentUser() ORDER BY updated DESC`,
      fields: ['*all'],
      maxResults: 100,
    });
    return response.data;
  }

  /** Issues by key in one search; a key Jira calls invalid is dropped and the search runs once more without it. */
  async searchByKeys(credentials: JiraCredentials, keys: string[]): Promise<any[]> {
    const run = (list: string[]) => this.getClient(credentials).post('/rest/api/3/search/jql', { jql: `key in (${list.join(',')})`, fields: ['*all'], maxResults: list.length });
    try {
      return (await run(keys)).data?.issues ?? [];
    } catch (error: any) {
      if (error?.response?.status !== 400) throw error;
      const invalid = new Set(String((error.response.data?.errorMessages ?? []).join(' ')).match(/[A-Z][A-Z0-9_]*-\d+/g) ?? []);
      const rest = keys.filter((key) => !invalid.has(key));
      if (!invalid.size || !rest.length) return [];
      return (await run(rest)).data?.issues ?? [];
    }
  }

  async getTicketDetails(credentials: JiraCredentials, ticketKey: string) {
    const response = await this.getClient(credentials).get(`/rest/api/3/issue/${encodeURIComponent(ticketKey)}`);
    return response.data;
  }

  /** Moves the issue to the status with this name; false when the workflow offers no such move from where the issue is. */
  async transitionTo(credentials: JiraCredentials, ticketKey: string, statusName: string): Promise<boolean> {
    const client = this.getClient(credentials);
    const path = `/rest/api/3/issue/${encodeURIComponent(ticketKey)}/transitions`;
    const response = await client.get(path);
    const letters = (name: string) => name.toLowerCase().replace(/[^a-z]/g, '');
    const wanted = letters(statusName);
    const transition = (response.data?.transitions || []).find((item: any) => letters(String(item?.to?.name || '')) === wanted);
    if (!transition) return false;
    await client.post(path, { transition: { id: transition.id } });
    return true;
  }

  async addLabel(credentials: JiraCredentials, ticketKey: string, label: string): Promise<void> {
    await this.getClient(credentials).put(`/rest/api/3/issue/${encodeURIComponent(ticketKey)}`, { update: { labels: [{ add: label }] } });
  }

  async removeLabels(credentials: JiraCredentials, ticketKey: string, labels: string[]): Promise<void> {
    await this.getClient(credentials).put(`/rest/api/3/issue/${encodeURIComponent(ticketKey)}`, { update: { labels: labels.map((label) => ({ remove: label })) } });
  }

  async addComment(credentials: JiraCredentials, ticketKey: string, text: string): Promise<string | null> {
    const content = text.split(/\n{2,}/).map((block) => block.trim()).filter(Boolean).map((block) => ({
      type: 'paragraph',
      content: block.split('\n').flatMap((line, index) => [...(index ? [{ type: 'hardBreak' }] : []), ...(line ? [{ type: 'text', text: line }] : [])]),
    }));
    const response = await this.getClient(credentials).post(`/rest/api/3/issue/${encodeURIComponent(ticketKey)}/comment`, { body: { type: 'doc', version: 1, content } });
    return response.data?.id ? String(response.data.id) : null;
  }

  async listProjects(credentials: JiraCredentials): Promise<JiraProject[]> {
    const response = await this.getClient(credentials).get('/rest/api/3/project/search', {
      params: { orderBy: 'name', maxResults: 100 },
    });
    return (response.data?.values || []).map((project: any) => ({
      id: String(project.id), key: project.key, name: project.name,
    }));
  }

  async validateCredentials(credentials: JiraCredentials) {
    const response = await this.getClient(credentials).get('/rest/api/3/myself');
    return response.data;
  }
}

export interface TicketLink { key: string; relation: 'blockedBy' | 'blocks' }

/** The "blocks" links of an issue: an inward issue blocks this one, an outward issue is blocked by it. Other link types are dropped. */
export function blockLinks(issueLinks: unknown): TicketLink[] {
  const lower = (value: unknown) => String(value ?? '').trim().toLowerCase();
  return (Array.isArray(issueLinks) ? issueLinks : []).flatMap((link: any): TicketLink[] => {
    const type = link?.type;
    if (lower(type?.name) !== 'blocks' && lower(type?.inward) !== 'is blocked by' && lower(type?.outward) !== 'blocks') return [];
    if (typeof link?.inwardIssue?.key === 'string') return [{ key: link.inwardIssue.key, relation: 'blockedBy' }];
    if (typeof link?.outwardIssue?.key === 'string') return [{ key: link.outwardIssue.key, relation: 'blocks' }];
    return [];
  });
}

/** A "Test" link between an FE ticket and the BE ticket it tests: tests from the FE side, testedBy from the BE side. */
export interface PairLink { key: string; relation: 'tests' | 'testedBy' }
export const TEST_LINK_TYPE = 'Test';

/** The "Test" links of an issue (outward tests, inward is tested by): an inward issue tests this one, an outward issue is tested by it. */
export function testLinks(issueLinks: unknown): PairLink[] {
  const lower = (value: unknown) => String(value ?? '').trim().toLowerCase();
  return (Array.isArray(issueLinks) ? issueLinks : []).flatMap((link: any): PairLink[] => {
    const type = link?.type;
    if (lower(type?.name) !== 'test' && lower(type?.inward) !== 'is tested by' && lower(type?.outward) !== 'tests') return [];
    if (typeof link?.inwardIssue?.key === 'string') return [{ key: link.inwardIssue.key, relation: 'testedBy' }];
    if (typeof link?.outwardIssue?.key === 'string') return [{ key: link.outwardIssue.key, relation: 'tests' }];
    return [];
  });
}

const ASSIGNED_TICKETS_TTL_SECONDS = 3600;
const TICKET_DETAIL_TTL_SECONDS = 600;
const REVALIDATE_AFTER_MS = 45000;
const DETAIL_REVALIDATE_MS = 2 * 60_000;
const KEYS_PER_SEARCH = 50;

export class JiraService {
  private readonly inFlight = new Map<string, Promise<any>>();
  private readonly lastRefresh = new Map<string, number>();

  constructor(
    private readonly storage = new StorageService(),
    private readonly client = new JiraClient(),
  ) {}

  private fetchFresh<T>(cacheKey: string, fetcher: () => Promise<T>): Promise<T> {
    return fetcher().finally(() => this.lastRefresh.set(cacheKey, Date.now()));
  }

  private fetchOnce<T>(cacheKey: string, fetcher: () => Promise<T>): Promise<T> {
    const pending = this.inFlight.get(cacheKey);
    if (pending) return pending;

    const request = this.fetchFresh(cacheKey, fetcher).finally(() => {
      if (this.inFlight.get(cacheKey) === request) this.inFlight.delete(cacheKey);
    });
    this.inFlight.set(cacheKey, request);
    return request;
  }

  private revalidateIfStale(cacheKey: string, fetcher: () => Promise<unknown>, after = REVALIDATE_AFTER_MS): void {
    if (Date.now() - (this.lastRefresh.get(cacheKey) || 0) <= after) return;
    void this.fetchOnce(cacheKey, fetcher).catch(() => undefined);
  }

  async getAssignedTickets(credentials: JiraCredentials, projectKeys: string[] = [], forceRefresh = false) {
    const domain = cleanDomain(credentials.domain);
    const projects = cleanProjectKeys(projectKeys);
    const cacheKey = `assigned_tickets_${domain}_${credentials.email.trim()}_${projects.join('-') || 'all'}`;

    const fetchTickets = async () => {
      const response = await this.client.fetchAssignedTickets(credentials, projects);
      const tickets = (response?.issues || [])
        .map((issue: any) => this.formatTicket(issue, domain))
        .filter(Boolean);
      await this.storage.upsertCache('jira', cacheKey, tickets, ASSIGNED_TICKETS_TTL_SECONDS).catch(() => undefined);
      return tickets;
    };

    if (forceRefresh) {
      await this.inFlight.get(cacheKey)?.catch(() => undefined);
      return this.fetchFresh(cacheKey, fetchTickets);
    }

    const cached = await this.storage.getCache('jira', cacheKey).catch(() => null);
    const isCurrentCache = Array.isArray(cached) && cached.every((ticket: any) => (
      Array.isArray(ticket?.labels)
      && Array.isArray(ticket?.links)
      && typeof ticket?.assignee === 'string'
      && ticket.assignee.trim().length > 0
      && ticket.assignee !== 'Unassigned'
    ));
    if (isCurrentCache) {
      this.revalidateIfStale(cacheKey, fetchTickets);
      return cached;
    }
    return this.fetchOnce(cacheKey, fetchTickets);
  }

  async getTicketDetails(credentials: JiraCredentials, ticketKey: string) {
    const domain = cleanDomain(credentials.domain);
    const normalizedKey = ticketKey.trim().toUpperCase();
    const cacheKey = `ticket_detail_${domain}_${credentials.email.trim().toLowerCase()}_${normalizedKey}`;

    const fetchTicket = async () => {
      const issue = await this.client.getTicketDetails(credentials, normalizedKey);
      const ticket = this.formatTicket(issue, domain);
      if (ticket) {
        await this.storage.upsertCache('jira', cacheKey, ticket, TICKET_DETAIL_TTL_SECONDS).catch(() => undefined);
      }
      return ticket;
    };

    const cached = await this.storage.getCache('jira', cacheKey).catch(() => null);
    if (cached && typeof cached === 'object') {
      this.revalidateIfStale(cacheKey, fetchTicket, DETAIL_REVALIDATE_MS);
      return cached;
    }

    return this.fetchOnce(cacheKey, fetchTicket);
  }

  /**
   * Many tickets at once for a list view: cached ones come back as they are, and the missing or stale ones are read
   * with one search per fifty keys, which also refreshes the cache getTicketDetails reads.
   */
  async getTicketsByKeys(credentials: JiraCredentials, keys: string[]): Promise<Map<string, any>> {
    const domain = cleanDomain(credentials.domain);
    const email = credentials.email.trim().toLowerCase();
    const cacheKeyOf = (key: string) => `ticket_detail_${domain}_${email}_${key}`;
    const wanted = [...new Set(keys.map((key) => String(key).trim().toUpperCase()).filter((key) => /^[A-Z][A-Z0-9_]*-\d+$/.test(key)))];
    const found = new Map<string, any>();
    const stale: string[] = [];
    for (const key of wanted) {
      const cached = await this.storage.getCache('jira', cacheKeyOf(key)).catch(() => null);
      if (cached && typeof cached === 'object') found.set(key, cached);
      if (!found.has(key) || Date.now() - (this.lastRefresh.get(cacheKeyOf(key)) || 0) > DETAIL_REVALIDATE_MS) stale.push(key);
    }
    if (!stale.length) return found;
    const refresh = (async () => {
      const fresh = new Map<string, any>();
      for (let index = 0; index < stale.length; index += KEYS_PER_SEARCH) {
        const chunk = stale.slice(index, index + KEYS_PER_SEARCH);
        const issues = await this.fetchOnce(`ticket_search_${domain}_${email}_${chunk.join(',')}`, () => this.client.searchByKeys(credentials, chunk));
        for (const issue of issues) {
          const ticket = this.formatTicket(issue, domain);
          if (!ticket) continue;
          await this.storage.upsertCache('jira', cacheKeyOf(ticket.key), ticket, TICKET_DETAIL_TTL_SECONDS).catch(() => undefined);
          fresh.set(ticket.key, ticket);
        }
        for (const key of chunk) this.lastRefresh.set(cacheKeyOf(key), Date.now());
      }
      return fresh;
    })();
    if (stale.some((key) => !found.has(key))) {
      for (const [key, ticket] of await refresh) found.set(key, ticket);
    } else {
      void refresh.catch(() => undefined);
    }
    return found;
  }

  /** The ticket as Jira has it now; skips the ticket cache. */
  async getTicketNow(credentials: JiraCredentials, ticketKey: string) {
    const issue = await this.client.getTicketDetails(credentials, ticketKey.trim().toUpperCase());
    return this.formatTicket(issue, cleanDomain(credentials.domain));
  }

  listProjects(credentials: JiraCredentials) { return this.client.listProjects(credentials); }
  transitionTo(credentials: JiraCredentials, ticketKey: string, statusName: string) { return this.client.transitionTo(credentials, ticketKey, statusName); }
  validateCredentials(credentials: JiraCredentials) { return this.client.validateCredentials(credentials); }
  addLabel(credentials: JiraCredentials, ticketKey: string, label: string) { return this.client.addLabel(credentials, ticketKey, label); }
  removeLabels(credentials: JiraCredentials, ticketKey: string, labels: string[]) { return this.client.removeLabels(credentials, ticketKey, labels); }
  addComment(credentials: JiraCredentials, ticketKey: string, text: string) { return this.client.addComment(credentials, ticketKey, text); }

  formatTicket(issue: any, domain: string) {
    if (!issue) return null;
    const key = issue.key || issue.id || 'UNKNOWN';
    let sprintName = 'No Sprint';
    let sprintState = 'NONE';

    const sprintStates: string[] = [];
    for (const value of Object.values(issue.fields ?? {})) {
      if (!Array.isArray(value)) continue;
      for (const item of value) {
        if (item && typeof item === 'object' && item.name && item.state) sprintStates.push(String(item.state).toUpperCase());
        else if (typeof item === 'string' && item.includes('com.atlassian.greenhopper.service.sprint.Sprint')) {
          const state = item.match(/state=([^,\]]+)/)?.[1];
          if (state) sprintStates.push(state.toUpperCase());
        }
      }
    }

    if (issue.fields) {
      for (const fieldKey of Object.keys(issue.fields)) {
        const value = issue.fields[fieldKey];
        if (!Array.isArray(value)) continue;
        for (const item of value) {
          if (sprintState === 'ACTIVE') break;
          if (item && typeof item === 'object' && item.name && item.state
            && (item.startDate || item.endDate || fieldKey.includes('customfield'))) {
            sprintName = item.name;
            sprintState = String(item.state).toUpperCase();
            continue;
          }
          if (typeof item === 'string' && item.includes('com.atlassian.greenhopper.service.sprint.Sprint')) {
            const nameMatch = item.match(/name=([^,\]]+)/);
            const stateMatch = item.match(/state=([^,\]]+)/);
            if (nameMatch) sprintName = nameMatch[1];
            if (stateMatch) sprintState = stateMatch[1].toUpperCase();
          }
        }
      }
    }

    const extractText = (node: any): string => {
      if (!node) return '';
      if (node.type === 'text' && node.text) return node.text;
      if (node.type === 'hardBreak') return '\n';
      if (node.type === 'inlineCard') return node.attrs?.url || '';
      if (node.type === 'mention') return node.attrs?.text || '';
      const text = Array.isArray(node.content) ? node.content.map(extractText).join('') : '';
      // One line per list or checklist item, so the items of an Acceptance Criteria checklist do not run together.
      if (node.type === 'listItem' || node.type === 'taskItem') return `- ${text.trim()}\n`;
      if (['bulletList', 'orderedList', 'taskList'].includes(node.type)) return `${text}\n`;
      return ['paragraph', 'heading', 'codeBlock'].includes(node.type) ? `${text}\n\n` : text;
    };
    const fieldText = (value: unknown) => (typeof value === 'string' ? value : value && typeof value === 'object' ? extractText(value) : '').trim() || null;
    const hrefs = (node: any): string[] => (!node || typeof node !== 'object' ? [] : [
      ...(Array.isArray(node.marks) ? node.marks : []).filter((mark: any) => mark?.type === 'link' && mark.attrs?.href).map((mark: any) => String(mark.attrs.href)),
      ...(Array.isArray(node.content) ? node.content.flatMap(hrefs) : []),
    ]);
    const textWithLinks = (value: unknown) => {
      const text = fieldText(value);
      const links = [...new Set(hrefs(value))].filter((href) => !text?.includes(href));
      return [text, ...links].filter(Boolean).join('\n') || null;
    };

    let description = 'No detailed description provided in this Jira issue.';
    if (typeof issue.fields?.description === 'string') description = issue.fields.description;
    else if (issue.fields?.description && typeof issue.fields.description === 'object') {
      const extracted = extractText(issue.fields.description).trim();
      if (extracted) description = extracted;
    }

    const fields = issue.fields || {};
    const acceptanceCriteria = fieldText(fields.customfield_10332);
    const figmaLink = fieldText(fields.customfield_10329);
    const storyPointValue = fields.story_points
      ?? fields.customfield_10016
      ?? fields.customfield_10028
      ?? fields.customfield_10034;

    return {
      key,
      title: fields.summary || 'Untitled Ticket',
      description,
      acceptanceCriteria,
      // QRD keeps the ticket body in custom fields; the old User Story field still holds it on older tickets.
      userStory: fieldText(fields.customfield_10341) ?? fieldText(fields.customfield_10330),
      problemDefinition: fieldText(fields.customfield_10331),
      reference: fieldText(fields.customfield_10333),
      openToConfirm: fieldText(fields.customfield_10337),
      developerContext: textWithLinks(fields.customfield_10340),
      figmaUrl: figmaLink && /^https?:\/\/\S+$/i.test(figmaLink) ? figmaLink : null,
      status: fields.status?.name || 'Unknown Status',
      assignee: fields.assignee?.displayName || fields.assignee?.emailAddress || 'Assignee unavailable',
      url: `https://${domain}/browse/${key}`,
      projectKey: fields.project?.key || key.split('-')[0] || null,
      projectName: fields.project?.name || null,
      sprintName,
      sprintState,
      sprintStates,
      storyPoints: typeof storyPointValue === 'number' && !Number.isNaN(storyPointValue) ? storyPointValue : null,
      parentKey: typeof fields.parent?.key === 'string' ? fields.parent.key : null,
      issueType: typeof fields.issuetype?.name === 'string' ? fields.issuetype.name : null,
      priority: typeof fields.priority?.name === 'string' ? fields.priority.name : null,
      links: blockLinks(fields.issuelinks),
      pairLinks: testLinks(fields.issuelinks),
      labels: Array.isArray(fields.labels)
        ? fields.labels.filter((label: unknown): label is string => typeof label === 'string' && label.trim().length > 0)
        : [],
    };
  }
}
