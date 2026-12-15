import { StorageAPI } from './StorageAPI';
import { GitHubClient, GitHubService, SearchPRsOptions, githubQuotaOf } from '../integrations/github';
import type { GitHubQuotaState } from '../integrations/github-budget';
import type { PullRequestProblem } from '../integrations/attention';
import { reviewerVote } from '../integrations/pr-signals';
import { dockIssueError, issuesRepo, toDockIssue } from '../integrations/dock-issues';
import { isDocsSyncPull } from '../integrations/merge-state';

const PROBLEM_LABEL: Record<PullRequestProblem, string> = { CONFLICT: 'Merge conflict', PR_CHANGES_REQUESTED: 'Changes requested', PR_CHECKS_FAILING: 'Checks failing' };

export class GitHubAPI {
  private storageAPI: StorageAPI;
  private githubService: GitHubService;
  private login = '';
  private authInFlight: Promise<{
    headers: { Authorization: string };
    repos: string;
    hasToken: boolean;
  }> | null = null;

  constructor() {
    this.storageAPI = new StorageAPI();
    this.githubService = new GitHubService();
  }

  private getAuth() {
    if (this.authInFlight) return this.authInFlight;

    const pending = this.storageAPI.getSettings().then((settings) => ({
      headers: {
        Authorization: `Bearer ${settings.githubToken || ''}`,
      },
      repos: settings.githubRepos || '',
      hasToken: !!settings.githubToken,
    })).finally(() => {
      if (this.authInFlight === pending) this.authInFlight = null;
    });

    this.authInFlight = pending;
    return pending;
  }

  async getPullRequestsForTicket(ticketKey: string, options: SearchPRsOptions = {}) {
    try {
      const auth = await this.getAuth();
      if (!auth.hasToken || !auth.repos) return [];
      const items = await this.githubService.searchPRs(
        auth.headers.Authorization.replace('Bearer ', ''),
        auth.repos.split(',').map((repo: string) => repo.trim()).filter(Boolean),
        ticketKey,
        options,
      );
      if (!Array.isArray(items)) return [];
      return items.map((pr: any) => ({
        id: pr.id ? String(pr.id) : `${pr.owner}/${pr.repo}/${pr.number || pr.pullNumber}`,
        title: pr.title || 'Untitled PR',
        url: pr.url || pr.html_url || `https://github.com/${pr.owner}/${pr.repo}/pull/${pr.number || pr.pullNumber || 0}`,
        html_url: pr.html_url || pr.url,
        status: pr.status || (pr.merged ? 'merged' : pr.draft ? 'draft' : pr.state || 'open'),
        state: pr.state || pr.status || 'open',
        repo: pr.repo || 'unknown',
        type: pr.type || (pr.mergeable === false ? 'CONFLICT' : 'PR'),
        owner: pr.owner || 'unknown',
        pullNumber: pr.pullNumber || pr.number || 0,
        headSha: pr.headSha || '',
        mergeable: typeof pr.mergeable === 'boolean' ? pr.mergeable : null,
        number: pr.number || pr.pullNumber || 0,
        baseBranch: pr.baseBranch || 'main',
        headBranch: pr.headBranch || '',
        commitsCount: pr.commitsCount || (Array.isArray(pr.commits) ? pr.commits.length : 0),
        commits: Array.isArray(pr.commits) ? pr.commits : [],
        changedFilesCount: pr.changedFilesCount || (Array.isArray(pr.files) ? pr.files.length : 0),
        files: Array.isArray(pr.files) ? pr.files : []
      }));
    } catch (error: any) {
      console.error('[BFF GitHubAPI] Error fetching PRs:', error.response?.status, error.response?.data || error.message);
      return []; // Graceful degradation
    }
  }

  /** The cached pull requests of a ticket, without any GitHub call; null on a cache miss. */
  async cachedPullRequestsForTicket(ticketKey: string): Promise<Array<{ url: string; status: string; owner: string; repo: string; number: number; title: string; headBranch: string; headSha: string }> | null> {
    const auth = await this.getAuth();
    if (!auth.hasToken || !auth.repos) return null;
    const items = await this.githubService.cachedPRs(auth.headers.Authorization.replace('Bearer ', ''), auth.repos.split(',').map((repo: string) => repo.trim()).filter(Boolean), ticketKey);
    return items && items.map((pr: any) => ({ url: pr.url || pr.html_url || '', status: pr.status || 'open', owner: pr.owner, repo: pr.repo, number: pr.number || pr.pullNumber, title: pr.title || '', headBranch: pr.headBranch || pr.head?.ref || '', headSha: pr.headSha || '' }));
  }

  /** A fresh search; `complete` is false when a pull request was dropped because it could not be enriched. */
  async freshPullRequestsForTicket(ticketKey: string) {
    const prs = await this.getPullRequestsForTicket(ticketKey, { fresh: true });
    const auth = await this.getAuth();
    const complete = auth.hasToken && this.githubService.lastFetchComplete(auth.headers.Authorization.replace('Bearer ', ''), auth.repos.split(',').map((repo: string) => repo.trim()).filter(Boolean), ticketKey);
    return { prs, complete };
  }

  /** The owners of the repositories set in Settings (`owner/repo,owner/repo`). */
  async repoOwners(): Promise<string[]> {
    const auth = await this.getAuth();
    const owners: string[] = String(auth.repos).split(',').filter((repo) => repo.includes('/')).map((repo) => repo.trim().split('/')[0].trim()).filter(Boolean);
    return [...new Set(owners)];
  }

  /** The state of one pull request, read live; throws when there is no token or GitHub refuses. */
  async pullStatus(owner: string, repo: string, pullNumber: number): Promise<'open' | 'merged' | 'closed'> {
    const auth = await this.getAuth();
    if (!auth.hasToken) throw new Error('GitHub token is not configured in Settings');
    const pull = await new GitHubClient(auth.headers.Authorization.replace('Bearer ', '')).getPRStatus(owner, repo, pullNumber);
    return pull?.merged || pull?.merged_at ? 'merged' : pull?.state === 'open' ? 'open' : 'closed';
  }

  /** Cache read only: the first call for a ticket starts a background refresh and returns nothing. */
  async getPullRequestSignals(ticketKey: string, pullRequests: Array<{ url: string; status: string; owner: string; repo: string; number: number; headSha?: string }>) {
    try {
      const auth = await this.getAuth();
      if (!auth.hasToken) return {};
      return await this.githubService.getPRSignals(auth.headers.Authorization.replace('Bearer ', ''), ticketKey, pullRequests);
    } catch {
      return {};
    }
  }

  /** Cache read only for the PR Review page; a stale entry is refreshed in the background. */
  async pullReviews(pullRequests: Array<{ url: string; owner: string; repo: string; number: number }>) {
    try {
      const auth = await this.getAuth();
      if (!auth.hasToken) return { at: null, pulls: {} };
      return await this.githubService.getPullReviews(auth.headers.Authorization.replace('Bearer ', ''), pullRequests);
    } catch {
      return { at: null, pulls: {} };
    }
  }

  async checkConflicts(owner: string, repo: string, pullNumber: number) {
    try {
      const auth = await this.getAuth();
      const token = auth.headers.Authorization.replace('Bearer ', '');
      if (!token) return { hasConflict: false, message: 'GitHub token is not configured.' };
      const resData = await this.githubService.checkConflicts(token, owner, repo, pullNumber);
      const hasConflict = resData.hasConflicts;
      
      let message: string | undefined;
      if (hasConflict) {
        if (Array.isArray(resData.conflictingFiles) && resData.conflictingFiles.length > 0) {
          message = `🚨 Conflicting files detected (${resData.conflictingFiles.length} file${resData.conflictingFiles.length > 1 ? 's' : ''}):\n\n` + resData.conflictingFiles.map((f: string) => `• ${f}`).join('\n');
        } else {
          const changedFiles = typeof resData.changedFiles === 'number' ? ` GitHub reports ${resData.changedFiles} changed file${resData.changedFiles === 1 ? '' : 's'}, but does not identify the exact conflicting file(s).` : '';
          message = `🚨 Git merge conflict detected against target branch.${changedFiles} Please update the branch locally to inspect and resolve it.`;
        }
      } else if (!message) {
        message = `✅ No merge conflicts! The branch is clean and ready to merge.`;
      }

      return { hasConflict, message };
    } catch (error: any) {
      console.error('[BFF GitHubAPI] Error checking conflicts:', error.response?.status, error.response?.data || error.message);
      return { hasConflict: false, message: `Could not inspect conflict: ${error.response?.data?.error || error.message}` };
    }
  }

  /** A client with the Settings token, or null when there is none. */
  async client(): Promise<GitHubClient | null> {
    const auth = await this.getAuth();
    return auth.hasToken ? new GitHubClient(auth.headers.Authorization.replace('Bearer ', '')) : null;
  }

  /** Whether a pull request is still open, and its head commit; throws when there is no token or GitHub refuses. */
  async pullState(owner: string, repo: string, pullNumber: number): Promise<{ open: boolean; headSha: string; base: string }> {
    const auth = await this.getAuth();
    if (!auth.hasToken) throw new Error('GitHub token is not configured in Settings');
    const pull = await new GitHubClient(auth.headers.Authorization.replace('Bearer ', ''), { priority: true }).getPRStatus(owner, repo, pullNumber);
    return { open: pull?.state === 'open' && !pull?.merged_at, headSha: String(pull?.head?.sha ?? ''), base: String(pull?.base?.ref ?? '') };
  }

  /** When a commit was made; null when GitHub does not say. Throws when there is no token. */
  async commitAt(owner: string, repo: string, sha: string): Promise<Date | null> {
    const auth = await this.getAuth();
    if (!auth.hasToken) throw new Error('GitHub token is not configured in Settings');
    const date = await new GitHubClient(auth.headers.Authorization.replace('Bearer ', ''), { priority: true }).getCommitDate(owner, repo, sha);
    return date ? new Date(date) : null;
  }

  /** Pull requests of others the owner reviewed since a day, in the configured repos; [] without a token or repos. */
  async reviewedByMe(since: string): Promise<Array<{ title: string; url: string; owner: string; repo: string; number: number }>> {
    const auth = await this.getAuth();
    const repos = auth.repos.split(',').map((repo: string) => repo.trim()).filter(Boolean);
    if (!auth.hasToken || !repos.length) return [];
    const items = await new GitHubClient(auth.headers.Authorization.replace('Bearer ', '')).searchReviewedByMe(repos, since);
    return items.map((item: any) => {
      const [owner, repo] = String(item.repository_url || '').split('/').slice(-2);
      return { title: String(item.title || ''), url: String(item.html_url || ''), owner, repo, number: Number(item.number) };
    }).filter((item: { owner: string; repo: string; number: number }) => item.owner && item.repo && item.number > 0);
  }

  /** The GitHub login of the token's account; throws when there is no token or GitHub does not name it. */
  async viewerLogin(): Promise<string> {
    const auth = await this.getAuth();
    if (!auth.hasToken) throw new Error('GitHub token is not configured in Settings');
    if (!this.login) this.login = String((await new GitHubClient(auth.headers.Authorization.replace('Bearer ', '')).validateCredentials())?.login ?? '');
    if (!this.login) throw new Error('GitHub did not name the token account');
    return this.login;
  }

  /** Links of the open docs-sync pull requests that ask the developer's review, in the configured repos; throws without a token. */
  async docsSyncForMe(): Promise<string[]> {
    const auth = await this.getAuth();
    if (!auth.hasToken) throw new Error('GitHub token is not configured in Settings');
    const repos = auth.repos.split(',').map((repo: string) => repo.trim()).filter(Boolean);
    if (!repos.length) return [];
    const items = await new GitHubClient(auth.headers.Authorization.replace('Bearer ', '')).searchDocsSyncForMe(repos);
    return items.filter((item: any) => isDocsSyncPull({ title: String(item.title || '') }) && item.html_url).map((item: any) => String(item.html_url));
  }

  /** The owner's standing vote on a pull request; null when none. Throws when there is no token or GitHub refuses. */
  async myVote(owner: string, repo: string, pullNumber: number): Promise<'APPROVED' | 'CHANGES_REQUESTED' | null> {
    const auth = await this.getAuth();
    if (!auth.hasToken) throw new Error('GitHub token is not configured in Settings');
    const client = new GitHubClient(auth.headers.Authorization.replace('Bearer ', ''));
    if (!this.login) this.login = String((await client.validateCredentials())?.login ?? '');
    if (!this.login) throw new Error('GitHub did not name the token account');
    return reviewerVote(await client.getReviews(owner, repo, pullNumber), this.login);
  }

  /** Submits an APPROVE review; throws when there is no token or GitHub refuses. */
  async approvePullRequest(owner: string, repo: string, pullNumber: number) {
    const auth = await this.getAuth();
    if (!auth.hasToken) throw new Error('GitHub token is not configured in Settings');
    await new GitHubClient(auth.headers.Authorization.replace('Bearer ', ''), { priority: true }).approvePullRequest(owner, repo, pullNumber);
  }

  /** Merges a pull request at `sha`; GitHub's refusal is the message. Throws when there is no token. */
  async mergePullRequest(owner: string, repo: string, pullNumber: number, method: 'merge' | 'squash' | 'rebase', sha: string): Promise<{ merged: boolean; message: string }> {
    const auth = await this.getAuth();
    if (!auth.hasToken) throw new Error('GitHub token is not configured in Settings');
    return new GitHubClient(auth.headers.Authorization.replace('Bearer ', ''), { priority: true }).mergePullRequest(owner, repo, pullNumber, method, sha);
  }

  /** When a pull request merged; null when it has not. Throws when there is no token or GitHub refuses. */
  async mergedAt(owner: string, repo: string, pullNumber: number): Promise<Date | null> {
    const auth = await this.getAuth();
    if (!auth.hasToken) throw new Error('GitHub token is not configured in Settings');
    const pull = await new GitHubClient(auth.headers.Authorization.replace('Bearer ', '')).getPRStatus(owner, repo, pullNumber);
    return pull?.merged_at ? new Date(pull.merged_at) : null;
  }

  /** Marks a draft pull request ready for review; false when it was not a draft. Throws when there is no token or GitHub refuses. */
  async markReadyForReview(owner: string, repo: string, pullNumber: number): Promise<boolean> {
    const auth = await this.getAuth();
    if (!auth.hasToken) throw new Error('GitHub token is not configured in Settings');
    return new GitHubClient(auth.headers.Authorization.replace('Bearer ', ''), { priority: true }).markReadyForReview(owner, repo, pullNumber);
  }

  /** DOCK issues of the repo; without a token it answers `tokenMissing` and never calls GitHub. */
  async listDockIssues(filter: 'OPEN' | 'CLOSED' | 'MINE') {
    const auth = await this.getAuth();
    if (!auth.hasToken) return { tokenMissing: true, viewer: null, issues: [] };
    const client = new GitHubClient(auth.headers.Authorization.replace('Bearer ', ''));
    const repo = issuesRepo();
    try {
      const viewer: string | null = filter === 'MINE' ? ((await client.validateCredentials()).login ?? null) : null;
      if (filter === 'MINE' && !viewer) return { tokenMissing: false, viewer: null, issues: [] };
      const items = filter === 'MINE' ? await client.listIssues(repo, 'all', viewer ?? undefined) : await client.listIssues(repo, filter === 'OPEN' ? 'open' : 'closed');
      return { tokenMissing: false, viewer, issues: items.map(toDockIssue) };
    } catch (error) {
      throw dockIssueError(error);
    }
  }

  async getDockIssue(number: number) {
    const auth = await this.getAuth();
    if (!auth.hasToken) return null;
    const found = await new GitHubClient(auth.headers.Authorization.replace('Bearer ', '')).getIssue(issuesRepo(), number).catch((error: any) => {
      if (error.response?.status === 404) return null;
      throw dockIssueError(error);
    });
    if (!found || found.issue.pull_request) return null;
    const { issue, comments } = found;
    return {
      ...toDockIssue(issue),
      commentList: comments.map((comment: any) => ({
        id: String(comment.id),
        author: { login: comment.user?.login ?? 'ghost', avatarUrl: comment.user?.avatar_url ?? '' },
        createdAt: comment.created_at,
        body: comment.body ?? '',
      })),
    };
  }

  /** Opens an issue; throws when there is no token or GitHub refuses. */
  async createDockIssue(title: string, body: string) {
    const auth = await this.getAuth();
    if (!auth.hasToken) throw new Error('GitHub token is not configured in Settings');
    const created = await new GitHubClient(auth.headers.Authorization.replace('Bearer ', ''), { priority: true }).createIssue(issuesRepo(), title, body);
    return { number: created.number, url: created.html_url };
  }

  /** The quota of the Settings token as the last GitHub response said; nothing known reads as not limited. */
  async quota(): Promise<GitHubQuotaState> {
    const auth = await this.getAuth();
    if (!auth.hasToken) return { limited: false, remaining: null, resetAt: null };
    return githubQuotaOf(auth.headers.Authorization.replace('Bearer ', ''));
  }

  async getNeedsAttention() {
    try {
      const auth = await this.getAuth();
      if (!auth.hasToken || !auth.repos) return [];
      const items = await this.githubService.getNeedsAttention(
        auth.headers.Authorization.replace('Bearer ', ''),
        auth.repos.split(',').map((repo: string) => repo.trim()).filter(Boolean),
      );
      if (!Array.isArray(items)) return [];

      return items.flatMap((item: any) => (item.problems as PullRequestProblem[]).map((type) => ({
        id: `${item.id}-${type}`,
        type,
        message: `${PROBLEM_LABEL[type]} on PR #${item.number}: ${item.title}`,
        ticketKey: item.ticketKey || null,
        prUrl: item.url || '',
        owner: item.owner || null,
        repo: item.repo || null,
        pullNumber: item.number || null,
      })));
    } catch (error: any) {
      console.error('[BFF GitHubAPI] Error getting needs attention:', error.response?.status, error.response?.data || error.message);
      return [];
    }
  }

  async validateGitHub(token?: string) {
    try {
      const stored = await this.getAuth();
      const candidate = token || stored.headers.Authorization.replace('Bearer ', '');
      if (!candidate) throw new Error('GitHub token is required');
      await this.githubService.validateCredentials(candidate);
      return { success: true, message: 'GitHub token valid & connected!' };
    } catch (error: any) {
      const errDetail = error.response?.data?.error || error.message || 'GitHub token invalid';
      console.error(`[BFF] GitHub validation error (${error.response?.status}):`, errDetail);
      return { success: false, message: `GitHub failed: ${errDetail}` };
    }
  }

  async listRepositories(overrideToken?: string) {
    try {
      let token = overrideToken;
      if (!token) {
        const auth = await this.getAuth();
        token = auth.headers.Authorization?.replace('Bearer ', '');
      }
      if (!token) return [];
      return await this.githubService.listRepositories(token);
    } catch (error: any) {
      console.error('[BFF] Error listing repos:', error.response?.status, error.response?.data || error.message);
      return [];
    }
  }
}
