import React, { useMemo, useState } from 'react';
import { useQuery } from '@apollo/client';
import { Plus, Search } from 'lucide-react';
import { GET_LIBRARY_AGENTS } from '../../graphql/queries';
import { Button, Card, Input } from '../../components/ui';
import { LoadingSkeleton } from '../../components/LoadingSkeleton';
import { cn } from '../../lib/cn';
import { CHAT_MACHINE } from '../../chat/messages';
import { filterAgents, filterCounts, type AgentForm, type LibraryAgent, type LibraryFilter } from './libraryLogic';
import { AgentEditor } from './AgentEditor';
import { DuetAgentDetail } from './DuetAgentDetail';
import { AgentReview } from './AgentReview';
import { AgentCard } from './AgentCard';
import { KitConflicts } from './KitConflicts';

const FILTERS: Array<[LibraryFilter, string]> = [['all', 'All'], ['kit', 'SOUS kit'], ['custom', 'Custom'], ['guard', 'Needs a guard']];

type Screen = { name: 'list' } | { name: 'duet' } | { name: 'merge'; path: string } | { name: 'edit'; slug: string | null; initial?: { form: AgentForm; avatar: File | null } } | { name: 'review'; form: AgentForm; avatar: File | null };

/** Agents > Library: every agent file of the workspace, opened in the editor, saved through the review screen. */
export const AgentsLibrary: React.FC = () => {
  const [screen, setScreen] = useState<Screen>(() => (new URLSearchParams(window.location.search).get('agent') === 'duet' ? { name: 'duet' } : { name: 'list' }));
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [query, setQuery] = useState('');
  const { data, loading, error, refetch } = useQuery<{ libraryAgents: LibraryAgent[] }>(GET_LIBRARY_AGENTS, {
    variables: { machine: CHAT_MACHINE },
    fetchPolicy: 'cache-and-network',
    skip: screen.name !== 'list',
  });
  const agents = useMemo(() => data?.libraryAgents ?? [], [data]);
  const counts = filterCounts(agents);
  const shown = filterAgents(agents, filter, query);

  if (screen.name === 'duet') return <DuetAgentDetail onBack={() => setScreen({ name: 'list' })} />;
  if (screen.name === 'edit') {
    return <AgentEditor slug={screen.slug} known={agents.map((agent) => agent.slug)} onBack={() => setScreen({ name: 'list' })} onReview={(form, avatar) => setScreen({ name: 'review', form, avatar })} onDeleted={() => { setScreen({ name: 'list' }); void refetch(); }} initial={screen.initial} />;
  }
  if (screen.name === 'merge') {
    return <KitConflicts editing={screen.path} onEdit={(path) => setScreen(path ? { name: 'merge', path } : { name: 'list' })} />;
  }
  if (screen.name === 'review') {
    return <AgentReview form={screen.form} avatar={screen.avatar} onBack={() => setScreen({ name: 'edit', slug: screen.form.create ? null : screen.form.slug, initial: { form: screen.form, avatar: screen.avatar } })} onSaved={() => { setScreen({ name: 'list' }); void refetch(); }} />;
  }

  return (
    <section aria-label="Agent library">
      <KitConflicts editing={null} onEdit={(path) => { if (path) setScreen({ name: 'merge', path }); }} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1 max-w-sm">
          <Search size={14} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search agents" aria-label="Search agents" className="pl-9" />
        </div>
        <div className="flex flex-wrap rounded-sm border border-border bg-surface-1 p-0.5" role="group" aria-label="Agents shown">
          {FILTERS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
              className={cn('flex h-8 items-center gap-1.5 rounded-xs px-3 font-display text-xs font-semibold text-secondary-foreground transition-colors duration-150 max-[760px]:h-11', filter === id && 'bg-accent text-black')}
            >
              {label}<span className="font-mono tabular-nums opacity-70">{counts[id]}</span>
            </button>
          ))}
        </div>
        <Button size="sm" variant="primary" className="ml-auto" onClick={() => setScreen({ name: 'edit', slug: null })}><Plus size={14} aria-hidden="true" />New agent</Button>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">Saved to <span className="font-mono">~/.claude/agents/&lt;slug&gt;.md</span> on the workspace through the kit bridge.</p>
      {error && <Card className="mb-4 border-status-conflict text-status-conflict" role="alert">The agent library failed to load: {error.message}</Card>}
      {loading && agents.length === 0 && !error && <LoadingSkeleton />}
      {!loading && !error && shown.length === 0 && <Card className="text-sm text-muted-foreground">{agents.length === 0 ? 'No agent files on the workspace yet.' : 'No agent matches this filter.'}</Card>}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
        {shown.map((agent) => <AgentCard key={agent.slug} agent={agent} onOpen={() => setScreen(agent.kind === 'lead' ? { name: 'duet' } : { name: 'edit', slug: agent.slug })} />)}
      </div>
    </section>
  );
};
