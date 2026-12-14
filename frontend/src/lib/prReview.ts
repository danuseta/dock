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
  linkLabel: string;
  checks: string;
  threadUrl: string;
  prUrl: string | null;
}

export interface PrReview {
  configured: boolean;
  syncedAt: string | null;
  githubAt: string | null;
  githubLogin: string | null;
  error: string | null;
  waitingOnYou: PrReviewRow[];
  yoursWaiting: PrReviewRow[];
  yoursComments: PrReviewRow[];
}

export const PR_REVIEW_REFRESH_MS = 60_000;

export const PR_REVIEW_SECTIONS = [
  { key: 'waitingOnYou', title: 'Waiting on you', empty: 'Nothing waits on your review.' },
  { key: 'yoursWaiting', title: 'Yours, waiting on others', empty: 'None of your pull requests is short of approvals.' },
  { key: 'yoursComments', title: 'Yours, with comments', empty: 'No comments or conflicts to answer.' },
] as const;

export const ciLabel = (checks: string) =>
  checks === 'passing' ? 'CI passing' : checks === 'pending' ? 'checks running' : checks === 'failing' ? 'CI failing' : 'No CI';

/** The sidebar badge: pull requests waiting on the owner. */
export const waitingOnYouCount = (review: PrReview | null | undefined) => review?.waitingOnYou.length ?? 0;

/** One dot per approval the thread needs, filled for each approval it has. */
export const approvalDots = (row: Pick<PrReviewRow, 'approvals' | 'required'>) =>
  Array.from({ length: Math.max(row.required, 0) }, (_, index) => index < row.approvals);
