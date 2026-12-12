import React, { useEffect, useState } from 'react';
import { useMutation } from '@apollo/client';
import { Bell, MessagesSquare, X } from 'lucide-react';
import { Button, Card, Checkbox, Dialog, IconButton, Input, Select } from '../components/ui';
import { GET_DUET_AGENT } from '../graphql/queries';
import { SET_CONDUCTOR_LIMITS, SET_DUET_SETTINGS } from '../graphql/mutations';
import type { DuetAgentInfo } from './types';

interface Draft { model: string; effort: string; heavy: string; qaSandboxes: string; maxLoad: string; minFreeRamGb: string; askBeforeMerge: boolean; pushNotify: boolean; discordDm: boolean; discordUserId: string; mergeDocsSync: boolean; handsOff: string }

const draftOf = (agent: DuetAgentInfo): Draft => ({
  model: agent.settings.model,
  effort: agent.settings.effort,
  heavy: String(agent.limits.heavy),
  qaSandboxes: String(agent.limits.qaSandboxes),
  maxLoad: String(agent.limits.maxLoad),
  minFreeRamGb: String(agent.limits.minFreeRamGb),
  askBeforeMerge: agent.limits.askBeforeMerge,
  pushNotify: agent.settings.pushNotify,
  discordDm: agent.settings.discordDm,
  discordUserId: agent.settings.discordUserId ?? '',
  mergeDocsSync: agent.settings.mergeDocsSync,
  handsOff: (agent.settings.handsOff ?? []).join(', '),
});

const options = (values: string[]) => values.map((value) => ({ value, label: value }));
const label = 'mb-1.5 block text-sm font-medium';
const ticketKeys = (text: string) => text.split(/[\s,]+/).map((key) => key.trim().toUpperCase()).filter(Boolean);

export const DuetSettingsDialog: React.FC<{ open: boolean; agent: DuetAgentInfo | undefined; onClose: () => void; onSaved: () => void }> = ({ open, agent, onClose, onSaved }) => {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [portal, setPortal] = useState<HTMLDivElement | null>(null);
  const [saveSettings, settingsState] = useMutation(SET_DUET_SETTINGS);
  const [saveLimits, limitsState] = useMutation(SET_CONDUCTOR_LIMITS);
  const saving = settingsState.loading || limitsState.loading;

  const loaded = Boolean(agent);
  useEffect(() => {
    if (!open) {
      setDraft(null);
      return;
    }
    if (agent) {
      setDraft((current) => current ?? draftOf(agent));
      setError(null);
    }
  }, [open, loaded]);

  const patch = (change: Partial<Draft>) => setDraft((current) => (current ? { ...current, ...change } : current));
  const maxLoad = Number(draft?.maxLoad);
  const minFreeRamGb = Number(draft?.minFreeRamGb);
  const invalid = !draft || !(maxLoad > 0) || !(minFreeRamGb >= 0);

  const save = async () => {
    if (!draft || !agent || invalid) return;
    setError(null);
    try {
      await saveLimits({ variables: { input: { heavy: Number(draft.heavy), qaSandboxes: Number(draft.qaSandboxes), maxLoad, minFreeRamGb, askBeforeMerge: draft.askBeforeMerge, mergeMethod: agent.limits.mergeMethod } } });
      await saveSettings({ variables: { input: { model: draft.model, effort: draft.effort, pushNotify: draft.pushNotify, discordDm: draft.discordDm, discordUserId: draft.discordUserId.trim() || null, mergeDocsSync: draft.mergeDocsSync, autoRfpAfterProof: agent.settings.autoRfpAfterProof, retryBrake: agent.settings.retryBrake, flakyQuarantine: agent.settings.flakyQuarantine, qaAutoHeal: agent.settings.qaAutoHeal, duetMcp: agent.settings.duetMcp, fsm: agent.settings.fsm, reconcile: agent.settings.reconcile, reconcileWeekends: agent.settings.reconcileWeekends, reliableEvents: agent.settings.reliableEvents, turnCap: agent.settings.turnCap, stopOps: agent.settings.stopOps, clearQaLabels: agent.settings.clearQaLabels, qaPriority: agent.settings.qaPriority, shellOps: agent.settings.shellOps, limitResume: agent.settings.limitResume, quotaPlanner: agent.settings.quotaPlanner, autoGuess: agent.settings.autoGuess, escalation: agent.settings.escalation, needYouQuota: agent.settings.needYouQuota, digestHours: agent.settings.digestHours, ownerOverride: agent.settings.ownerOverride, claimCritic: agent.settings.claimCritic, delegationCheck: agent.settings.delegationCheck, handsOff: ticketKeys(draft.handsOff) } }, refetchQueries: [{ query: GET_DUET_AGENT }], awaitRefetchQueries: true });
      onSaved();
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The settings could not be saved');
    }
  };

  return (
    <Dialog open={open} onClose={onClose} labelledBy="duet-settings-title" describedBy="duet-settings-description">
      <div ref={setPortal}>
        <Card className="max-h-[calc(100dvh-2rem)] w-[min(500px,calc(100vw-2rem))] overflow-y-auto p-0 shadow-card">
          <div className="flex items-start justify-between gap-4 border-b border-border p-5">
            <div><h2 id="duet-settings-title" className="text-balance font-display text-xl font-bold">Duet settings</h2><p id="duet-settings-description" className="mt-1 text-pretty text-sm text-muted-foreground">How much Duet may run at once, when it asks you first and how it reaches you. The Conductor applies the smaller of these limits and the cron limit.</p></div>
            <IconButton variant="ghost" aria-label="Close Duet settings" onClick={onClose}><X size={18} aria-hidden="true" /></IconButton>
          </div>
          {!draft && <p className="p-5 text-sm text-muted-foreground" role="status">Loading the settings…</p>}
          {draft && (
            <div className="flex flex-col gap-4 p-5">
              <label><span className={label}>Model</span><Select value={draft.model} onValueChange={(model) => patch({ model })} aria-label="Model" options={options(['sonnet', 'opus'])} container={portal} /></label>
              <label><span className={label}>Effort</span><Select value={draft.effort} onValueChange={(effort) => patch({ effort })} aria-label="Effort" options={options(['medium', 'high', 'max'])} container={portal} /></label>
              <label><span className={label}>Heavy sessions at once</span><Select value={draft.heavy} onValueChange={(heavy) => patch({ heavy })} aria-label="Heavy sessions at once" options={options(['1', '2', '3'])} container={portal} /></label>
              <label><span className={label}>QA sandboxes</span><Select value={draft.qaSandboxes} onValueChange={(qaSandboxes) => patch({ qaSandboxes })} aria-label="QA sandboxes" options={options(['1', '2'])} container={portal} /></label>
              <label><span className={label}>Start new work only under load</span><Input type="number" min={1} step="any" value={draft.maxLoad} onChange={(event) => patch({ maxLoad: event.target.value })} /></label>
              <label><span className={label}>Keep free RAM (GB)</span><Input type="number" min={0} step="any" value={draft.minFreeRamGb} onChange={(event) => patch({ minFreeRamGb: event.target.value })} /></label>
              <label className="flex items-center gap-3 text-sm"><Checkbox checked={draft.askBeforeMerge} onChange={(event) => patch({ askBeforeMerge: event.target.checked })} />Ask me before merging</label>
              <label className="flex items-center gap-3 text-sm"><Checkbox checked={draft.mergeDocsSync} onChange={(event) => patch({ mergeDocsSync: event.target.checked })} />Merge docs-sync PRs without asking</label>
              <label className="flex items-center gap-3 text-sm"><Checkbox checked={draft.pushNotify} onChange={(event) => patch({ pushNotify: event.target.checked })} /><Bell size={14} aria-hidden="true" />DOCK push</label>
              <label className="flex items-center gap-3 text-sm"><Checkbox checked={draft.discordDm} onChange={(event) => patch({ discordDm: event.target.checked })} /><MessagesSquare size={14} aria-hidden="true" />Discord DM</label>
              {draft.discordDm && <label><span className={label}>Discord user id</span><Input value={draft.discordUserId} onChange={(event) => patch({ discordUserId: event.target.value })} placeholder="Your Discord user id" /></label>}
              <label><span className={label}>Hands-off tickets</span><Input value={draft.handsOff} onChange={(event) => patch({ handsOff: event.target.value })} placeholder="QRD-1694, QRD-1700" /><span className="mt-1 block text-xs text-muted-foreground">Duet never acts on these: no session, no QA, no merge, no GUESS.</span></label>
              {error && <p className="text-sm text-status-conflict" role="alert">{error}</p>}
              <div className="flex justify-end gap-2 border-t border-border pt-4"><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={saving || invalid} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</Button></div>
            </div>
          )}
        </Card>
      </div>
    </Dialog>
  );
};
