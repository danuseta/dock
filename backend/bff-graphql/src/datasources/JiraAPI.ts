import { StorageAPI } from './StorageAPI';
import { JiraCredentials, JiraService } from '../integrations/jira';
import { createJiraHttp, JiraSprintClient, labelAdditions } from '../integrations/jira-sprint';

export class JiraTicketLookupError extends Error {
  constructor(public readonly statusCode?: number) {
    super('Jira ticket lookup is temporarily unavailable');
    this.name = 'JiraTicketLookupError';
  }
}

export class JiraAPI {
  private storageAPI: StorageAPI;
  private jiraService: JiraService;

  constructor() {
    this.storageAPI = new StorageAPI();
    this.jiraService = new JiraService();
  }

  private async getConfiguration() {
    const settings = await this.storageAPI.getSettings();
    return {
      credentials: {
        domain: settings.jiraUrl || '',
        email: settings.jiraEmail || '',
        apiToken: settings.jiraApiToken || '',
      } as JiraCredentials,
      projectKeys: String(settings.jiraProjectKeys || '').split(',').map((key) => key.trim()).filter(Boolean),
    };
  }

  async getTickets() {
    try {
      const { credentials, projectKeys } = await this.getConfiguration();
      if (!credentials.domain || !credentials.email || !credentials.apiToken) {
        console.warn('[BFF JiraAPI] Missing Jira credentials in settings (jiraUrl, jiraEmail, jiraApiToken). Please configure in Settings.');
        return [];
      }
      return await this.jiraService.getAssignedTickets(credentials, projectKeys);
    } catch (error: any) {
      console.error('[BFF JiraAPI] Error fetching tickets:', error.response?.status, error.response?.data || error.message);
      return []; // Graceful degradation
    }
  }

  async getTicket(key: string) {
    if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(String(key).trim().toUpperCase())) return null;
    try {
      const { credentials } = await this.getConfiguration();
      return await this.jiraService.getTicketDetails(credentials, key);
    } catch (error: any) {
      const statusCode = Number.isInteger(error?.response?.status) ? error.response.status : undefined;
      if (statusCode === 404) return null;
      if (!error?.paused) console.error(`[BFF JiraAPI] Error getting ticket ${key}:`, statusCode || error?.code || error?.message || 'unknown error');
      throw new JiraTicketLookupError(statusCode);
    }
  }

  /** Tickets for a list view in one search per fifty keys; a Jira error leaves out the tickets it could not read. */
  async getTicketsByKeys(keys: string[]): Promise<any[]> {
    if (!keys.length) return [];
    try {
      const { credentials } = await this.getConfiguration();
      if (!credentials.domain || !credentials.email || !credentials.apiToken) return [];
      return [...(await this.jiraService.getTicketsByKeys(credentials, keys)).values()];
    } catch (error: any) {
      if (!error?.paused) console.error('[BFF JiraAPI] Error getting tickets by key:', error?.response?.status || error?.code || error?.message || 'unknown error');
      return [];
    }
  }

  /** The status Jira holds now, not the cached one; null when the ticket is gone, throws on a Jira error. */
  async statusNow(key: string): Promise<string | null> {
    const { credentials } = await this.getConfiguration();
    try {
      return (await this.jiraService.getTicketNow(credentials, key))?.status ?? null;
    } catch (error: any) {
      if (error?.response?.status === 404) return null;
      throw error;
    }
  }

  /** True when the ticket was moved; a missing transition or a Jira error is false, never a throw. */
  async transitionTicket(key: string, statusName: string): Promise<boolean> {
    try {
      const { credentials } = await this.getConfiguration();
      return await this.jiraService.transitionTo(credentials, key, statusName);
    } catch (error: any) {
      console.error(`[BFF JiraAPI] Error moving ${key} to ${statusName}:`, error?.response?.status || error?.code || error?.message || 'unknown error');
      return false;
    }
  }

  /** Tells a missing transition apart from a Jira error. */
  async tryTransition(key: string, statusName: string): Promise<'moved' | 'not-offered' | 'error'> {
    try {
      const { credentials } = await this.getConfiguration();
      return (await this.jiraService.transitionTo(credentials, key, statusName)) ? 'moved' : 'not-offered';
    } catch (error: any) {
      console.error(`[BFF JiraAPI] Error moving ${key} to ${statusName}:`, error?.response?.status || error?.code || error?.message || 'unknown error');
      return 'error';
    }
  }

  /** Throws with Jira's answer, so the caller can show why the label was not added. */
  async addLabel(key: string, label: string): Promise<void> {
    const { credentials } = await this.getConfiguration();
    if (!credentials.domain || !credentials.email || !credentials.apiToken) throw new Error('Jira is not configured in Settings');
    await this.jiraService.addLabel(credentials, key, label);
  }

  /** The labels Jira holds now, not the cached ones; throws on a Jira error. */
  async labelsNow(key: string): Promise<string[]> {
    const { credentials } = await this.getConfiguration();
    if (!credentials.domain || !credentials.email || !credentials.apiToken) throw new Error('Jira is not configured in Settings');
    return (await this.jiraService.getTicketNow(credentials, key))?.labels ?? [];
  }

  async labelAddedTimes(key: string): Promise<Map<string, number>> {
    const { credentials } = await this.getConfiguration();
    if (!credentials.domain || !credentials.email || !credentials.apiToken) throw new Error('Jira is not configured in Settings');
    return labelAdditions(await new JiraSprintClient(createJiraHttp(credentials)).changelog(key));
  }

  /** Throws with Jira's answer, so the caller can show why the labels stayed. */
  async removeLabels(key: string, labels: string[]): Promise<void> {
    const { credentials } = await this.getConfiguration();
    if (!credentials.domain || !credentials.email || !credentials.apiToken) throw new Error('Jira is not configured in Settings');
    await this.jiraService.removeLabels(credentials, key, labels);
  }

  /** Throws with Jira's answer; resolves to the comment id. */
  async addComment(key: string, text: string): Promise<string | null> {
    const { credentials } = await this.getConfiguration();
    if (!credentials.domain || !credentials.email || !credentials.apiToken) throw new Error('Jira is not configured in Settings');
    return this.jiraService.addComment(credentials, key, text);
  }

  /** The display name of the Jira account configured in Settings. */
  async displayName(): Promise<string> {
    const { credentials } = await this.getConfiguration();
    if (!credentials.domain || !credentials.email || !credentials.apiToken) throw new Error('Jira is not configured in Settings');
    const me = await this.jiraService.validateCredentials(credentials);
    return String(me?.displayName ?? '');
  }

  async refreshTickets() {
    try {
      const { credentials, projectKeys } = await this.getConfiguration();
      return await this.jiraService.getAssignedTickets(credentials, projectKeys, true);
    } catch (error: any) {
      console.error('[BFF JiraAPI] Error refreshing tickets:', error.response?.status, error.response?.data || error.message);
      return false;
    }
  }

  async validateJira(domain?: string, email?: string, apiToken?: string) {
    try {
      const stored = await this.getConfiguration();
      const credentials = {
        domain: domain || stored.credentials.domain,
        email: email || stored.credentials.email,
        apiToken: apiToken || stored.credentials.apiToken,
      };
      await this.jiraService.validateCredentials(credentials);
      return { success: true, message: 'Jira connection valid & successfully connected!' };
    } catch (error: any) {
      const errDetail = error.response?.data?.error || error.message || 'Jira connection failed';
      console.error(`[BFF] Jira validation error (${error.response?.status}):`, errDetail);
      return { success: false, message: `Jira failed: ${errDetail}` };
    }
  }

  async listProjects(domain?: string, email?: string, apiToken?: string) {
    try {
      const stored = await this.getConfiguration();
      const credentials = {
        domain: domain || stored.credentials.domain,
        email: email || stored.credentials.email,
        apiToken: apiToken || stored.credentials.apiToken,
      };
      if (!credentials.domain || !credentials.email || !credentials.apiToken) return [];
      return await this.jiraService.listProjects(credentials);
    } catch (error: any) {
      console.error('[BFF JiraAPI] Error listing projects:', error.response?.status, error.message);
      return [];
    }
  }
}
