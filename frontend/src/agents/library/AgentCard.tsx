import React from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { Badge } from '../../components/ui';
import { cn } from '../../lib/cn';
import { agentLook } from '../../chat/activity/transcript';
import { useAgentLooksStore } from '../../stores/useAgentLooksStore';
import { GUARD_PROFILES, needsGuard, titleFromSlug, type LibraryAgent } from './libraryLogic';
import { LookAvatar } from './LookAvatar';

const guardLabel = (agent: LibraryAgent) => {
  if (agent.kind === 'lead') return 'Read-only · actions through Conductor gates';
  if (needsGuard(agent)) return agent.source === 'custom' ? 'No guard profile, draft' : 'No hooks block';
  const profile = GUARD_PROFILES.find((item) => item.id === agent.guardProfile);
  return profile ? `${profile.name} profile` : 'Guarded by the kit';
};

export const AgentCard: React.FC<{ agent: LibraryAgent; onOpen: () => void }> = ({ agent, onOpen }) => {
  const rows = useAgentLooksStore((state) => state.rows);
  const row = rows.find((item) => item.slug === agent.slug);
  const look = agentLook(agent.slug, useAgentLooksStore((state) => state.looks));
  const guarded = !needsGuard(agent);
  return (
    <button type="button" onClick={onOpen} className="flex min-w-0 flex-col gap-3 rounded-md border border-border bg-surface-1 p-4 text-left shadow-card transition-colors duration-150 hover:border-border-glow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
      <span className="flex min-w-0 items-center gap-3">
        <LookAvatar initials={look.initials} color={look.color} src={look.avatarUrl} size="md" />
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-display font-semibold text-foreground">{row?.displayName || titleFromSlug(agent.slug)}</span>
          <span className="truncate font-mono text-xs text-muted-foreground">{agent.slug}</span>
        </span>
      </span>
      <span className="line-clamp-2 text-pretty text-sm text-secondary-foreground">{agent.description || 'No description'}</span>
      <span className="flex flex-wrap gap-1.5">
        <Badge>{agent.model}</Badge>
        <Badge>{agent.tools.length} tools</Badge>
        {agent.kind === 'lead' && <Badge variant="success">Lead · 1 per developer</Badge>}
        <Badge variant={agent.source === 'kit' ? 'accent' : 'neutral'}>{agent.source === 'kit' ? 'SOUS kit' : 'Custom'}</Badge>
      </span>
      <span className={cn('flex items-center gap-1.5 text-xs font-semibold', guarded ? 'text-status-merged' : 'text-status-warn')}>
        {guarded ? <ShieldCheck size={14} aria-hidden="true" /> : <ShieldAlert size={14} aria-hidden="true" />}
        {guardLabel(agent)}
        {!agent.dispatchable && <span className="ml-auto whitespace-nowrap font-normal text-muted-foreground">not dispatchable</span>}
      </span>
    </button>
  );
};
