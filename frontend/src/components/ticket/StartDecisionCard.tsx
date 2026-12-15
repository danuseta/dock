import React, { useState } from 'react';
import { useMutation, useQuery } from '@apollo/client';
import { Hand, RefreshCw } from 'lucide-react';
import { GET_DUET_START_DECISION } from '../../graphql/queries';
import { ASK_DUET_START_AGAIN, HOLD_DUET_START } from '../../graphql/mutations';
import { Badge, Button, Card, type BadgeVariant } from '../ui';
import { readBy, type StartDecisionView } from '../../duet/agenda';

const ANSWER: Record<string, { label: string; variant: BadgeVariant }> = {
  yes: { label: 'Yes', variant: 'success' },
  stacked: { label: 'Yes, stacked', variant: 'accent' },
  hold: { label: 'Hold', variant: 'warn' },
};

/** Ticket › Can it start?: Duet's one answer that the cron and a manual start both read. */
export const StartDecisionCard: React.FC<{ ticketKey: string; todo: boolean; onTicketClick?: (key: string) => void }> = ({ ticketKey, todo, onTicketClick }) => {
  const { data } = useQuery<{ duetStartDecision: StartDecisionView | null }>(GET_DUET_START_DECISION, { variables: { ticketKey }, fetchPolicy: 'cache-and-network' });
  const refetchQueries = [{ query: GET_DUET_START_DECISION, variables: { ticketKey } }];
  const [hold, holding] = useMutation(HOLD_DUET_START, { refetchQueries, awaitRefetchQueries: true });
  const [ask, asking] = useMutation(ASK_DUET_START_AGAIN, { refetchQueries, awaitRefetchQueries: true });
  const [error, setError] = useState<string | null>(null);
  const decision = data?.duetStartDecision;
  if (!decision || (!decision.answer && !todo)) return null;
  const answer = decision.answer ? ANSWER[decision.answer] : null;
  const run = (call: typeof hold) => {
    setError(null);
    call({ variables: { ticketKey } }).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'Duet could not answer'));
  };
  const busy = holding.loading || asking.loading;
  return (
    <Card className="p-4" aria-label="Can it start?">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="font-display text-sm font-bold">Can it start?</h2>
        {answer ? <Badge variant={answer.variant}>{answer.label}</Badge> : <Badge>Not decided</Badge>}
        {decision.by === 'developer' && <span className="text-xs text-muted-foreground">held by you</span>}
      </div>
      <p className="text-pretty text-xs text-muted-foreground">Duet decides once. The cron and a manual start read the same answer; without one they keep their own rule.</p>
      {decision.reason && <p className="mt-2 text-pretty text-sm">{decision.reason}</p>}
      {decision.dependsOn && (
        <p className="mt-2 text-sm text-secondary-foreground">
          Depends on{' '}
          {onTicketClick ? <button type="button" className="font-mono text-foreground hover:underline" onClick={() => onTicketClick(decision.dependsOn!)}>{decision.dependsOn}</button> : <span className="font-mono text-foreground">{decision.dependsOn}</span>}
          {decision.dependsOnStatus && <Badge className="ml-2">{decision.dependsOnStatus}</Badge>}
        </p>
      )}
      {decision.answer && <p className="mt-1 text-xs text-muted-foreground">Read by {readBy(decision)}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {decision.answer !== 'hold' && <Button size="sm" disabled={busy} onClick={() => run(hold)}><Hand size={14} aria-hidden="true" />Hold instead</Button>}
        <Button size="sm" disabled={busy} onClick={() => run(ask)}><RefreshCw size={14} aria-hidden="true" />Ask Duet again</Button>
      </div>
      {error && <p className="mt-2 text-xs text-status-conflict" role="alert">{error}</p>}
    </Card>
  );
};
