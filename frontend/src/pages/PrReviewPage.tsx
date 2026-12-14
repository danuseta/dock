import React, { useState } from 'react';
import { useQuery } from '@apollo/client';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { GET_PR_REVIEW } from '../graphql/queries';
import { LoadingSkeleton } from '../components/LoadingSkeleton';
import { Button, Page, PageHeader } from '../components/ui';
import { cn } from '../lib/cn';
import { ago, wibTime } from '../lib/discordThreads';
import { PR_REVIEW_REFRESH_MS, PR_REVIEW_SECTIONS, approvalDots, ciLabel, type PrReview, type PrReviewRow } from '../lib/prReview';
import { isInitialQueryLoading } from '../lib/queryPolicy';

interface PrReviewPageProps { onTicketClick: (key: string) => void }

const Row: React.FC<{ row: PrReviewRow; now: Date; onTicketClick: (key: string) => void }> = ({ row, now, onTicketClick }) => {
  const dots = approvalDots(row);
  return (
    <li className="flex items-start gap-3 border-t border-border py-3 first:border-t-0">
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-2 font-mono text-[0.68rem] font-bold text-secondary-foreground" title={row.author ?? undefined} aria-hidden="true">{row.initials}</span>
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-baseline gap-2 text-sm">
          {row.ticket && <button type="button" onClick={() => onTicketClick(row.ticket as string)} className="shrink-0 font-mono text-xs font-bold text-accent hover:underline max-[760px]:min-h-11">{row.ticket}</button>}
          <span className="truncate font-medium" title={row.title}>{row.title}</span>
        </p>
        <p className="mt-0.5 text-pretty text-[0.8rem] text-secondary-foreground">{row.sentence}</p>
        <p className={cn('mt-0.5 font-mono text-[0.68rem]', row.checks === 'passing' ? 'text-status-merged' : row.checks === 'failing' ? 'text-status-conflict' : row.checks === 'pending' ? 'text-status-warn' : 'text-muted-foreground')}>{ciLabel(row.checks)}</p>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        {dots.length > 0 && (
          <span className="inline-flex gap-1" role="img" aria-label={`${row.approvals} of ${row.required} approved`} title={`${row.approvals} of ${row.required} approved`}>
            {dots.map((filled, index) => <span key={index} className={cn('size-1.5 rounded-full', filled ? 'bg-secondary-foreground' : 'bg-border-glow')} />)}
          </span>
        )}
        <span className={cn('w-10 text-right font-mono text-xs tabular-nums', row.overdue ? 'font-bold text-status-warn' : 'text-muted-foreground')} title={`Waiting since ${wibTime(row.waitingSince)}`}>{ago(row.waitingSince, now)}</span>
        <div className="flex w-[76px] flex-col items-end">
          {row.prUrl && <a href={row.prUrl} target="_blank" rel="noreferrer" className="inline-flex w-[76px] items-center justify-end gap-1 text-xs text-accent hover:underline max-[760px]:min-h-11">Open PR<ExternalLink size={12} aria-hidden="true" /></a>}
          <a href={row.threadUrl} target="_blank" rel="noreferrer" className="inline-flex w-[76px] items-center justify-end gap-1 text-xs text-accent hover:underline max-[760px]:min-h-11">Thread<ExternalLink size={12} aria-hidden="true" /></a>
        </div>
      </div>
    </li>
  );
};

/** Pull requests from #pull-request and GitHub: what waits on the owner, and the owner's that wait on others. */
const PrReviewPage: React.FC<PrReviewPageProps> = ({ onTicketClick }) => {
  const { data, loading, error, refetch } = useQuery<{ prReview: PrReview }>(GET_PR_REVIEW, { fetchPolicy: 'cache-and-network', pollInterval: PR_REVIEW_REFRESH_MS });
  const [refreshing, setRefreshing] = useState(false);
  const review = data?.prReview;

  if (isInitialQueryLoading(loading, data)) return <Page width="medium"><LoadingSkeleton /></Page>;

  const now = new Date();
  const refresh = async () => {
    setRefreshing(true);
    try { await refetch(); } finally { setRefreshing(false); }
  };
  const updated = [review?.syncedAt && `Discord ${wibTime(review.syncedAt)}`, review?.githubAt && `GitHub ${wibTime(review.githubAt)}`].filter(Boolean).join(' · ');

  return (
    <Page width="medium">
      <PageHeader>
        <div>
          <h1 className="text-balance font-display text-3xl font-black">PR Review</h1>
          <p className="mt-1 text-pretty text-secondary-foreground">From GitHub and #pull-request{updated ? ` · updated ${updated}` : ''}</p>
        </div>
        <Button onClick={() => void refresh()} disabled={refreshing}><RefreshCw size={16} className={cn(refreshing && 'animate-spin motion-reduce:animate-none')} aria-hidden="true" />{refreshing ? 'Checking...' : 'Refresh'}</Button>
      </PageHeader>

      {(error || review?.error) && <p className="mb-4 text-pretty text-sm text-status-conflict" role="alert">{review?.error ?? error?.message}</p>}
      {review && !review.configured && <p className="mb-4 text-pretty text-sm text-muted-foreground">Set up the Discord reader on the Discord page to see pull request threads.</p>}
      {review && !review.githubAt && <p className="mb-4 text-pretty text-sm text-muted-foreground">Reading approvals from GitHub; they show on the next refresh.</p>}

      {PR_REVIEW_SECTIONS.map((section) => {
        const rows = review?.[section.key] ?? [];
        return (
          <section key={section.key} className="mb-8" aria-label={section.title}>
            <h2 className="mb-1 flex items-baseline gap-2 border-b border-border pb-2 text-sm font-bold">{section.title}<span className="font-mono text-xs font-normal tabular-nums text-muted-foreground">{rows.length}</span></h2>
            {rows.length === 0
              ? <p className="py-3 text-sm text-muted-foreground">{section.empty}</p>
              : <ul>{rows.map((row) => <Row key={row.id} row={row} now={now} onTicketClick={onTicketClick} />)}</ul>}
          </section>
        );
      })}
      <p className="text-pretty text-xs text-muted-foreground">Longest wait first. A wait over a day is marked. An LGTM written in Discord without a GitHub approval is said on the row.</p>
    </Page>
  );
};

export default PrReviewPage;
