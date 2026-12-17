import React, { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@apollo/client';
import { FolderOpen, Save } from 'lucide-react';
import { Button, Input, Textarea } from '../components/ui';
import { GET_SPRINT_SOURCES, SET_SPRINT_SOURCES } from '../graphql/queries';

interface SprintSources { contract: string; storyboard: string; figma: string; notes: string }
const EMPTY: SprintSources = { contract: '', storyboard: '', figma: '', notes: '' };
const FIELDS: Array<{ key: keyof SprintSources; label: string; hint: string }> = [
  { key: 'contract', label: 'Contract', hint: 'Confluence link or the contract text' },
  { key: 'storyboard', label: 'Storyboard', hint: 'Storyboard page or link' },
  { key: 'figma', label: 'Figma link', hint: 'Counts as the design link for UI tickets without their own' },
];

const filledSources = (sources: SprintSources) => (Object.keys(EMPTY) as Array<keyof SprintSources>).filter((key) => sources[key].trim()).length;

/** The sprint's contract, storyboard, Figma and notes, kept in DOCK only. Task sessions get them in their prompt. */
export const SprintSourcesCard: React.FC<{ sprint: string }> = ({ sprint }) => {
  const { data } = useQuery<{ sprintSources: SprintSources }>(GET_SPRINT_SOURCES, { variables: { sprint }, skip: !sprint });
  const [save, saving] = useMutation<{ setSprintSources: SprintSources }>(SET_SPRINT_SOURCES, { refetchQueries: [{ query: GET_SPRINT_SOURCES, variables: { sprint } }] });
  const stored = data?.sprintSources ?? EMPTY;
  const [form, setForm] = useState<SprintSources>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setForm({ contract: stored.contract, storyboard: stored.storyboard, figma: stored.figma, notes: stored.notes }); }, [stored.contract, stored.storyboard, stored.figma, stored.notes]);
  const changed = (Object.keys(EMPTY) as Array<keyof SprintSources>).some((key) => form[key] !== stored[key]);
  const onSave = async () => {
    setError(null);
    try { await save({ variables: { sprint, value: JSON.stringify(form) } }); } catch (failure) { setError(failure instanceof Error ? failure.message : 'The sources could not be saved'); }
  };
  const count = filledSources(stored);
  return (
    <details className="rounded-md border border-border bg-surface px-3 py-2">
      <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium">
        <FolderOpen size={14} aria-hidden="true" />Sprint sources
        <span className="text-xs font-normal text-muted-foreground">{count ? `${count} of 4 filled` : 'contract, storyboard, Figma, notes'} · kept in DOCK, not written to Jira</span>
      </summary>
      <div className="mt-3 grid gap-3 md:grid-cols-3">
        {FIELDS.map((field) => (
          <label key={field.key} className="grid gap-1 text-sm">
            <span>{field.label}</span>
            <Input value={form[field.key]} placeholder={field.hint} onChange={(event) => setForm({ ...form, [field.key]: event.target.value })} />
          </label>
        ))}
      </div>
      <label className="mt-3 grid gap-1 text-sm">
        <span>Notes</span>
        <Textarea value={form.notes} placeholder="Anything every ticket of this sprint should know" onChange={(event) => setForm({ ...form, notes: event.target.value })} />
      </label>
      <div className="mt-3 flex items-center gap-3">
        <Button variant="primary" onClick={() => void onSave()} disabled={!changed || saving.loading}><Save size={14} aria-hidden="true" />{saving.loading ? 'Saving...' : 'Save'}</Button>
        {error && <span className="text-xs text-status-conflict" role="alert">{error}</span>}
      </div>
    </details>
  );
};
