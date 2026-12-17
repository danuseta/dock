import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLazyQuery, useMutation, useQuery } from '@apollo/client';
import { Bot, Download, ExternalLink, FileText, File as FileIcon, Link2, StickyNote, Paperclip, Plus, Save, TerminalSquare, Trash2, UploadCloud, Eye } from 'lucide-react';
import { Badge, Button, IconButton, Input, Select, Textarea } from '../components/ui';
import { GET_PLANNING_SPRINTS, GET_SPRINT_SOURCES, GET_SPRINT_SOURCES_PREVIEW, SET_SPRINT_SOURCES } from '../graphql/queries';
import { apiOrigin } from '../lib/apollo';
import type { PlanningSprint } from './planning';
import { EMPTY_SOURCES, KIND_LABEL, SPRINT_LINK_KINDS, fileSize, isLink, sourcesSummary, sourcesValue, type SprintFile, type SprintLink, type SprintLinkKind, type SprintSources } from './sprintSources';

const FILES = `${apiOrigin}/api/planning/sources/files`;
const KIND_TONE: Record<SprintLinkKind, 'accent' | 'success' | 'warn' | 'draft' | 'neutral'> = { contract: 'accent', design: 'success', storyboard: 'warn', figma: 'draft', other: 'neutral' };

const errorOf = async (response: Response) => ((await response.json().catch(() => null)) as { error?: string } | null)?.error ?? `Request failed (${response.status})`;

function useSprintFiles(sprint: string) {
  const [files, setFiles] = useState<SprintFile[]>([]);
  const [available, setAvailable] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    if (!sprint) return;
    try {
      const response = await fetch(`${FILES}?${new URLSearchParams({ sprint })}`, { credentials: 'include' });
      if (response.status === 404) { setAvailable(false); return; }
      if (!response.ok) throw new Error(await errorOf(response));
      setAvailable(true);
      setFiles(((await response.json()) as { files: SprintFile[] }).files);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The files could not be read');
    }
  }, [sprint]);
  useEffect(() => { setFiles([]); setError(null); void load(); }, [load]);
  const upload = async (list: FileList | File[]) => {
    setBusy(true);
    setError(null);
    try {
      for (const file of Array.from(list)) {
        const response = await fetch(`${FILES}?${new URLSearchParams({ sprint, name: file.name })}`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/octet-stream', 'x-dock-upload': '1' },
          body: file,
        });
        if (!response.ok) throw new Error(`${file.name}: ${await errorOf(response)}`);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The upload failed');
    } finally {
      setBusy(false);
      await load();
    }
  };
  const remove = async (name: string) => {
    setError(null);
    const response = await fetch(`${FILES}/file?${new URLSearchParams({ sprint, name })}`, { method: 'DELETE', credentials: 'include', headers: { 'x-dock-upload': '1' } });
    if (!response.ok) setError(await errorOf(response));
    await load();
  };
  return { files, available, error, busy, upload, remove };
}

const LinksCard: React.FC<{ links: SprintLink[]; onChange: (links: SprintLink[]) => void }> = ({ links, onChange }) => {
  const [kind, setKind] = useState<SprintLinkKind>('contract');
  const [label, setLabel] = useState('');
  const [url, setUrl] = useState('');
  const add = (event: React.FormEvent) => {
    event.preventDefault();
    if (!isLink(url)) return;
    onChange([...links, { kind, label: label.trim(), url: url.trim() }]);
    setLabel('');
    setUrl('');
  };
  return (
    <section className="rounded-md border border-border bg-surface p-4" aria-label="Links">
      <h3 className="flex items-center gap-2 font-display text-base font-bold"><Link2 size={15} aria-hidden="true" />Links</h3>
      <p className="mb-3 text-[0.8rem] text-muted-foreground">One row per source. The kind tells the readiness check and the Task prompt what it is.</p>
      {links.length === 0 && <p className="text-sm text-muted-foreground">No links yet.</p>}
      <ul className="grid gap-0">
        {links.map((link, index) => (
          <li key={`${link.url}-${index}`} className="grid grid-cols-[104px_minmax(0,1fr)_auto] items-center gap-2 border-t border-border py-2 first:border-t-0">
            <Badge variant={KIND_TONE[link.kind]} className="justify-center">{KIND_LABEL[link.kind]}</Badge>
            <div className="min-w-0">
              <div className="truncate text-sm">{link.label || link.url}</div>
              <a href={link.url} target="_blank" rel="noopener noreferrer" className="block truncate font-mono text-[0.72rem] text-muted-foreground hover:text-foreground">{link.url}</a>
            </div>
            <div className="flex">
              <IconButton aria-label={`Open ${link.label || link.url}`} variant="ghost" onClick={() => window.open(link.url, '_blank', 'noopener')}><ExternalLink size={14} aria-hidden="true" /></IconButton>
              <IconButton aria-label={`Remove ${link.label || link.url}`} variant="ghost" onClick={() => onChange(links.filter((_, at) => at !== index))}><Trash2 size={14} aria-hidden="true" /></IconButton>
            </div>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="mt-3 grid grid-cols-[120px_minmax(0,1fr)_minmax(0,1.4fr)_auto] gap-2 max-[760px]:grid-cols-2">
        <Select aria-label="Link kind" value={kind} onValueChange={(value) => setKind(value as SprintLinkKind)} options={SPRINT_LINK_KINDS.map((value) => ({ value, label: KIND_LABEL[value] }))} />
        <Input aria-label="Link label" placeholder="Label" value={label} onChange={(event) => setLabel(event.target.value)} />
        <Input aria-label="Link URL" placeholder="https://..." value={url} onChange={(event) => setUrl(event.target.value)} />
        <Button type="submit" disabled={!isLink(url)}><Plus size={14} aria-hidden="true" />Add</Button>
      </form>
    </section>
  );
};

const FilesCard: React.FC<{ sprint: string; state: ReturnType<typeof useSprintFiles> }> = ({ sprint, state }) => {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const hrefOf = (name: string) => `${FILES}/file?${new URLSearchParams({ sprint, name })}`;
  return (
    <section className="rounded-md border border-border bg-surface p-4" aria-label="Files">
      <h3 className="flex items-center gap-2 font-display text-base font-bold"><Paperclip size={15} aria-hidden="true" />Files</h3>
      {!state.available ? (
        <p className="text-sm text-muted-foreground">Files are kept on the workspace DOCK. Open DOCK on your workspace to add them.</p>
      ) : (
        <>
          <p className="mb-3 text-[0.8rem] text-muted-foreground">Saved on this workspace, up to 50 MB each. HTML, MD, TXT and JSON are readable by Duet; other files are named with their path.</p>
          <button
            type="button"
            onClick={() => input.current?.click()}
            onDragOver={(event) => { event.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(event) => { event.preventDefault(); setOver(false); if (event.dataTransfer.files.length) void state.upload(event.dataTransfer.files); }}
            disabled={state.busy}
            className={`flex w-full flex-col items-center gap-1.5 rounded-md border-[1.5px] border-dashed border-border-strong bg-transparent p-4 text-sm text-secondary-foreground hover:border-accent ${over ? 'border-accent bg-accent/5' : ''}`}
          >
            <UploadCloud size={20} aria-hidden="true" />
            {state.busy ? 'Uploading...' : 'Drop files here or choose'}
          </button>
          <input ref={input} type="file" multiple hidden onChange={(event) => { if (event.target.files?.length) void state.upload(event.target.files); event.target.value = ''; }} />
          <ul className="mt-2 grid">
            {state.files.map((file) => (
              <li key={file.name} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 border-t border-border py-2">
                {file.readable ? <FileText size={15} aria-hidden="true" /> : <FileIcon size={15} aria-hidden="true" />}
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 truncate text-sm">{file.name}<Badge variant={file.readable ? 'success' : 'neutral'}>{file.readable ? 'Duet reads it' : 'name only'}</Badge></div>
                  <div className="font-mono text-[0.7rem] text-muted-foreground">{fileSize(file.size)} · {new Date(file.modifiedAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>
                </div>
                <div className="flex">
                  <a href={hrefOf(file.name)} aria-label={`Download ${file.name}`} className="inline-flex size-8 items-center justify-center rounded-xs text-secondary-foreground hover:bg-surface-1 hover:text-foreground"><Download size={14} aria-hidden="true" /></a>
                  <IconButton aria-label={`Remove ${file.name}`} variant="ghost" onClick={() => void state.remove(file.name)}><Trash2 size={14} aria-hidden="true" /></IconButton>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {state.error && <p className="mt-2 text-xs text-status-conflict" role="alert">{state.error}</p>}
    </section>
  );
};

const PreviewCard: React.FC<{ sprint: string }> = ({ sprint }) => {
  const [key, setKey] = useState('');
  const [load, preview] = useLazyQuery<{ sprintSourcesPreview: { promptLines: string[]; guide: string } }>(GET_SPRINT_SOURCES_PREVIEW, { fetchPolicy: 'network-only' });
  const valid = /^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(key.trim());
  const data = preview.data?.sprintSourcesPreview;
  return (
    <section className="rounded-md border border-border bg-surface p-4 md:col-span-2" aria-label="What cron and Duet read">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-display text-base font-bold"><Eye size={15} aria-hidden="true" />What cron and Duet read</h3>
        <form className="flex items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (valid) void load({ variables: { sprint, ticketKey: key.trim().toUpperCase() } }); }}>
          <Input aria-label="Ticket key" placeholder="QRD-1844" className="w-36" value={key} onChange={(event) => setKey(event.target.value)} />
          <Button type="submit" disabled={!valid || preview.loading}>{preview.loading ? 'Reading...' : 'Show'}</Button>
        </form>
      </div>
      <p className="mb-3 text-[0.8rem] text-muted-foreground">Read-only, built the same way as the Task prompt and Duet's dock_guide. Save first to see your changes.</p>
      {preview.error && <p className="text-xs text-status-conflict" role="alert">{preview.error.message}</p>}
      {data && (
        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <h4 className="mb-1.5 flex items-center gap-1.5 font-mono text-[0.7rem] uppercase tracking-wider text-muted-foreground"><TerminalSquare size={13} aria-hidden="true" />Task prompt lines</h4>
            <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-surface-1 p-3 font-mono text-[0.72rem] text-secondary-foreground">{data.promptLines.join('\n\n') || 'Nothing: the ticket has no Developer Context page and the sprint has no sources.'}</pre>
          </div>
          <div>
            <h4 className="mb-1.5 flex items-center gap-1.5 font-mono text-[0.7rem] uppercase tracking-wider text-muted-foreground"><Bot size={13} aria-hidden="true" />dock_guide (Duet)</h4>
            <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-surface-1 p-3 font-mono text-[0.72rem] text-secondary-foreground">{data.guide}</pre>
          </div>
        </div>
      )}
    </section>
  );
};

export const SprintSourcesEditor: React.FC<{ sprint: string }> = ({ sprint }) => {
  const { data } = useQuery<{ sprintSources: SprintSources }>(GET_SPRINT_SOURCES, { variables: { sprint }, skip: !sprint, fetchPolicy: 'cache-and-network' });
  const [save, saving] = useMutation<{ setSprintSources: SprintSources }>(SET_SPRINT_SOURCES, { refetchQueries: [{ query: GET_SPRINT_SOURCES, variables: { sprint } }] });
  const stored = data?.sprintSources ?? EMPTY_SOURCES;
  const storedValue = sourcesValue(stored.links, stored.notes);
  const [links, setLinks] = useState<SprintLink[]>([]);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setLinks(stored.links); setNotes(stored.notes); }, [storedValue]);
  const files = useSprintFiles(sprint);
  const changed = sourcesValue(links, notes) !== storedValue;
  const onSave = async () => {
    setError(null);
    try { await save({ variables: { sprint, value: sourcesValue(links, notes) } }); } catch (failure) { setError(failure instanceof Error ? failure.message : 'The sources could not be saved'); }
  };
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {sourcesSummary(stored, files.files.length).map((item) => <Badge key={item} variant="success">{item}</Badge>)}
        <span className="flex-1" />
        {error && <span className="text-xs text-status-conflict" role="alert">{error}</span>}
        <Button variant="primary" onClick={() => void onSave()} disabled={!changed || saving.loading}><Save size={14} aria-hidden="true" />{saving.loading ? 'Saving...' : changed ? 'Save links and notes' : 'Saved'}</Button>
      </div>
      <div className="grid gap-4 md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <LinksCard links={links} onChange={setLinks} />
        <FilesCard sprint={sprint} state={files} />
        <section className="rounded-md border border-border bg-surface p-4 md:col-span-2" aria-label="Notes">
          <h3 className="flex items-center gap-2 font-display text-base font-bold"><StickyNote size={15} aria-hidden="true" />Notes</h3>
          <p className="mb-3 text-[0.8rem] text-muted-foreground">Rules for the whole sprint. Every Task prompt of this sprint carries them.</p>
          <Textarea aria-label="Sprint notes" value={notes} placeholder="Anything every ticket of this sprint should know" onChange={(event) => setNotes(event.target.value)} />
        </section>
        <PreviewCard sprint={sprint} />
      </div>
    </div>
  );
};

export const SprintSourcesTab: React.FC = () => {
  const sprints = useQuery<{ planningSprints: PlanningSprint[] }>(GET_PLANNING_SPRINTS, { fetchPolicy: 'cache-and-network' });
  const options = sprints.data?.planningSprints ?? [];
  const [sprintId, setSprintId] = useState<number | null>(() => Number(new URLSearchParams(window.location.search).get('sprintId')) || null);
  const chosen = options.find((sprint) => sprint.id === sprintId) ?? options.find((sprint) => sprint.state === 'active') ?? options.find((sprint) => sprint.state === 'future') ?? options[0] ?? null;
  if (!chosen) return <p className="text-sm text-muted-foreground">{sprints.loading ? 'Loading sprints...' : sprints.error ? sprints.error.message : 'No sprint found in Jira.'}</p>;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Select aria-label="Sprint" className="w-[260px] max-[760px]:w-full" value={String(chosen.id)} onValueChange={(value) => setSprintId(Number(value))} options={options.map((sprint) => ({ value: String(sprint.id), label: `${sprint.name}${sprint.state === 'active' ? ' (active)' : sprint.state === 'future' ? ' (next)' : ''}` }))} />
        <p className="text-[0.8rem] text-muted-foreground">The guide of this sprint: links, files and notes. Cron Task prompts and Duet read it; it stays in DOCK and is not written to Jira.</p>
      </div>
      <SprintSourcesEditor key={chosen.name} sprint={chosen.name} />
    </div>
  );
};
