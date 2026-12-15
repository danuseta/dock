import { useEffect, useRef, useState } from 'react';
import { useLazyQuery, useMutation, useQuery } from '@apollo/client';
import { Eye, RotateCcw, Save } from 'lucide-react';
import { GET_DUET_AGENT, GET_DUET_DAILY, GET_DUET_OVERRIDE_PREVIEW, GET_DUET_POLICIES, PREVIEW_DUET_AGENDA } from '../../graphql/queries';
import { DUET_ADD_POLICY, DUET_OVERRIDE_APPROVALS, DUET_SET_POLICY, SET_DUET_DAILY, SET_DUET_SETTINGS } from '../../graphql/mutations';
import { Badge, Button, Checkbox, Input, Select, Textarea } from '../../components/ui';
import { Markdown } from '../../chat/Markdown';
import { SettingRow, SettingsCard } from '../SettingsParts';
import { DuetPolicyList } from '../../duet/DuetPolicyList';
import { DuetOverrideForm } from '../../duet/DuetOverrideForm';
import type { DuetAgentInfo, DuetPolicy, DuetSettings } from '../../duet/types';
import { AGENDA_PLACEHOLDERS, DEFAULT_AGENDA_TEMPLATE, WEEK_DAYS, workDaysText, type DuetDaily } from '../../duet/agenda';

const TURN_CAPS = [50, 100, 150, 200, 300, 500, 1000];
const PLANNER_MODELS = [{ value: 'default', label: 'Default' }, { value: 'opus', label: 'Opus' }, { value: 'sonnet', label: 'Sonnet' }, { value: 'haiku', label: 'Haiku' }];
const CROSS_CHECKS = [{ value: 'rules', label: 'Rules' }, { value: 'off', label: 'Off' }];
const turnCapOptions = (current: number | undefined) => (current && !TURN_CAPS.includes(current) ? [...TURN_CAPS, current].sort((a, b) => a - b) : TURN_CAPS).map((count) => ({ value: String(count), label: String(count) }));
const QUOTAS = [1, 2, 3, 5, 8, 10, 20];
const DIGEST_HOURS = [1, 2, 3, 4, 6, 12, 24];
const countOptions = (list: number[], current: number | undefined) => (current && !list.includes(current) ? [...list, current].sort((a, b) => a - b) : list).map((count) => ({ value: String(count), label: String(count) }));
const HOURS = Array.from({ length: 23 }, (_, hour) => ({ value: String(hour), label: `${String(hour).padStart(2, '0')}:00` }));

/** Settings › Duet: the daily session and the agenda template it opens with. */
export const DuetSection = () => {
  const { data, loading } = useQuery<{ duetDaily: DuetDaily }>(GET_DUET_DAILY, { fetchPolicy: 'cache-and-network' });
  const [save, { loading: saving }] = useMutation(SET_DUET_DAILY, { refetchQueries: ['GetDuetDaily'], awaitRefetchQueries: true });
  const agentQuery = useQuery<{ duetAgent: DuetAgentInfo }>(GET_DUET_AGENT, { fetchPolicy: 'cache-and-network' });
  const [saveSettings, settingsState] = useMutation(SET_DUET_SETTINGS, { refetchQueries: ['GetDuetAgent'], awaitRefetchQueries: true });
  const policiesQuery = useQuery<{ duetPolicies: DuetPolicy[] }>(GET_DUET_POLICIES, { fetchPolicy: 'cache-and-network' });
  const [addPolicy, addPolicyState] = useMutation(DUET_ADD_POLICY, { refetchQueries: ['GetDuetPolicies'], awaitRefetchQueries: true });
  const [setPolicy, setPolicyState] = useMutation(DUET_SET_POLICY, { refetchQueries: ['GetDuetPolicies'], awaitRefetchQueries: true });
  const [overrideApprovals, overrideState] = useMutation<{ duetOverrideApprovals: { ok: boolean; reason: string } }>(DUET_OVERRIDE_APPROVALS);
  const [lookupOverride, lookupState] = useLazyQuery<{ duetOverridePreview: { headSha: string; title: string } }>(GET_DUET_OVERRIDE_PREVIEW, { fetchPolicy: 'network-only' });
  const [notice, setNotice] = useState<string | null>(null);
  const [askPin, setAskPin] = useState(false);
  const [overridePin, setOverridePin] = useState('');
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
  const storeSettings = (patch: Partial<Pick<DuetSettings, 'autoRfpAfterProof' | 'autoStartAnyway' | 'retryBrake' | 'flakyQuarantine' | 'qaAutoHeal' | 'duetMcp' | 'fsm' | 'reconcile' | 'reconcileWeekends' | 'reliableEvents' | 'turnCap' | 'stopOps' | 'clearQaLabels' | 'qaPriority' | 'shellOps' | 'limitResume' | 'quotaPlanner' | 'autoGuess' | 'escalation' | 'needYouQuota' | 'digestHours' | 'ownerOverride' | 'claimCritic' | 'delegationCheck' | 'schedule' | 'riskRadar' | 'workspaceOffAt' | 'teamNudge' | 'uatLiaison' | 'uatLiaisonReply' | 'roleSplit' | 'plannerModel' | 'crossCheck' | 'dryRun' | 'undo' | 'proposeFix' | 'retro'>>, pin?: string) => {
    if (!settings) return;
    setError(null);
    const { model, effort, pushNotify, discordDm, discordUserId, mergeDocsSync, autoRfpAfterProof, retryBrake, flakyQuarantine, qaAutoHeal, duetMcp, fsm, reconcile, reconcileWeekends, reliableEvents, turnCap, stopOps, clearQaLabels, qaPriority, shellOps, limitResume, quotaPlanner, autoGuess, escalation, needYouQuota, digestHours, ownerOverride, claimCritic, delegationCheck, handsOff } = settings;
    saveSettings({ variables: { input: { model, effort, pushNotify, discordDm, discordUserId, mergeDocsSync, autoRfpAfterProof, retryBrake, flakyQuarantine, qaAutoHeal, duetMcp, fsm, reconcile, reconcileWeekends, reliableEvents, turnCap, stopOps, clearQaLabels, qaPriority, shellOps, limitResume, quotaPlanner, autoGuess, escalation, needYouQuota, digestHours, ownerOverride, claimCritic, delegationCheck, handsOff, ...patch }, ...(pin ? { pin } : {}) } })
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
        <SettingRow label="Start anyway" help="On by default. An own ticket in the active sprint that grades Held: needs fixes starts without waiting for you; the build records its assumptions as GUESS for you to confirm.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.autoStartAnyway ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ autoStartAnyway: event.target.checked })} />Start a held sprint ticket anyway</label>
        </SettingRow>
        <SettingRow label="Retry brake" help="On by default. Stops a QA rerun when the last two runs gave the same result on the same commit.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.retryBrake ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ retryBrake: event.target.checked })} />Do not rerun QA that already gave the same result twice</label>
        </SettingRow>
        <SettingRow label="Flaky quarantine" help="On by default. A failed TC that also passed on the same commit is flaky: no code-bug triage, Duet reruns QA once as proof and lists the TC as quarantined.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.flakyQuarantine ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ flakyQuarantine: event.target.checked })} />Do not triage flaky TCs as code bugs</label>
        </SettingRow>
        <SettingRow label="QA auto-heal" help="On by default. When a local QA run fails on infrastructure (a dead dev server, backend or Redis), the run restarts that service and reruns the TC, at most twice. Off keeps the first failure.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.qaAutoHeal ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ qaAutoHeal: event.target.checked })} />Restart a dead service and rerun the TC</label>
        </SettingRow>
        <SettingRow label="Read-only MCP" help="On by default. Duet checks worktree, PR and QA state with read-only tools and gets a short prompt once the kit has connected to the tools. Until then, or when off, it keeps the long prompt and no tools.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.duetMcp ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ duetMcp: event.target.checked })} />Let Duet read DOCK state through MCP tools</label>
        </SettingRow>
        <SettingRow label="Ticket state machine" help="On by default. Duet keeps one state per ticket (blocked, to do, build, review, UAT MERGED, QA, UAT CHECK, UAT BUG, Ready for Production, held) for the pipeline. It only records the state: the flow and the reconciler act.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.fsm ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ fsm: event.target.checked })} />Track every ticket in a state</label>
        </SettingRow>
        <SettingRow label="Reconciler" help="On by default. Every 5 minutes from 08:00 to 22:45 on work days DOCK runs the normal flow (builds, RFP, proofs, merge-ready, follow-ups), fills an empty QA slot, and lets a finished job wake Duet.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.reconcile ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ reconcile: event.target.checked })} />Run the flow and fill an empty QA slot every 5 minutes</label>
        </SettingRow>
        <SettingRow label="Reconciler on weekends" help="Off by default. The reconciler runs Monday to Friday (WIB) unless this is on.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.reconcileWeekends ?? false} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ reconcileWeekends: event.target.checked })} />Also run on Saturday and Sunday</label>
        </SettingRow>
        <SettingRow label="Reliable events" help="On by default. Events stay unread until the reply is applied, so a failed turn sees them again; draft or held messages older than 30 minutes no longer block a wake.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.reliableEvents ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ reliableEvents: event.target.checked })} />Mark events read only after the reply is applied</label>
        </SettingRow>
        <SettingRow label="Daily turn limit" help="Duet stops for the day after this many turns (10 to 1000, default 150).">
          <Select aria-label="Daily turn limit" value={String(settings?.turnCap ?? 150)} disabled={!settings || settingsState.loading} onValueChange={(value) => storeSettings({ turnCap: Number(value) })} options={turnCapOptions(settings?.turnCap)} />
        </SettingRow>
        <SettingRow label="Stop ops" help="On by default. Duet may stop a running QA job or Task session of your own ticket (never a hands-off or a teammate ticket).">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.stopOps ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ stopOps: event.target.checked })} />Let Duet stop a running QA job or Task session of your own tickets</label>
        </SettingRow>
        <SettingRow label="Clear QA labels" help="On by default. Duet may remove the QA-* labels of one of your tickets that is in UAT CHECK, passes the status gate and is deployed, so UAT QA tests it again.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.clearQaLabels ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ clearQaLabels: event.target.checked })} />Let Duet remove QA-* labels from a deployed ticket in UAT CHECK</label>
        </SettingRow>
        <SettingRow label="QA priority" help="On by default. A QA job Duet marks as first jumps ahead of the other queued jobs.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.qaPriority ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ qaPriority: event.target.checked })} />Let a first-flagged QA job go ahead of the queue</label>
        </SettingRow>
        <SettingRow label="Shell ops" help="Off by default until the security review passes. Duet may run the fixed shell allowlist (git fetch and ff-only merge to the upstream in your worktrees, named job and event queries of your tickets, gh pr view, stop your own QA runner).">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.shellOps ?? false} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ shellOps: event.target.checked })} />Let Duet run the fixed shell allowlist</label>
        </SettingRow>
        <SettingRow label="Resume after usage limit" help="On by default. A session that stopped on the Claude usage limit is continued after the reset time in the limit message, at most 3 times.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.limitResume ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ limitResume: event.target.checked })} />Continue a session that hit the Claude limit after the reset</label>
        </SettingRow>
        <SettingRow label="Quota planner" help="On by default. When under 20% of the weekly Claude quota is left, Duet skips wakes that carry only routine events.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.quotaPlanner ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ quotaPlanner: event.target.checked })} />Skip routine wakes when under 20% of the weekly quota is left</label>
        </SettingRow>
        <SettingRow label="Schedule" help="On by default. The Capacity card shows each ticket's ETA from the single QA slot, the queue, the merge order and blockers, and warns when it passes the time the Coder workspace shuts down.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.schedule ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ schedule: event.target.checked })} />Show the QA schedule and ETA warnings</label>
        </SettingRow>
        <SettingRow label="Workspace off time" help="The time (WIB) the Coder workspace shuts down. An ETA after it gets a warning.">
          <Input aria-label="Workspace off time" className="w-28" placeholder="23:00" defaultValue={settings?.workspaceOffAt ?? '23:00'} key={settings?.workspaceOffAt ?? 'off'} disabled={!settings || settingsState.loading} onBlur={(event) => { const value = event.target.value.trim(); if (/^([01]\d|2[0-3]):[0-5]\d$/.test(value) && value !== settings?.workspaceOffAt) storeSettings({ workspaceOffAt: value }); }} />
        </SettingRow>
        <SettingRow label="Risk radar" help="On by default. The Risk radar card shows the sprint burndown and the tickets with repeated REVISIONs, a spent retry budget, flaky TCs, a stale QA result or a blocker older than 2 days.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.riskRadar ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ riskRadar: event.target.checked })} />Show the sprint burndown and tickets at risk</label>
        </SettingRow>
        <SettingRow label="Team nudges" help="Off by default. A nudge to a teammate blocker (open more than 2 days) or to a reviewer (PR waiting more than 1 day) is always drafted on the Blockers & review card for you to send with your PIN. On, Duet posts it itself in the ticket's Discord thread.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.teamNudge ?? false} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ teamNudge: event.target.checked })} />Post team nudges without asking</label>
        </SettingRow>
        <SettingRow label="UAT liaison" help="On by default. Duet reads the Jira comments of your tickets in UAT, classifies the UAT agent's replies and drafts retest steps. One need-you is raised when the same failure, or no reply at all, shows on 2 or more tickets.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.uatLiaison ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ uatLiaison: event.target.checked })} />Read UAT comments and draft replies</label>
        </SettingRow>
        <SettingRow label="UAT liaison replies" help="Off by default. A drafted reply with retest steps waits on the Blockers & review card. On, Duet posts it as a Jira comment itself.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.uatLiaisonReply ?? false} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ uatLiaisonReply: event.target.checked })} />Post UAT replies without asking</label>
        </SettingRow>
        <SettingRow label="Role split" help="On by default. Routine events (a job finished, a slot freed, a reconcile diff) are handled by DOCK itself and no longer wake the Duet model. Turns used today show in the score strip.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.roleSplit ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ roleSplit: event.target.checked })} />Keep routine events away from the Duet model</label>
        </SettingRow>
        <SettingRow label="Planner model" help="The model of the Duet planner session. Default keeps the model already chosen for Duet.">
          <Select aria-label="Planner model" value={settings?.plannerModel ?? 'default'} disabled={!settings || settingsState.loading} onValueChange={(value) => storeSettings({ plannerModel: value })} options={PLANNER_MODELS} />
        </SettingRow>
        <SettingRow label="Cross-check" help="Rules by default. Right before a merge, a move to Ready for Production or an owner override runs, DOCK reads the PR, CI, approvals, QA run and deploy again and holds the action when they disagree with the plan.">
          <Select aria-label="Cross-check" value={settings?.crossCheck ?? 'rules'} disabled={!settings || settingsState.loading} onValueChange={(value) => storeSettings({ crossCheck: value })} options={CROSS_CHECKS} />
          {settings?.duetMcp === false && settings.crossCheck !== 'off' && <p className="mt-2 text-xs text-muted-foreground">Cross-check inactive while Duet MCP is off</p>}
        </SettingRow>
        <SettingRow label="Undo" help="On by default. A reversible action Duet took in the last 24 hours (a status move, a queued session or QA run, cleared QA labels, a policy you added) shows an Undo button in Done for you. A post to Discord or Jira, or a merge, cannot be undone.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.undo ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ undo: event.target.checked })} />Show Undo on reversible actions</label>
        </SettingRow>
        <SettingRow label="Dry run" help="Off by default. On, Duet records what it would do (Would ...) instead of doing it: no Jira, Discord, GitHub, Conductor job or shell. Messages to you still arrive.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.dryRun ?? false} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ dryRun: event.target.checked })} />Record actions without doing them</label>
        </SettingRow>
        <SettingRow label="Propose fixes" help="On by default. When Duet finds a gap in its own tooling or in DOCK (a reproducible bug, missing data, a wrong rule) it saves a draft proposal on the Blackboard, 3 a day at most. It never pushes, opens a PR or touches code.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.proposeFix ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ proposeFix: event.target.checked })} />Let Duet draft fix proposals</label>
        </SettingRow>
        <SettingRow label="Weekly retro" help="On by default. The Weekly retro card on the Duet page compares the last 7 days with the 7 before and lists up to 3 things to change, from real numbers.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.retro ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ retro: event.target.checked })} />Show the weekly retro</label>
        </SettingRow>
        <SettingRow label="Claim critic" help="On by default. Every claim in a Duet reply is checked against the same read-only tool: a wrong claim is struck and replaced with the tool's fact, a claim without evidence is marked as not confirmed.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.claimCritic ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ claimCritic: event.target.checked })} />Check what Duet claims before it is shown</label>
        </SettingRow>
        <SettingRow label="Delegation check" help="On by default. When a Task session says it is done, DOCK checks the commit, CI and the QA run after merge, and sends the session back with what is missing.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.delegationCheck ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ delegationCheck: event.target.checked })} />Verify a Task session's done report</label>
        </SettingRow>
      </SettingsCard>

      <SettingsCard title="Policies" caption="Rules from your answers. Duet quotes them when it decides without you.">
        <SettingRow label="Auto-confirm test GUESS" help="Off by default. A GUESS about tests or test data whose answer quotes the AC is confirmed by Duet and cites the policy. A product decision always goes to you.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.autoGuess ?? false} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ autoGuess: event.target.checked })} />Let Duet confirm a test or data GUESS from an AC quote</label>
        </SettingRow>
        <DuetPolicyList
          policies={policiesQuery.data?.duetPolicies ?? []}
          busy={addPolicyState.loading || setPolicyState.loading}
          onToggle={(id, enabled) => { setError(null); setPolicy({ variables: { id, enabled } }).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'The policy was not saved')); }}
          onAdd={(draft) => { setError(null); addPolicy({ variables: { input: { text: draft.text, scope: draft.scope || null, priority: draft.priority, expiresAt: draft.expiresAt } } }).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'The policy was not saved')); }}
        />
      </SettingsCard>

      <SettingsCard title="Escalation" caption="How loudly Duet speaks: L1 feed, L2 digest, L3 a need-you card.">
        <SettingRow label="Tiered escalation" help="On by default. Duet's need-you cards count against a daily quota; past it a card needs a reason or it waits in the digest.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.escalation ?? true} disabled={!settings || settingsState.loading} onChange={(event) => storeSettings({ escalation: event.target.checked })} />Hold back need-you cards past the daily quota</label>
        </SettingRow>
        <SettingRow label="Need-you quota" help="Cards per day, WIB (default 5).">
          <Select aria-label="Need-you quota" value={String(settings?.needYouQuota ?? 5)} disabled={!settings || settingsState.loading} onValueChange={(value) => storeSettings({ needYouQuota: Number(value) })} options={countOptions(QUOTAS, settings?.needYouQuota)} />
        </SettingRow>
        <SettingRow label="Digest window" help="Hours per digest group (default 2).">
          <Select aria-label="Digest window" value={String(settings?.digestHours ?? 2)} disabled={!settings || settingsState.loading} onValueChange={(value) => storeSettings({ digestHours: Number(value) })} options={countOptions(DIGEST_HOURS, settings?.digestHours)} />
        </SettingRow>
      </SettingsCard>

      <SettingsCard title="Owner override" caption="Merge a pull request of your own ticket without the approval count. CI, requested changes and the impact check still hold." danger>
        <SettingRow label="Owner override" help="Off by default. Switching it on asks for your master PIN. Duet can never use it: only this form can, with your master PIN. It is logged and announced in the ticket's Discord thread without a ping.">
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={settings?.ownerOverride ?? false} disabled={!settings || settingsState.loading} onChange={(event) => { if (!event.target.checked) storeSettings({ ownerOverride: false }); else setAskPin(true); }} />Allow the approvals override</label>
          {askPin && !settings?.ownerOverride && (
            <div className="mt-2 flex flex-wrap items-center gap-2" aria-label="Confirm the owner override">
              <Input aria-label="Master PIN to switch on" className="w-40" type="password" autoComplete="off" placeholder="Master PIN" value={overridePin} onChange={(event) => setOverridePin(event.target.value)} />
              <Button variant="danger" size="sm" disabled={settingsState.loading || !overridePin} onClick={() => { storeSettings({ ownerOverride: true }, overridePin); setOverridePin(''); setAskPin(false); }}>Switch on</Button>
              <Button variant="ghost" size="sm" onClick={() => { setOverridePin(''); setAskPin(false); }}>Cancel</Button>
            </div>
          )}
        </SettingRow>
        <DuetOverrideForm
          enabled={settings?.ownerOverride ?? false}
          busy={overrideState.loading}
          bound={lookupState.loading ? null : lookupState.data?.duetOverridePreview ?? null}
          onLookup={(key, prNumber) => { setError(null); lookupOverride({ variables: { key, prNumber } }).catch(() => undefined); }}
          onSubmit={(request) => { setError(null); setNotice(null); overrideApprovals({ variables: request }).then((result) => setNotice(`Queued: ${result.data?.duetOverrideApprovals.reason ?? 'ok'}`)).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : 'The override was not queued')); }}
        />
        {lookupState.error && <p className="mt-2 text-xs text-status-conflict">{lookupState.error.message}</p>}
        {notice && <p className="mt-2 text-xs text-status-merged">{notice}</p>}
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
