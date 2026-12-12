import { useEffect, useRef, useState } from 'react';
import { useLazyQuery, useMutation, useQuery } from '@apollo/client';
import { Eye, RotateCcw, Save } from 'lucide-react';
import { GET_DUET_AGENT, GET_DUET_DAILY, PREVIEW_DUET_AGENDA } from '../../graphql/queries';
import { SET_DUET_DAILY, SET_DUET_SETTINGS } from '../../graphql/mutations';
import { Badge, Button, Checkbox, Select, Textarea } from '../../components/ui';
import { Markdown } from '../../chat/Markdown';
import { SettingRow, SettingsCard } from '../SettingsParts';
import type { DuetAgentInfo, DuetSettings } from '../../duet/types';
import { AGENDA_PLACEHOLDERS, DEFAULT_AGENDA_TEMPLATE, WEEK_DAYS, workDaysText, type DuetDaily } from '../../duet/agenda';

const HOURS = Array.from({ length: 23 }, (_, hour) => ({ value: String(hour), label: `${String(hour).padStart(2, '0')}:00` }));

/** Settings › Duet: the daily session and the agenda template it opens with. */
export const DuetSection = () => {
  const { data, loading } = useQuery<{ duetDaily: DuetDaily }>(GET_DUET_DAILY, { fetchPolicy: 'cache-and-network' });
  const [save, { loading: saving }] = useMutation(SET_DUET_DAILY, { refetchQueries: ['GetDuetDaily'], awaitRefetchQueries: true });
  const agentQuery = useQuery<{ duetAgent: DuetAgentInfo }>(GET_DUET_AGENT, { fetchPolicy: 'cache-and-network' });
  const [saveSettings, settingsState] = useMutation(SET_DUET_SETTINGS, { refetchQueries: ['GetDuetAgent'], awaitRefetchQueries: true });
  const [preview, previewState] = useLazyQuery<{ previewDuetAgenda: { text: string } }>(PREVIEW_DUET_AGENDA, { fetchPolicy: 'network-only' });
  const [template, setTemplate] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const daily = data?.duetDaily;
  useEffect(() => { if (daily && template === null) setTemplate(daily.template); }, [daily, template]);

  const store = (patch: Partial<DuetDaily>) => {
    if (!daily) return;
    setError(null);
    const { enabled, startHour, workDays, showOnHome } = daily;
    save({ variables: { input: { enabled, startHour, workDays, showOnHome, template: daily.template, ...patch } } })
      .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'The setting was not saved'));
  };
  const settings = agentQuery.data?.duetAgent.settings;
  const storeSettings = (patch: Partial<Pick<DuetSettings, 'autoRfpAfterProof' | 'retryBrake' | 'duetMcp'>>) => {
    if (!settings) return;
    setError(null);
    const { model, effort, pushNotify, discordDm, discordUserId, mergeDocsSync, autoRfpAfterProof, retryBrake, duetMcp, handsOff } = settings;
    saveSettings({ variables: { input: { model, effort, pushNotify, discordDm, discordUserId, mergeDocsSync, autoRfpAfterProof, retryBrake, duetMcp, handsOff, ...patch } } })
      .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'The setting was not saved'));
  };
  const toggleDay = (day: number, on: boolean) => {
    if (!daily) return;
    const days = on ? [...daily.workDays, day].sort() : daily.workDays.filter((item) => item !== day);
    if (days.length) store({ workDays: days });
  };
  const insert = (name: string) => {
    const text = template ?? '';
    const at = area.current?.selectionStart ?? text.length;
    setTemplate(`${text.slice(0, at)}{{${name}}}${text.slice(at)}`);
  };
  const draft = template ?? '';
  const busy = loading || saving || !daily;

  return (
    <div className="flex flex-col gap-5">
      <SettingsCard title="Daily session" caption="Every work day Duet closes yesterday's session and opens a new one with the agenda." aside={daily ? <Badge variant={daily.enabled ? 'success' : 'neutral'}>{daily.enabled ? 'On' : 'Off'}</Badge> : undefined}>
        <SettingRow label="Daily new session" help="On by default.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={Boolean(daily?.enabled)} disabled={busy} onChange={(event) => store({ enabled: event.target.checked })} />Open a new session every work day</label>
        </SettingRow>
        <SettingRow label="Start hour" help="Workspace time (WIB). If the workspace starts later, the agenda comes when it starts.">
          <Select aria-label="Start hour" value={String(daily?.startHour ?? 9)} disabled={busy} onValueChange={(value) => store({ startHour: Number(value) })} options={HOURS} />
        </SettingRow>
        <SettingRow label="Work days" help={daily ? workDaysText(daily.workDays) : undefined}>
          <div className="flex flex-wrap gap-3">
            {WEEK_DAYS.map(([day, name]) => (
              <label key={day} className="flex items-center gap-1.5 text-sm"><Checkbox checked={Boolean(daily?.workDays.includes(Number(day)))} disabled={busy} onChange={(event) => toggleDay(Number(day), event.target.checked)} />{name}</label>
            ))}
          </div>
        </SettingRow>
        <SettingRow label="Show the agenda on Home">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={Boolean(daily?.showOnHome)} disabled={busy} onChange={(event) => store({ showOnHome: event.target.checked })} />Agenda card on Home</label>
        </SettingRow>
      </SettingsCard>

      <SettingsCard title="Automation" caption="What Duet does on its own once the evidence is in.">
        <SettingRow label="Ready for Production after proof" help="On by default. Needs a LOLOS run started after the merge.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.autoRfpAfterProof ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ autoRfpAfterProof: event.target.checked })} />Move a proven QA-ESCALATED ticket to Ready for Production</label>
        </SettingRow>
        <SettingRow label="Retry brake" help="On by default. Stops a QA rerun when the last two runs gave the same result on the same commit.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.retryBrake ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ retryBrake: event.target.checked })} />Do not rerun QA that already gave the same result twice</label>
        </SettingRow>
        <SettingRow label="Read-only MCP" help="On by default. Duet checks worktree, PR and QA state with read-only tools and gets a short prompt once the kit has connected to the tools. Until then, or when off, it keeps the long prompt and no tools.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.duetMcp ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ duetMcp: event.target.checked })} />Let Duet read DOCK state through MCP tools</label>
        </SettingRow>
      </SettingsCard>

      <SettingsCard title="Agenda template" caption="Lines with an empty list are left out. A day with nothing on the agenda gets one line.">
        <div className="mb-2 flex flex-wrap gap-1.5" aria-label="Placeholders">
          {AGENDA_PLACEHOLDERS.map((name) => (
            <button key={name} type="button" className="rounded-pill border border-border bg-surface-1 px-2 py-0.5 font-mono text-xs text-secondary-foreground hover:bg-surface-2" onClick={() => insert(name)}>{`{{${name}}}`}</button>
          ))}
        </div>
        <Textarea ref={area} aria-label="Agenda template" rows={8} className="font-mono text-sm" value={draft} disabled={!daily} onChange={(event) => setTemplate(event.target.value)} />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="primary" size="sm" disabled={busy || !draft.trim() || draft === daily?.template} onClick={() => store({ template: draft })}><Save size={14} aria-hidden="true" />Save template</Button>
          <Button size="sm" disabled={!daily} onClick={() => setTemplate(DEFAULT_AGENDA_TEMPLATE)}><RotateCcw size={14} aria-hidden="true" />Reset to default</Button>
          <Button size="sm" disabled={!draft.trim() || previewState.loading} onClick={() => void preview({ variables: { template: draft } })}><Eye size={14} aria-hidden="true" />Preview today</Button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Empty day: &quot;Hari ini kosong, nggak ada yang nunggu lo.&quot;</p>
        {previewState.error && <p className="mt-2 text-xs text-status-conflict">{previewState.error.message}</p>}
        {previewState.data && <div className="mt-3 rounded-md border border-border bg-surface-1 p-3 text-sm" aria-label="Agenda preview"><Markdown text={previewState.data.previewDuetAgenda.text.replace(/\n/g, '  \n')} /></div>}
      </SettingsCard>
      {error && <p className="text-xs text-status-conflict">{error}</p>}
    </div>
  );
};
