import React, { useState } from 'react';
import { useMutation, useQuery } from '@apollo/client';
import { ArrowLeft, Cpu, FileText, FlaskConical, Github, MessagesSquare, Pause, Play, Settings2, ShieldCheck, Sparkles, TerminalSquare, Ticket } from 'lucide-react';
import { Badge, Button, Card } from '../../components/ui';
import { Toast } from '../../components/Toast';
import { LoadingSkeleton } from '../../components/LoadingSkeleton';
import { Markdown } from '../../chat/Markdown';
import { agentLook } from '../../chat/activity/transcript';
import { useAgentLooksStore } from '../../stores/useAgentLooksStore';
import { cn } from '../../lib/cn';
import { hasPage, useDockMode } from '../../lib/dockMode';
import { CACHED_QUERY_OPTIONS } from '../../lib/queryPolicy';
import { GET_DUET_AGENT, GET_DUET_STATUS } from '../../graphql/queries';
import { SET_DUET_PAUSED, START_DUET } from '../../graphql/mutations';
import { DuetSettingsDialog } from '../../duet/DuetSettingsDialog';
import type { DuetAgentInfo, DuetStatus } from '../../duet/types';
import { LookAvatar } from './LookAvatar';
import { DuetPersonaCard } from './DuetPersonaCard';

const section = 'font-mono text-[0.66rem] font-bold uppercase tracking-[0.1em] text-muted-foreground';
const EVENT_ICONS = [Github, Ticket, MessagesSquare, TerminalSquare, FlaskConical, Cpu];
const errorText = (failure: unknown) => (failure instanceof Error ? failure.message : 'The request failed');

const openDuet = () => {
  window.history.pushState({}, '', '/duet');
  window.dispatchEvent(new PopStateEvent('popstate'));
};

/** Library › Duet: the lead agent's instances, runtime, events, gates, limits and instructions. */
export const DuetAgentDetail: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const mode = useDockMode();
  const look = agentLook('duet', useAgentLooksStore((state) => state.looks));
  const { data, loading, error, refetch } = useQuery<{ duetAgent: DuetAgentInfo }>(GET_DUET_AGENT, { ...CACHED_QUERY_OPTIONS, pollInterval: 30000 });
  const { data: statusData } = useQuery<{ duetStatus: DuetStatus }>(GET_DUET_STATUS, CACHED_QUERY_OPTIONS);
  const [setPaused, pausing] = useMutation(SET_DUET_PAUSED, { refetchQueries: [{ query: GET_DUET_AGENT }, { query: GET_DUET_STATUS }], awaitRefetchQueries: true });
  const [start, starting] = useMutation(START_DUET, { refetchQueries: [{ query: GET_DUET_STATUS }, { query: GET_DUET_AGENT }], awaitRefetchQueries: true });
  const [editing, setEditing] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const agent = data?.duetAgent;
  const state = statusData?.duetStatus?.state;
  const back = <div><Button size="sm" variant="ghost" onClick={onBack}><ArrowLeft size={14} aria-hidden="true" />Library</Button></div>;

  if (!agent) {
    return (
      <section aria-label="Duet agent" className="grid gap-4">
        {back}
        {error && <Card className="border-status-conflict text-status-conflict" role="alert">Duet failed to load: {error.message} <Button size="sm" className="ml-2" onClick={() => void refetch()}>Try again</Button></Card>}
        {loading && !error && <LoadingSkeleton />}
      </section>
    );
  }

  const open = () => {
    if (state === 'none') start().then(openDuet).catch((failure: unknown) => setToast({ message: errorText(failure), type: 'error' }));
    else openDuet();
  };
  const togglePause = () => setPaused({ variables: { paused: !agent.paused } })
    .then(() => setToast({ message: agent.paused ? 'Duet resumed' : 'Duet paused: no new actions until you resume', type: 'success' }))
    .catch((failure: unknown) => setToast({ message: errorText(failure), type: 'error' }));
  const { settings, limits } = agent;
  const notifications = [settings.pushNotify && 'DOCK push', settings.discordDm && 'Discord DM'].filter(Boolean).join(' · ') || 'none';

  return (
    <section aria-label="Duet agent" className="grid gap-4">
      {back}
      <Card className="flex flex-wrap items-center gap-4 p-5">
        <LookAvatar initials={look.initials} color={look.color} src={look.avatarUrl} size="lg" />
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-center gap-2 font-display text-2xl font-bold">Duet <span className="font-mono text-sm font-medium text-muted-foreground">{agent.slug}</span></h2>
          <p className="mt-1 max-w-[720px] text-pretty text-[0.95rem] text-secondary-foreground">Lead agent for one developer. Wakes on events, keeps today's plan, and runs work through the Conductor and its gates.</p>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            <Badge variant="success">Lead agent</Badge>
            <Badge>1 per developer</Badge>
            <Badge>{agent.model} · {agent.effort}</Badge>
            <Badge variant="accent">{agent.promptVersion}</Badge>
            {agent.paused ? <Badge variant="warn">Paused</Badge> : state === 'none' ? <Badge>Not set up</Badge> : <Badge variant="success">Active</Badge>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {hasPage(mode, '/duet') && <Button variant="primary" disabled={starting.loading || state === 'unavailable'} onClick={open}><Sparkles size={15} aria-hidden="true" />Open Duet</Button>}
          <Button disabled={pausing.loading || state === 'none' || state === 'unavailable'} onClick={togglePause}>{agent.paused ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}{agent.paused ? 'Resume' : 'Pause'}</Button>
          <Button variant="ghost" onClick={() => setEditing(true)}><Settings2 size={15} aria-hidden="true" />Edit settings</Button>
        </div>
      </Card>

      <DuetPersonaCard onSaved={(message, type) => setToast({ message, type })} />

      <Card className="p-5" aria-label="Authority">
        <h3 className={cn(section, 'flex items-center gap-1.5')}><ShieldCheck size={13} aria-hidden="true" />Authority</h3>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-sm">
            <thead><tr className="border-b border-border text-left text-muted-foreground"><th className="py-2 pr-4 font-semibold">Duet may</th><th className="py-2 font-semibold">Only through this gate</th></tr></thead>
            <tbody>
              {agent.authority.map((row) => (
                <tr key={row.may} className="border-b border-border last:border-b-0">
                  <td className="py-2.5 pr-4 align-top font-semibold text-foreground">{row.may}</td>
                  <td className="py-2.5 align-top text-secondary-foreground">{row.gate}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 rounded-sm border border-border bg-surface-0 px-3 py-2.5 text-sm text-secondary-foreground"><b className="font-semibold text-foreground">Owner settings:</b> Guild Master only. <b className="font-semibold text-foreground">PR reviews:</b> DOCK auto review. Duet can start the next round of a teammate's PR the owner said on it to.</p>
      </Card>

      <div className="grid gap-4 grid-cols-[minmax(0,1fr)_minmax(0,1fr)] max-[1000px]:grid-cols-1">
        <Card className="p-5">
          <h3 className={section}>Instances</h3>
          <ul className="mt-2.5 grid gap-1.5">
            {agent.instances.map((instance) => (
              <li key={instance.developer} className="flex items-center gap-3 rounded-sm border border-border bg-surface-0 px-3 py-2.5 text-sm">
                <span className={cn('size-2 flex-none rounded-full', instance.state === 'active' ? 'bg-status-merged' : instance.state === 'paused' ? 'bg-status-warn' : 'bg-muted-foreground')} aria-hidden="true" />
                <span className="w-16 font-semibold">{instance.developer}</span>
                <span className={cn('min-w-0 flex-1 truncate', instance.state === 'none' ? 'text-muted-foreground' : 'text-secondary-foreground')}>{instance.detail}</span>
              </li>
            ))}
            {agent.instances.length === 0 && <li className="text-sm text-muted-foreground">No instance yet.</li>}
          </ul>

          <h3 className={cn(section, 'mt-5')}>Runtime</h3>
          <dl className="mt-2.5 grid grid-cols-[130px_minmax(0,1fr)] gap-y-2 text-sm">
            <dt className="text-muted-foreground">Model</dt><dd className="font-mono">{settings.model}</dd>
            <dt className="text-muted-foreground">Effort</dt><dd className="font-mono">{settings.effort}</dd>
            <dt className="text-muted-foreground">Permissions</dt>
            <dd><span className="flex items-center gap-1.5 font-semibold text-status-merged"><ShieldCheck size={14} aria-hidden="true" />Read-only · actions through Conductor gates</span><span className="text-muted-foreground">The guard hook and permissions.deny still apply.</span></dd>
            <dt className="text-muted-foreground">Limits</dt><dd>max {limits.heavy} heavy sessions · {limits.qaSandboxes} QA sandboxes · start under load {limits.maxLoad}{limits.askBeforeMerge ? ' · ask before merging' : ''}</dd>
            <dt className="text-muted-foreground">Notifications</dt><dd>{notifications}</dd>
          </dl>

          <h3 className={cn(section, 'mt-5')}>Listens to</h3>
          <ul className="mt-2.5 grid grid-cols-2 gap-1.5 max-[600px]:grid-cols-1">
            {agent.events.map((event, index) => {
              const Icon = EVENT_ICONS[index % EVENT_ICONS.length];
              return <li key={event} className="flex items-center gap-2 text-sm"><Icon size={15} aria-hidden="true" className="text-secondary-foreground" />{event}</li>;
            })}
          </ul>
        </Card>

        <Card className="p-5">
          <h3 className={section}>Tools and gates</h3>
          <ul className="mt-2.5 grid gap-2">
            {agent.gates.map((gate) => (
              <li key={gate.name} className="rounded-sm border border-border bg-surface-0 px-3 py-2.5">
                <p className="text-sm font-semibold">{gate.name}</p>
                <p className="text-sm text-muted-foreground">{gate.detail}</p>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className={cn(section, 'flex items-center gap-1.5')}><FileText size={13} aria-hidden="true" />Instructions</h3>
          <span className="flex items-center gap-2 text-sm text-muted-foreground">Read-only · {agent.promptVersion}</span>
        </div>
        <div className="mt-3 max-h-[360px] overflow-y-auto rounded-sm border border-border bg-surface-0 px-4 py-3 text-sm">
          <Markdown text={agent.prompt} />
        </div>
      </Card>

      <DuetSettingsDialog open={editing} agent={agent} onClose={() => setEditing(false)} onSaved={() => setToast({ message: 'Duet settings saved', type: 'success' })} />

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </section>
  );
};
