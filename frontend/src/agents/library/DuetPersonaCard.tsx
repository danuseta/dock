import React, { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@apollo/client';
import { Plus, Save, Trash2, UserCircle } from 'lucide-react';
import { Button, Card, Input, Textarea } from '../../components/ui';
import { cn } from '../../lib/cn';
import { CACHED_QUERY_OPTIONS } from '../../lib/queryPolicy';
import { GET_DUET_PERSONA } from '../../graphql/queries';
import { SET_DUET_PERSONA } from '../../graphql/mutations';
import type { DuetPersona } from '../../duet/types';

const section = 'font-mono text-[0.66rem] font-bold uppercase tracking-[0.1em] text-muted-foreground';
const MAX_NAME = 30;
const MAX_VOICE = 300;
const MAX_RULES = 6;
const MAX_RULE = 200;

export const DuetPersonaCard: React.FC<{ onSaved: (message: string, type: 'success' | 'error') => void }> = ({ onSaved }) => {
  const { data } = useQuery<{ duetPersona: DuetPersona }>(GET_DUET_PERSONA, CACHED_QUERY_OPTIONS);
  const [save, saving] = useMutation(SET_DUET_PERSONA, { refetchQueries: [{ query: GET_DUET_PERSONA }], awaitRefetchQueries: true });
  const [draft, setDraft] = useState<DuetPersona | null>(null);
  const stored = data?.duetPersona;

  useEffect(() => {
    if (stored && !draft) setDraft({ name: stored.name, voice: stored.voice, rules: [...stored.rules] });
  }, [stored, draft]);

  if (!draft) return null;
  const changed = !stored || draft.name !== stored.name || draft.voice !== stored.voice || draft.rules.join('\n') !== stored.rules.join('\n');
  const invalid = !draft.name.trim() || draft.rules.some((rule) => rule.length > MAX_RULE);
  const setRule = (index: number, value: string) => setDraft({ ...draft, rules: draft.rules.map((rule, at) => (at === index ? value : rule)) });
  const submit = () => save({ variables: { input: { name: draft.name.trim(), voice: draft.voice.trim(), rules: draft.rules.map((rule) => rule.trim()).filter(Boolean) } } })
    .then((result) => {
      const saved = (result.data as { setDuetPersona?: DuetPersona } | null | undefined)?.setDuetPersona;
      if (saved) setDraft({ name: saved.name, voice: saved.voice, rules: [...saved.rules] });
      onSaved('Persona saved: Duet uses it from its next turn', 'success');
    })
    .catch((failure: unknown) => onSaved(failure instanceof Error ? failure.message : 'The persona was not saved', 'error'));

  return (
    <Card className="p-5" aria-label="Persona">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className={cn(section, 'flex items-center gap-1.5')}><UserCircle size={13} aria-hidden="true" />Persona</h3>
        <span className="text-sm text-muted-foreground">Name and voice only. Gates, the protocol and owner rules stay as they are.</span>
      </div>
      <div className="mt-3 grid gap-3">
        <label className="grid gap-1.5 text-sm">
          <span className="font-semibold">Name</span>
          <Input value={draft.name} maxLength={MAX_NAME} onChange={(event) => setDraft({ ...draft, name: event.target.value })} aria-invalid={!draft.name.trim()} />
        </label>
        <label className="grid gap-1.5 text-sm">
          <span className="font-semibold">Voice</span>
          <Textarea className="min-h-[72px] bg-surface-0" value={draft.voice} maxLength={MAX_VOICE} placeholder="Empty keeps the built-in voice: santai, gw/lo, kalimat pendek" onChange={(event) => setDraft({ ...draft, voice: event.target.value })} />
          <span className="text-right font-mono text-[0.68rem] text-muted-foreground tabular-nums">{draft.voice.length}/{MAX_VOICE}</span>
        </label>
        <div className="grid gap-1.5 text-sm">
          <span className="font-semibold">Style rules</span>
          {draft.rules.map((rule, index) => (
            <div key={index} className="flex items-center gap-2">
              <Input value={rule} maxLength={MAX_RULE} aria-label={`Style rule ${index + 1}`} onChange={(event) => setRule(index, event.target.value)} />
              <Button size="sm" variant="ghost" aria-label={`Remove style rule ${index + 1}`} onClick={() => setDraft({ ...draft, rules: draft.rules.filter((_, at) => at !== index) })}><Trash2 size={14} aria-hidden="true" /></Button>
            </div>
          ))}
          {draft.rules.length < MAX_RULES && <div><Button size="sm" variant="ghost" onClick={() => setDraft({ ...draft, rules: [...draft.rules, ''] })}><Plus size={14} aria-hidden="true" />Add rule</Button></div>}
        </div>
        <div className="flex justify-end">
          <Button variant="primary" disabled={!changed || invalid || saving.loading} onClick={() => void submit()}><Save size={15} aria-hidden="true" />Save persona</Button>
        </div>
      </div>
    </Card>
  );
};
