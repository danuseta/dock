import React, { useState } from 'react';
import { useMutation, useQuery } from '@apollo/client';
import { FileCode, GitMerge, Wand2 } from 'lucide-react';
import { GET_MERGE_GATE, RESOLVE_CONFLICT_WITH_LIGHT } from '../../graphql/queries';
import { Button } from '../ui';
import { cn } from '../../lib/cn';
import { stageCells, waitingOn, type MergeGateView } from '../../lib/mergeGate';

const label = 'font-mono text-[0.62rem] font-bold uppercase tracking-[0.1em] text-muted-foreground';
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export const MergeGateCard: React.FC<{ ticketKey: string }> = ({ ticketKey }) => {
  const { data } = useQuery<{ mergeGate: MergeGateView }>(GET_MERGE_GATE, { variables: { key: ticketKey }, fetchPolicy: 'cache-and-network' });
  const [resolve, resolving] = useMutation<{ resolveConflictWithLight: { started: boolean; reason: string | null } }>(RESOLVE_CONFLICT_WITH_LIGHT, { refetchQueries: [{ query: GET_MERGE_GATE, variables: { key: ticketKey } }] });
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const gate = data?.mergeGate;
  if (!gate || !gate.prs.length) return null;
  const open = gate.prs.filter((pr) => pr.status === 'open' || pr.status === 'draft');
  const conflicted = open.find((pr) => pr.conflict);
  const light = gate.light;
  const start = async (pr: string) => {
    setNote(null);
    try {
      const out = (await resolve({ variables: { key: ticketKey, pr } })).data?.resolveConflictWithLight;
      setNote(out?.started ? { text: 'Sent to the light runner.', bad: false } : { text: out?.reason ?? 'The light run did not start.', bad: true });
    } catch (error) {
      setNote({ text: error instanceof Error ? error.message : 'The light run did not start.', bad: true });
    }
  };

  return (
    <section className="flex flex-col gap-2 rounded-md border border-border bg-surface-0 p-3" aria-label="Merge gate">
      <h2 className="flex flex-wrap items-center gap-1.5 font-display text-sm font-bold">
        <GitMerge size={14} aria-hidden="true" />Merge gate
        <span className="font-mono text-xs font-normal text-muted-foreground">needs {gate.needed} · {waitingOn(gate)}</span>
      </h2>
      {open.map((pr) => (
        <dl key={pr.url} className="grid grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] gap-x-3 gap-y-1 border-t border-border pt-2 text-xs first-of-type:border-t-0">
          <dt className="text-muted-foreground">PR</dt><dd><a href={pr.url} target="_blank" rel="noreferrer" className="text-accent hover:underline">{(pr.side ?? 'PR').toUpperCase()} #{pr.number}</a> {pr.status === 'draft' ? 'draft' : 'open'}</dd>
          <dt className="text-muted-foreground">CI</dt><dd className={cn(pr.checks === 'passing' ? 'text-status-merged' : pr.checks === 'failing' ? 'text-status-conflict' : 'text-status-warn')}>{pr.checks ?? 'unknown'}</dd>
          <dt className="text-muted-foreground">Approvals from distinct reviewers</dt><dd>{pr.approvals} / {gate.needed}{pr.reviewers.length ? ` · ${pr.reviewers.join(', ')}` : ''}</dd>
          <dt className="text-muted-foreground">Conflict with develop</dt><dd className={cn(pr.conflict ? 'text-status-conflict' : '')}>{pr.conflict === null ? 'unknown' : pr.conflict ? `yes${light?.state === 'running' && light.pr === pr.url ? ' · light runner on it' : ''}` : 'no'}</dd>
        </dl>
      ))}
      <p className="text-xs text-muted-foreground">When the conflict is gone and CI passes: merge, then move to UAT MERGED.</p>
      {conflicted && light?.state !== 'running' && (
        <Button size="sm" variant="ghost" className="self-start" onClick={() => void start(conflicted.url)} disabled={resolving.loading}>
          <Wand2 size={13} aria-hidden="true" />{resolving.loading ? 'Sending…' : 'Resolve with light runner'}
        </Button>
      )}
      {light && (
        <div className="flex flex-col gap-1.5 border-t border-border pt-2">
          <p className={label}>Light run · resolve conflict · started {hhmm(light.startedAt)}{light.result ? ` · ${light.result}` : ''}</p>
          <ol className="flex flex-wrap gap-1" aria-label="Light run stages">
            {stageCells(light).map((cell) => (
              <li key={cell.name} className={cn('rounded-xs border px-2 py-1 font-mono text-[0.7rem]', cell.state === 'done' ? 'border-accent bg-accent-dim' : cell.state === 'now' ? 'border-status-warn/50 text-status-warn' : 'border-border text-muted-foreground')}>{cell.name} {cell.time}</li>
            ))}
          </ol>
          {light.files.map((file) => <p key={file} className="flex items-center gap-1 font-mono text-[0.7rem]"><FileCode size={12} aria-hidden="true" />{file}</p>)}
          <p className="text-xs text-muted-foreground">Merge, not rebase · no force push · verifier and browser check cover only the changed files · failed tests are not pushed</p>
        </div>
      )}
      {note && <p className={note.bad ? 'text-xs text-status-conflict' : 'text-xs text-status-merged'} role={note.bad ? 'alert' : 'status'}>{note.text}</p>}
    </section>
  );
};
