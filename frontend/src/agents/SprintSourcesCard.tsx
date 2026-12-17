import React, { useEffect, useState } from 'react';
import { useQuery } from '@apollo/client';
import { BookOpen, PenSquare } from 'lucide-react';
import { Badge, Button } from '../components/ui';
import { GET_SPRINT_SOURCES } from '../graphql/queries';
import { apiOrigin } from '../lib/apollo';
import { EMPTY_SOURCES, sourcesSummary, type SprintSources } from './sprintSources';

const openSources = () => {
  const params = new URLSearchParams(window.location.search);
  params.set('tab', 'sources');
  params.delete('panel');
  window.history.pushState(window.history.state, '', `${window.location.pathname}?${params.toString()}`);
  window.dispatchEvent(new PopStateEvent('popstate'));
};

export const SprintSourcesCard: React.FC<{ sprint: string }> = ({ sprint }) => {
  const { data } = useQuery<{ sprintSources: SprintSources }>(GET_SPRINT_SOURCES, { variables: { sprint }, skip: !sprint, fetchPolicy: 'cache-and-network' });
  const [files, setFiles] = useState(0);
  useEffect(() => {
    let live = true;
    fetch(`${apiOrigin}/api/planning/sources/files?${new URLSearchParams({ sprint })}`, { credentials: 'include' })
      .then((response) => (response.ok ? response.json() : { files: [] }))
      .then((body: { files?: unknown[] }) => { if (live) setFiles(body.files?.length ?? 0); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [sprint]);
  const summary = sourcesSummary(data?.sprintSources ?? EMPTY_SOURCES, files);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-surface px-3 py-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <BookOpen size={14} aria-hidden="true" /><span className="font-medium">Sprint sources</span>
        {summary.length ? summary.map((item) => <Badge key={item} variant="success">{item}</Badge>) : <span className="text-xs text-muted-foreground">No links, files or notes yet</span>}
      </div>
      <Button size="sm" onClick={openSources}><PenSquare size={14} aria-hidden="true" />Edit in Sources</Button>
    </div>
  );
};
