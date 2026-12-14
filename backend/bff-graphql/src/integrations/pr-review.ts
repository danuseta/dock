import { DEFAULT_SLOTS, ON_IT } from './discord-reader';
import type { ThreadRow } from './discord-threads';
import { slotsFor } from './pr-followup';
import { combineChecks, type ChecksState } from './pr-signals';
import { nameWords } from './review-findings';

export interface PullReviewEntry { login: string; state: string; at: string; commitId: string | null }
export interface PullReviewState {
  url: string;
  state: 'open' | 'merged' | 'closed';
  draft: boolean;
  mergeable: boolean | null;
  headSha: string;
  updatedAt: string;
  author: string;
  checks: ChecksState;
  reviews: PullReviewEntry[];
}
export interface AutoReviewFact { status: string; round: number }
export interface TicketFact { status: string | null; issueType: string | null }
export interface PrReviewMe { discordId: string; webhookId: string | null; githubLogin: string | null }

export interface PrReviewInput {
  rows: ThreadRow[];
  me: PrReviewMe;
  pulls: Record<string, PullReviewState>;
  tickets: Map<string, TicketFact>;
  autoReviews: Map<string, AutoReviewFact>;
  isSettled(status: string | null): boolean;
  now: Date;
}

export interface PrReviewRow {
  id: string;
  ticket: string | null;
  title: string;
  author: string | null;
  initials: string;
  sentence: string;
  waitingSince: string;
  overdue: boolean;
  approvals: number;
  required: number;
  link: string;
  linkLabel: 'Open PR' | 'Thread';
  threadUrl: string;
  prUrl: string | null;
  checks: ChecksState;
}

export interface PrReviewSections { waitingOnYou: PrReviewRow[]; yoursWaiting: PrReviewRow[]; yoursComments: PrReviewRow[] }

const LGTM = /\blgtm\b/i;
const ONE_APPROVAL = /\[(?:UAT\s?Fix|HOTFIX)\]/i;
const TWO_ASKED = /(?:^|\s)-2(?=\s|$)/;
export const OVERDUE_MS = 24 * 3600 * 1000;

export function ago(at: string, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(at)) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  const days = Math.floor(minutes / 1440);
  return days === 1 ? 'a day ago' : `${days} days ago`;
}

export const initialsOf = (name: string | null) => (name ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0].toUpperCase()).join('') || '?';

/** Approvals a pull request thread needs: the -1 or -2 it asked, else one for a [UAT Fix], [HOTFIX] or Bug, else two. */
export function requiredApprovals(row: Pick<ThreadRow, 'slots' | 'title' | 'messages' | 'tags'>, issueTypes: Array<string | null>): number {
  if (row.slots !== DEFAULT_SLOTS) return row.slots;
  if (row.tags.some((tag) => tag.trim() === '-2') || row.messages.some((message) => TWO_ASKED.test(message.text))) return DEFAULT_SLOTS;
  if (ONE_APPROVAL.test(row.title)) return 1;
  return issueTypes.length > 0 && slotsFor(issueTypes) === '-1' ? 1 : DEFAULT_SLOTS;
}

interface Vote { login: string; state: 'APPROVED' | 'CHANGES_REQUESTED'; at: string; commitId: string | null }

/** Each reviewer's latest approving or requesting review, by lower-case login; a dismissal withdraws it. */
export function standingVotes(reviews: PullReviewEntry[]): Map<string, Vote> {
  const votes = new Map<string, Vote>();
  for (const review of [...reviews].sort((a, b) => a.at.localeCompare(b.at))) {
    const key = review.login.toLowerCase();
    const state = review.state.toUpperCase();
    if (state === 'APPROVED' || state === 'CHANGES_REQUESTED') votes.set(key, { login: review.login, state, at: review.at, commitId: review.commitId });
    else if (state === 'DISMISSED') votes.delete(key);
  }
  return votes;
}

/** A GitHub login and a Discord name of one person: a name word of three letters or more inside the login. */
export const samePerson = (login: string, name: string) => {
  const lower = login.toLowerCase();
  return nameWords(name).some((word) => lower.includes(word) || (lower.length >= 3 && word.includes(lower)));
};

const displayName = (login: string, names: string[]) => {
  const matches = names.filter((name) => samePerson(login, name));
  return matches.length === 1 ? matches[0] : login;
};

const latest = (times: string[]) => times.slice().sort().pop() as string;
const sentence = (parts: string[]) => parts.filter(Boolean).map((part) => part.replace(/\.$/, '')).join('. ').concat('.');
const listNames = (names: string[]) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

function dockVerdict(fact: AutoReviewFact | undefined): string {
  if (!fact) return '';
  if (fact.status === 'running' || fact.status === 'deciding') return `DOCK is reviewing round ${fact.round}`;
  if (fact.status === 'lgtm') return `DOCK approved round ${fact.round}`;
  if (fact.status === 'clean') return `DOCK found nothing in round ${fact.round}, your LGTM is next`;
  if (fact.status === 'blockers') return `DOCK found blockers in round ${fact.round}`;
  if (fact.status === 'failed') return `DOCK review failed in round ${fact.round}`;
  return '';
}

const stripTicket = (title: string, ticket: string | null) => (ticket
  ? title.replace(new RegExp(`\\[?${ticket}\\]?`, 'i'), '').replace(/^\s*[-:|·]\s*/, '').replace(/\s{2,}/g, ' ').trim() || title
  : title);

/** The PR Review page: pull request threads sorted into waiting on the owner, the owner's waiting on others and the owner's with comments. */
export function buildPrReview(input: PrReviewInput): PrReviewSections {
  const { me, now } = input;
  const myLogin = me.githubLogin?.toLowerCase() ?? null;
  const sections: PrReviewSections = { waitingOnYou: [], yoursWaiting: [], yoursComments: [] };
  for (const row of input.rows) {
    if (row.kind !== 'pr' || row.state === 'CLOSED') continue;
    const facts = row.tickets.map((key) => input.tickets.get(key));
    if (row.tickets.length > 0 && facts.every((fact) => fact && input.isSettled(fact.status))) continue;
    const urls = row.posterPrs?.length ? row.posterPrs : row.prs;
    const known = urls.map((url) => input.pulls[url]).filter((pull): pull is PullReviewState => Boolean(pull));
    const open = known.filter((pull) => pull.state === 'open');
    if (known.length > 0 && open.length === 0) continue;

    const authors = new Set(open.map((pull) => pull.author.toLowerCase()));
    const votes = open.map((pull) => standingVotes(pull.reviews));
    const approvers = new Map<string, { login: string; at: string }>();
    for (const [key, vote] of votes[0] ?? []) {
      if (vote.state !== 'APPROVED' || authors.has(key) || !votes.every((each) => each.get(key)?.state === 'APPROVED')) continue;
      approvers.set(key, { login: vote.login, at: latest(votes.map((each) => (each.get(key) as Vote).at)) });
    }
    const changes = new Map<string, { login: string; at: string; stale: boolean }>();
    open.forEach((pull, index) => {
      for (const [key, vote] of votes[index]) {
        if (vote.state !== 'CHANGES_REQUESTED' || authors.has(key)) continue;
        const was = changes.get(key);
        changes.set(key, { login: vote.login, at: was && was.at > vote.at ? was.at : vote.at, stale: (was?.stale ?? false) || vote.commitId !== pull.headSha });
      }
    });
    const comments = open.flatMap((pull) => pull.reviews.filter((review) => review.state.toUpperCase() === 'COMMENTED' && review.commitId === pull.headSha && !authors.has(review.login.toLowerCase())));
    const conflict = open.some((pull) => pull.mergeable === false);
    const failing = open.some((pull) => pull.checks === 'failing');

    const ticket = row.tickets[0] ?? null;
    const required = requiredApprovals(row, facts.map((fact) => fact?.issueType ?? null));
    const people = [...new Set([...row.messages.filter((message) => !message.webhookId).map((message) => message.author), ...row.onIt])];
    const who = (login: string) => displayName(login, people);
    const approverLogins = [...approvers.values()].map((approver) => approver.login);
    const approved = (name: string) => approverLogins.some((login) => samePerson(login, name));
    const lgtmOnly = [...new Set(row.messages.filter((message) => !message.webhookId && !message.mine && message.authorId !== row.createdById && LGTM.test(message.text)).map((message) => message.author))].filter((name) => !approved(name));
    const lgtmPart = lgtmOnly.length ? `${listNames(lgtmOnly)} wrote LGTM in Discord without a GitHub approval` : '';
    const prUrl = open[0]?.url ?? urls[0] ?? null;
    const base = { id: row.id, ticket, title: stripTicket(row.title, ticket), author: row.createdBy, initials: initialsOf(row.createdBy), approvals: approvers.size, required };
    const make = (parts: string[], waitingSince: string, toPr: boolean): PrReviewRow => ({
      ...base,
      sentence: sentence(parts),
      waitingSince,
      overdue: now.getTime() - Date.parse(waitingSince) > OVERDUE_MS,
      link: toPr && prUrl ? prUrl : row.url,
      linkLabel: toPr && prUrl ? 'Open PR' : 'Thread',
      threadUrl: row.url,
      prUrl,
      checks: combineChecks(...open.map((pull) => pull.checks)),
    });
    const verdict = dockVerdict(open.map((pull) => input.autoReviews.get(pull.url)).find(Boolean));
    const countPart = `${approvers.size} of ${required} approved`;
    const mine = row.createdById === me.discordId || (Boolean(me.webhookId) && row.createdById === me.webhookId);

    if (!mine) {
      const claim = row.ownClaim ?? null;
      const asked = row.state === 'REVIEW_ASKED';
      const iApproved = Boolean(myLogin && approvers.has(myLogin));
      const myChanges = myLogin ? changes.get(myLogin) : undefined;
      if (!(asked || claim) || iApproved || (myChanges && !myChanges.stale)) continue;
      const myComments = Boolean(myLogin && open.some((pull) => pull.reviews.some((review) => review.login.toLowerCase() === myLogin)));
      const authorName = row.createdBy ?? 'The author';
      const lead = myChanges ? `You asked for changes ${ago(myChanges.at, now)} and ${authorName} pushed again since`
        : claim ? (myComments ? `You said on it ${ago(claim.at, now)} and left comments, no approval yet` : `You said on it ${ago(claim.at, now)} and have not reviewed yet`)
          : `${row.why} ${ago(row.mentionedAt ?? row.createdAt, now)}`;
      sections.waitingOnYou.push(make([lead, verdict, conflict ? 'Has a merge conflict' : '', failing ? 'CI is failing' : '', lgtmPart, countPart], claim?.at ?? row.mentionedAt ?? row.createdAt, true));
      continue;
    }

    const asked = [...changes.values()].filter((change) => !change.stale);
    const commenters = new Map<string, string[]>();
    for (const review of comments) commenters.set(review.login, [...(commenters.get(review.login) ?? []), review.at]);
    const threadComment = row.state === 'FLOW_5';
    if (asked.length || commenters.size || conflict || threadComment) {
      const parts = [
        asked.length ? `${listNames(asked.map((change) => who(change.login)))} asked for changes ${ago(latest(asked.map((change) => change.at)), now)}` : '',
        ...[...commenters].map(([login, times]) => `${who(login)} left ${times.length} comment${times.length === 1 ? '' : 's'} ${ago(latest(times), now)}`),
        threadComment && !asked.length && !commenters.size ? `${row.why} ${ago(row.lastActivity, now)}` : '',
        verdict,
        conflict ? 'Has a merge conflict' : '',
        failing ? 'CI is failing' : '',
        lgtmPart,
        countPart,
      ];
      const times = [...asked.map((change) => change.at), ...comments.map((review) => review.at)];
      const since = times.length ? times.sort()[0] : threadComment ? row.lastActivity : row.createdAt;
      sections.yoursComments.push(make(parts, since, true));
      continue;
    }
    if (approvers.size >= required) continue;
    const onItAt = (name: string) => row.messages.filter((message) => message.author === name && ON_IT.test(message.text)).map((message) => message.at).pop();
    const pending = row.onIt.filter((name) => !approved(name));
    const parts = [
      ...[...approvers.values()].map((approver) => `${who(approver.login)} approved ${ago(approver.at, now)}`),
      ...pending.map((name) => {
        const at = onItAt(name);
        return `${name} said on it${at ? ` ${ago(at, now)}` : ''} and has not reviewed`;
      }),
      !approvers.size && !pending.length ? 'Nobody said on it yet' : '',
      verdict,
      lgtmPart,
      `${approvers.size} of ${required}`,
    ];
    sections.yoursWaiting.push(make(parts, row.createdAt, false));
  }
  const oldestFirst = (a: PrReviewRow, b: PrReviewRow) => a.waitingSince.localeCompare(b.waitingSince) || a.id.localeCompare(b.id);
  sections.waitingOnYou.sort(oldestFirst);
  sections.yoursWaiting.sort(oldestFirst);
  sections.yoursComments.sort(oldestFirst);
  return sections;
}
