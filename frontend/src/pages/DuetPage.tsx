import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@apollo/client';
import { type LucideIcon, AlertTriangle, ArrowRight, ArrowUp, Bot, Check, ChevronDown, ChevronUp, Cpu, FlaskConical, Github, GripVertical, Link2, Loader2, Lock, MessagesSquare, Moon, Pause, Play, Plus, Settings2, Sparkles, TerminalSquare, Ticket, Trash2, Unlock, User, X } from 'lucide-react';
import { Button, Card, Dialog, IconButton, Input, Page, Select } from '../components/ui';
import { Toast } from '../components/Toast';
import { LoadingSkeleton } from '../components/LoadingSkeleton';
import { markDoneToday } from '../duet/doneToday';
import { DuetMessageItem, DuetQuoteView } from '../duet/DuetMessageItem';
import { DuetDossierDrawer } from '../duet/DuetDossierDrawer';
import { DuetDigest } from '../duet/DuetDigest';
import { DuetFeed } from '../duet/DuetFeed';
import { DuetQaControl } from '../duet/DuetQaControl';
import { DuetCapacity } from '../duet/DuetCapacity';
import { DuetDrafts } from '../duet/DuetDrafts';
import { DuetRiskCard } from '../duet/DuetRiskCard';
import { claimsFor } from '../duet/pipeline';
import { sessionUrl } from '../chat/sessionRoute';
import { isPhone } from '../lib/phone';
import { cn } from '../lib/cn';
import { CACHED_QUERY_OPTIONS } from '../lib/queryPolicy';
import { GET_DUET_ACTIONS, GET_DUET_AGENT, GET_DUET_CAPACITY, GET_DUET_DRAFTS, GET_DUET_RISK, GET_DUET_CLAIMS, GET_DUET_DIGEST, GET_DUET_FEED, GET_DUET_RETRO, GET_DUET_MESSAGES, GET_DUET_PLAN, GET_DUET_QA_CONTROL, GET_DUET_PROGRESS, GET_DUET_STATUS } from '../graphql/queries';
import { ADD_PLAN_ITEM, ANSWER_DUET, DUET_ACTIVITY, DUET_DISMISS_DRAFT, DUET_QA_PRIORITIZE, DUET_SEND_DRAFT, DUET_QA_STOP, DUET_UNDO_ACTION, LOCK_PLAN_ITEM, MARK_DUET_SEEN, MOVE_PLAN_ITEM, REMOVE_PLAN_ITEM, SEND_DUET_MESSAGE, SET_DUET_PAUSED, SET_PLAN_ITEM_STATE, START_DUET } from '../graphql/mutations';
import { DuetProgressPanel } from '../duet/DuetProgressPanel';
import { DuetRetroCard } from '../duet/DuetRetroCard';
import { DuetSettingsDialog } from '../duet/DuetSettingsDialog';
import { PLAN_FILTERS, actionTarget, TIMELINE_SHOWN, filterPlan, firstUnseenId, matchesFilter, messageAnchor, moveTarget, openCount, reorder, workableLine, type DuetAction, type DuetAgentInfo, type DuetCapacity as DuetCapacityData, type DuetClaim, type DuetDraft as DuetDraftData, type DuetDigestBucket, type DuetFeedItem, type DuetHealth, type DuetMessage, type DuetPlan, type DuetProgress, type DuetQuote, type DuetRisk as DuetRiskData, type DuetQaControl as DuetQaControlData, type DuetRetro, type DuetStatus, type MessageAction, type PlanFilter, type PlanItem } from '../duet/types';

const POLL_MS = 5000;
const FLASH_MS = 1400;
const SLOW_POLL_MS = 30000;
const MINUTE_POLL_MS = 60000;
const panelClass = 'min-w-0 rounded-md border border-border bg-surface-0';
const panelHeaderClass = 'flex items-center justify-between gap-3 border-b border-border px-5 py-4';
const panelTitleClass = 'text-balance font-display text-base font-bold';
const chipClass = 'inline-flex items-center gap-1 whitespace-nowrap rounded-xs px-2 py-0.5 text-xs font-semibold';
const timeClass = 'font-mono text-[0.8rem] text-muted-foreground tabular-nums';
const hint = 'px-5 py-5 text-sm text-muted-foreground';

const KIND: Record<string, string> = {
  'Fix UAT': 'bg-status-conflict-bg text-status-conflict',
  QA: 'bg-status-discord-bg text-status-discord',
  Merge: 'bg-status-merged-bg text-status-merged',
  Waiting: 'bg-status-warn-bg text-status-warn',
  Fix: 'bg-surface-2 text-secondary-foreground',
  'Follow-up': 'bg-status-open-bg text-status-open',
};
const STATE: Record<string, string> = { running: 'text-status-open', queued: 'text-secondary-foreground', blocked: 'text-status-conflict', done: 'text-status-merged' };
const STATE_LABEL: Record<string, string> = { running: 'Running', queued: 'Queued', blocked: 'Blocked', done: 'Done' };
const BAR: Record<string, string> = { running: 'bg-status-open', queued: 'bg-border-glow', blocked: 'bg-status-conflict', done: 'bg-status-merged' };
const SOURCE: Record<string, LucideIcon> = { GitHub: Github, Jira: Ticket, Discord: MessagesSquare, Session: TerminalSquare, QA: FlaskConical, Machine: Cpu, You: User };
const NEW_KINDS = ['Fix UAT', 'QA', 'Merge', 'Waiting', 'Fix', 'Follow-up'];

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const dayLabel = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const errorText = (failure: unknown) => (failure instanceof Error ? failure.message : 'The request failed');

function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState === 'visible');
  useEffect(() => {
    const check = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, []);
  return visible;
}

const Section: React.FC<{ title: string; meta?: React.ReactNode; open: boolean; onToggle: () => void; extra?: React.ReactNode; children: React.ReactNode; label: string }> = ({ title, meta, open, onToggle, extra, children, label }) => (
  <article className={cn(panelClass, 'flex min-h-0 flex-col overflow-hidden')} aria-label={label}>
    <header className={cn(panelHeaderClass, 'flex-wrap')}>
      <button type="button" className="flex min-w-0 items-center gap-2 text-left max-[760px]:min-h-11" aria-expanded={open} onClick={onToggle}>
        <h2 className={panelTitleClass}>{title}</h2>
        {meta && <span className="text-sm text-muted-foreground tabular-nums">{meta}</span>}
        <span className="text-muted-foreground min-[1101px]:hidden">{open ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}</span>
      </button>
      {open && extra}
    </header>
    {open && <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>}
  </article>
);

const Notice: React.FC<{ icon: LucideIcon; title: string; children: React.ReactNode; action?: React.ReactNode }> = ({ icon: Icon, title, children, action }) => (
  <Page width="full">
    <Card className="mx-auto mt-10 flex max-w-[560px] flex-col items-start gap-3 p-6">
      <Icon size={22} aria-hidden="true" className="text-accent" />
      <h1 className="text-balance font-display text-2xl font-bold">{title}</h1>
      <p className="text-pretty text-[0.95rem] text-secondary-foreground">{children}</p>
      {action}
    </Card>
  </Page>
);

const AddItemDialog: React.FC<{ open: boolean; onClose: () => void; onAdded: () => void; onFail: (message: string) => void }> = ({ open, onClose, onAdded, onFail }) => {
  const [kind, setKind] = useState('Fix');
  const [ticketKey, setTicketKey] = useState('');
  const [title, setTitle] = useState('');
  const [why, setWhy] = useState('');
  const [weight, setWeight] = useState('light');
  const [add, { loading }] = useMutation<{ addPlanItem: DuetPlan }>(ADD_PLAN_ITEM);

  const submit = async () => {
    if (!title.trim()) return;
    try {
      const result = await add({ variables: { input: { kind, ticketKey: ticketKey.trim().toUpperCase() || null, title: title.trim(), why: why.trim() || null, weight } }, update: (cache, { data }) => { if (data) cache.writeQuery({ query: GET_DUET_PLAN, data: { duetPlan: data.addPlanItem } }); } });
      if (result.data) {
        setTitle(''); setTicketKey(''); setWhy('');
        onAdded();
        onClose();
      }
    } catch (failure) {
      onFail(errorText(failure));
    }
  };

  return (
    <Dialog open={open} onClose={onClose} labelledBy="duet-add-title">
      <Card className="w-[min(480px,calc(100vw-2rem))] p-0 shadow-card">
        <div className="flex items-start justify-between gap-4 border-b border-border p-5">
          <h2 id="duet-add-title" className="text-balance font-display text-xl font-bold">Add to the plan</h2>
          <IconButton variant="ghost" aria-label="Close add item" onClick={onClose}><X size={18} aria-hidden="true" /></IconButton>
        </div>
        <div className="flex flex-col gap-4 p-5">
          <label><span className="mb-1.5 block text-sm font-medium">Kind</span><Select value={kind} onValueChange={setKind} aria-label="Kind" options={NEW_KINDS.map((value) => ({ value, label: value }))} /></label>
          <label><span className="mb-1.5 block text-sm font-medium">Ticket</span><Input value={ticketKey} onChange={(event) => setTicketKey(event.target.value)} placeholder="QRD-1234" /></label>
          <label><span className="mb-1.5 block text-sm font-medium">Title</span><Input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="What should happen" /></label>
          <label><span className="mb-1.5 block text-sm font-medium">Why</span><Input value={why} onChange={(event) => setWhy(event.target.value)} placeholder="Optional" /></label>
          <label><span className="mb-1.5 block text-sm font-medium">Session weight</span><Select value={weight} onValueChange={setWeight} aria-label="Session weight" options={[{ value: 'light', label: 'Light' }, { value: 'heavy', label: 'Heavy' }]} /></label>
          <div className="flex justify-end gap-2 border-t border-border pt-4"><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!title.trim() || loading} onClick={() => void submit()}>Add</Button></div>
        </div>
      </Card>
    </Dialog>
  );
};

const DuetWorkspace: React.FC<{ status: DuetStatus; onNavigate: (path: string) => void }> = ({ status, onNavigate }) => {
  const phone = isPhone();
  const visible = usePageVisible();
  const poll = { ...CACHED_QUERY_OPTIONS, pollInterval: visible ? POLL_MS : 0 };
  const { data: planData, loading: planLoading, error: planError, refetch: refetchPlan } = useQuery<{ duetPlan: DuetPlan }>(GET_DUET_PLAN, poll);
  const { data: messageData, loading: messagesLoading, error: messagesError, refetch: refetchMessages } = useQuery<{ duetMessages: DuetMessage[] }>(GET_DUET_MESSAGES, poll);
  const { data: actionData, loading: actionsLoading, error: actionsError, refetch: refetchActions } = useQuery<{ duetActions: DuetAction[] }>(GET_DUET_ACTIONS, poll);
  const { data: agentData, refetch: refetchAgent } = useQuery<{ duetAgent: DuetAgentInfo }>(GET_DUET_AGENT, { ...CACHED_QUERY_OPTIONS, skip: false });
  const { data: progressData } = useQuery<{ duetProgress: DuetProgress | null; duetHealth: DuetHealth | null }>(GET_DUET_PROGRESS, { ...CACHED_QUERY_OPTIONS, pollInterval: visible ? SLOW_POLL_MS : 0 });
  const { data: claimData } = useQuery<{ duetClaims: DuetClaim[] }>(GET_DUET_CLAIMS, { ...CACHED_QUERY_OPTIONS, pollInterval: visible ? SLOW_POLL_MS : 0 });
  const { data: digestData } = useQuery<{ duetDigest: DuetDigestBucket[] }>(GET_DUET_DIGEST, { ...CACHED_QUERY_OPTIONS, pollInterval: visible ? SLOW_POLL_MS : 0 });
  const { data: feedData } = useQuery<{ duetFeed: DuetFeedItem[] }>(GET_DUET_FEED, { ...CACHED_QUERY_OPTIONS, variables: { limit: 20 }, pollInterval: visible ? SLOW_POLL_MS : 0 });
  const { data: retroData } = useQuery<{ duetRetro: DuetRetro | null }>(GET_DUET_RETRO, { ...CACHED_QUERY_OPTIONS, pollInterval: visible ? MINUTE_POLL_MS * 5 : 0 });
  const { data: qaControlData } = useQuery<{ duetQaControl: DuetQaControlData }>(GET_DUET_QA_CONTROL, { ...CACHED_QUERY_OPTIONS, pollInterval: visible ? SLOW_POLL_MS : 0 });
  const { data: capacityData } = useQuery<{ duetCapacity: DuetCapacityData }>(GET_DUET_CAPACITY, { ...CACHED_QUERY_OPTIONS, pollInterval: visible ? MINUTE_POLL_MS : 0 });
  const { data: riskData } = useQuery<{ duetRisk: DuetRiskData }>(GET_DUET_RISK, { ...CACHED_QUERY_OPTIONS, pollInterval: visible ? MINUTE_POLL_MS : 0 });
  const { data: draftData } = useQuery<{ duetDrafts: DuetDraftData[] }>(GET_DUET_DRAFTS, { ...CACHED_QUERY_OPTIONS, pollInterval: visible ? MINUTE_POLL_MS : 0 });
  const [sendDraft, sendDraftState] = useMutation(DUET_SEND_DRAFT, { refetchQueries: [{ query: GET_DUET_DRAFTS }], awaitRefetchQueries: true });
  const [dismissDraft] = useMutation(DUET_DISMISS_DRAFT, { refetchQueries: [{ query: GET_DUET_DRAFTS }], awaitRefetchQueries: true });
  const [undoAction, undoActionState] = useMutation(DUET_UNDO_ACTION, { refetchQueries: [{ query: GET_DUET_FEED, variables: { limit: 20 } }, { query: GET_DUET_ACTIONS }], awaitRefetchQueries: true });
  const [stopQa, stopQaState] = useMutation(DUET_QA_STOP, { refetchQueries: [{ query: GET_DUET_QA_CONTROL }], awaitRefetchQueries: true });
  const [prioritizeQa, prioritizeQaState] = useMutation(DUET_QA_PRIORITIZE, { refetchQueries: [{ query: GET_DUET_QA_CONTROL }], awaitRefetchQueries: true });
  const [reportActivity, activityState] = useMutation(DUET_ACTIVITY);
  const [sendMessage, sendState] = useMutation<{ sendDuetMessage: DuetMessage }>(SEND_DUET_MESSAGE);
  const [answer] = useMutation<{ answerDuet: DuetMessage }>(ANSWER_DUET);
  const [move] = useMutation<{ movePlanItem: DuetPlan }>(MOVE_PLAN_ITEM);
  const [lock] = useMutation(LOCK_PLAN_ITEM);
  const [setState] = useMutation(SET_PLAN_ITEM_STATE);
  const [remove] = useMutation<{ removePlanItem: DuetPlan }>(REMOVE_PLAN_ITEM);
  const [setPaused, pausing] = useMutation(SET_DUET_PAUSED, { refetchQueries: [{ query: GET_DUET_STATUS }], awaitRefetchQueries: true });
  const [markSeen] = useMutation(MARK_DUET_SEEN);

  const plan = planData?.duetPlan ?? null;
  const items = plan?.items ?? [];
  const messages = messageData?.duetMessages ?? [];
  const actions = actionData?.duetActions ?? [];

  const [dossierKey, setDossierKey] = useState<string | null>(null);
  const [filter, setFilter] = useState<PlanFilter>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const [planOpen, setPlanOpen] = useState(!phone);
  const [timelineOpen, setTimelineOpen] = useState(!phone);
  const [allActions, setAllActions] = useState(false);
  const [draft, setDraft] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [fence, setFence] = useState<{ id: string; count: number } | null>(null);
  const [replyTo, setReplyTo] = useState<DuetQuote | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const flashTimer = useRef<number | null>(null);
  const seenSent = useRef(false);

  const fail = (failure: unknown) => setToast({ message: errorText(failure), type: 'error' });
  const failMessage = (message: string) => setToast({ message, type: 'error' });

  useEffect(() => {
    if (fence || messages.length === 0) return;
    const id = firstUnseenId(messages);
    if (id) setFence({ id, count: messages.filter((message) => message.unseen).length });
  }, [messages, fence]);

  useEffect(() => {
    const element = logRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages.length]);

  useEffect(() => {
    const flush = () => {
      if (seenSent.current) return;
      seenSent.current = true;
      void markSeen().catch(() => undefined).finally(() => { seenSent.current = false; });
    };
    const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      void markSeen().catch(() => undefined);
    };
  }, [markSeen]);

  useEffect(() => () => { if (flashTimer.current !== null) window.clearTimeout(flashTimer.current); }, []);

  const jumpTo = (id: string) => {
    const target = document.getElementById(messageAnchor(id));
    if (!target) return;
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setFlashId(id);
    if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => { flashTimer.current = null; setFlashId(null); }, FLASH_MS);
  };

  const startReply = (quote: DuetQuote) => {
    setReplyTo(quote);
    composerRef.current?.focus();
  };

  const refetchAll = () => { void refetchMessages(); void refetchActions(); void refetchPlan(); };

  const act = (message: DuetMessage, action: MessageAction) => {
    const target = actionTarget(action);
    if (target.kind === 'navigate') return onNavigate(target.to);
    if (target.kind === 'external') {
      window.open(target.to, '_blank', 'noopener,noreferrer');
      return;
    }
    answer({ variables: { messageId: message.id, actionId: action.id } })
      .then(() => { setToast({ message: action.label, type: 'success' }); refetchAll(); })
      .catch(fail);
  };

  const send = () => {
    const text = draft.trim();
    if (!text || sendState.loading) return;
    sendMessage({ variables: { text, replyToId: replyTo?.id ?? null } })
      .then(() => { setDraft(''); setReplyTo(null); void refetchMessages(); })
      .catch(fail);
  };

  const writePlan = (cache: { writeQuery: (options: { query: typeof GET_DUET_PLAN; data: { duetPlan: DuetPlan } }) => void }, next: DuetPlan | undefined) => {
    if (next) cache.writeQuery({ query: GET_DUET_PLAN, data: { duetPlan: next } });
  };

  const moveItem = (id: string, toIndex: number) => {
    if (!plan || moveTarget(items, id, toIndex) === null) return;
    move({
      variables: { id, toIndex },
      optimisticResponse: { movePlanItem: { ...plan, items: reorder(items, id, toIndex) } },
      update: (cache, { data }) => writePlan(cache, data?.movePlanItem),
    }).catch((failure: unknown) => { fail(failure); void refetchPlan(); });
  };

  const drop = (targetId: string) => {
    const to = items.findIndex((item) => item.id === targetId);
    if (dragId && to >= 0) moveItem(dragId, to);
    setDragId(null);
  };

  const toggleLock = (item: PlanItem) => {
    lock({ variables: { id: item.id, locked: !item.locked }, optimisticResponse: { lockPlanItem: { ...item, locked: !item.locked } } }).catch(fail);
  };

  const endDay = () => {
    reportActivity({ variables: { kind: 'end' } }).then(() => {
      markDoneToday();
      setToast({ message: 'Marked done for today', type: 'success' });
    }).catch(() => undefined);
  };

  const markDone = (item: PlanItem) => {
    setState({ variables: { id: item.id, state: 'done' }, optimisticResponse: { setPlanItemState: { ...item, state: 'done' } } }).then(() => void refetchPlan()).catch(fail);
  };

  const removeItem = (item: PlanItem) => {
    remove({ variables: { id: item.id }, update: (cache, { data }) => writePlan(cache, data?.removePlanItem) }).catch(fail);
  };

  const shown = filterPlan([...items], filter);
  const doneKeys = new Set(items.filter((item) => item.state === 'done' && item.ticketKey).map((item) => item.ticketKey));
  const listedActions = allActions ? actions : actions.slice(0, TIMELINE_SHOWN);
  const line = plan ? workableLine(plan) : null;
  const agent = agentData?.duetAgent;
  const health = progressData?.duetHealth;
  const problems = health && !health.ok ? health.problems : [];
  const updatedAt = plan?.updatedAt ?? null;

  return (
    <Page width="full" className="relative pb-6 min-[1101px]:flex min-[1101px]:h-dvh min-[1101px]:flex-col min-[1101px]:overflow-hidden">
      <header className="mb-4 flex flex-none flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-balance font-display text-[clamp(1.85rem,3vw,2.4rem)] leading-[1.05] font-bold">Duet</h1>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-pretty text-base text-secondary-foreground">
            {plan && <>{dayLabel(plan.date)}<span aria-hidden="true">·</span></>}
            {updatedAt && <><span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground"><Sparkles size={14} aria-hidden="true" className="text-accent" />Plan updated {hhmm(updatedAt)}</span><span aria-hidden="true">·</span></>}
            <button type="button" className="inline-flex items-center gap-1.5 text-sm text-accent hover:underline max-[760px]:min-h-11" onClick={() => onNavigate('/agents?tab=library&agent=duet')}><Bot size={14} aria-hidden="true" />Duet agent · {status.promptVersion || 'v1'} · settings</button>
          </p>
        </div>
        <div className="flex flex-none flex-wrap items-center gap-2">
          <Button disabled={pausing.loading} onClick={() => setPaused({ variables: { paused: !status.paused } }).catch(fail)}>{status.paused ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}{status.paused ? 'Resume' : 'Pause'}</Button>
          <Button disabled={activityState.loading} onClick={endDay}><Moon size={15} aria-hidden="true" />Done for today</Button>
          <Button variant="ghost" onClick={() => setSettingsOpen(true)}><Settings2 size={15} aria-hidden="true" />Settings</Button>
        </div>
      </header>

      {problems.length > 0 && (
        <div className="mb-4 flex-none rounded-md border border-status-conflict/40 bg-status-conflict-bg px-4 py-3 text-sm text-status-conflict" role="alert">
          <p className="flex items-center gap-2 font-semibold"><AlertTriangle size={15} aria-hidden="true" />Duet cannot work properly right now</p>
          <ul className="m-0 mt-1.5 list-disc pl-9">{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>
        </div>
      )}

      {status.paused && (
        <div className="mb-4 flex flex-none flex-wrap items-center justify-between gap-3 rounded-md border border-status-warn/40 bg-status-warn-bg px-4 py-3 text-sm text-status-warn" role="status">
          <span className="flex items-center gap-2"><Pause size={15} aria-hidden="true" />Duet is paused. It takes no new actions until you resume.</span>
          <Button size="sm" disabled={pausing.loading} onClick={() => setPaused({ variables: { paused: false } }).catch(fail)}><Play size={14} aria-hidden="true" />Resume</Button>
        </div>
      )}

      <div className="grid items-start gap-5 grid-cols-[minmax(0,1.75fr)_minmax(340px,1fr)] max-[1100px]:grid-cols-1 min-[1101px]:min-h-0 min-[1101px]:flex-1 min-[1101px]:items-stretch">
        <article className={cn(panelClass, 'flex flex-col overflow-hidden min-[1101px]:h-full min-[1101px]:min-h-0 max-[1100px]:h-[max(520px,calc(100dvh-230px))]')} aria-label="Chat with Duet">
          <header className={panelHeaderClass}>
            <h2 className={cn(panelTitleClass, 'flex items-center gap-2')}><Sparkles size={16} aria-hidden="true" className="text-accent" />Duet</h2>
            <span className="flex items-center gap-1.5 text-sm text-muted-foreground"><span className={cn('size-2 rounded-full', status.paused ? 'bg-status-warn' : 'bg-status-merged')} aria-hidden="true" />{status.paused ? 'paused' : 'watching GitHub, Jira, Discord, QA'}</span>
          </header>
          <div ref={logRef} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5 max-[760px]:px-4" role="log" aria-label="Conversation">
            {messagesError && messages.length === 0 && <p className="text-sm text-status-conflict" role="alert">The conversation failed to load: {messagesError.message}</p>}
            {messagesLoading && messages.length === 0 && !messagesError && <p className="text-sm text-muted-foreground" role="status">Loading the conversation…</p>}
            {!messagesLoading && !messagesError && messages.length === 0 && <p className="text-sm text-muted-foreground">No messages yet. Duet writes here when something needs you, and answers what you tell it.</p>}
            <ol className="m-0 flex min-w-0 list-none flex-col gap-6 p-0">
              {messages.map((message) => (
                <React.Fragment key={message.id}>
                  {fence && message.id === fence.id && (
                    <li className="flex items-center gap-3 text-sm font-semibold text-accent" role="separator">
                      <span className="h-px flex-1 bg-accent/40" aria-hidden="true" />{fence.count} new since you last looked<span className="h-px flex-1 bg-accent/40" aria-hidden="true" />
                    </li>
                  )}
                  <DuetMessageItem message={message} onAct={act} claims={claimsFor(message, claimData?.duetClaims ?? [])} onReply={startReply} onJump={jumpTo} flash={flashId === message.id} />
                </React.Fragment>
              ))}
            </ol>
          </div>
          <div className="border-t border-border bg-surface-0 px-5 pt-3.5 pb-[max(1rem,env(safe-area-inset-bottom))] max-[760px]:px-3">
            <div className="flex min-w-0 flex-col gap-2 rounded-[14px] border border-border-glow bg-surface-1 px-3.5 pt-3 pb-2.5 focus-within:border-border-accent">
              {replyTo && (
                <div className="flex min-w-0 items-center gap-1.5">
                  <DuetQuoteView quote={replyTo} className="flex-1 bg-surface-0" />
                  <button type="button" className="flex-none rounded-xs p-1 text-muted-foreground hover:bg-surface-2 hover:text-foreground max-[760px]:min-h-11 max-[760px]:min-w-11" aria-label="Cancel reply" title="Cancel reply" onClick={() => setReplyTo(null)}><X size={15} aria-hidden="true" /></button>
                </div>
              )}
              <textarea
                ref={composerRef}
                className="max-h-56 min-h-[84px] min-w-0 resize-none bg-transparent px-1 py-0.5 font-body text-base leading-relaxed text-foreground placeholder:text-muted-foreground focus-visible:outline-none"
                rows={3}
                value={draft}
                placeholder="Tell Duet…"
                aria-label="Message Duet"
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send(); }
                  if (event.key === 'Escape' && replyTo) setReplyTo(null);
                }}
              />
              <div className="flex items-center gap-2">
                <span className="text-[0.8rem] text-muted-foreground max-[760px]:hidden">Enter to send, Shift+Enter for a new line. Locked items keep their place.</span>
                <span className="flex-1" />
                <button type="button" className="inline-flex size-10 flex-none items-center justify-center rounded-[10px] border border-transparent bg-accent text-black hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-40 max-[900px]:size-11" disabled={!draft.trim() || sendState.loading} aria-label="Send to Duet" title="Send to Duet" onClick={send}>
                  {sendState.loading ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : <ArrowUp size={18} aria-hidden="true" />}
                </button>
              </div>
            </div>
          </div>
        </article>

        <div className={cn('grid min-w-0 gap-5 min-[1101px]:h-full min-[1101px]:min-h-0 min-[1101px]:overflow-y-auto min-[1101px]:overscroll-contain', progressData?.duetProgress ? 'min-[1101px]:grid-rows-[auto_minmax(320px,55fr)_minmax(260px,45fr)_auto_auto]' : 'min-[1101px]:grid-rows-[minmax(320px,55fr)_minmax(260px,45fr)_auto_auto]')}>
          <DuetProgressPanel progress={progressData?.duetProgress ?? null} collapsible className="m-0" />
          <Section
            label="Next up"
            title="Next up"
            meta={plan ? `${openCount(items)} open` : undefined}
            open={planOpen}
            onToggle={() => setPlanOpen((value) => !value)}
            extra={(
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter">
                {PLAN_FILTERS.map((option) => (
                  <button key={option.value} type="button" aria-pressed={filter === option.value} onClick={() => setFilter(option.value)} className={cn('min-h-8 rounded-full border px-3 text-sm max-[760px]:min-h-11', filter === option.value ? 'border-border-glow bg-surface-2 text-foreground' : 'border-border bg-transparent text-secondary-foreground')}>
                    {option.label} <span className="text-muted-foreground tabular-nums">{items.filter((item) => matchesFilter(item, option.value)).length}</span>
                  </button>
                ))}
              </div>
            )}
          >
            {planError && !plan && <p className={cn(hint, 'text-status-conflict')} role="alert">The plan failed to load: {planError.message}</p>}
            {planLoading && !plan && !planError && <p className={hint} role="status">Loading the plan…</p>}
            {plan && line && (
              <p className="border-b border-border bg-surface-1/50 px-4 py-2.5 text-sm text-secondary-foreground"><b className="font-semibold text-foreground">{line.workable}</b> · {line.held}</p>
            )}
            <ol className="m-0 list-none p-0">
              {shown.map((item) => {
                const index = items.findIndex((row) => row.id === item.id);
                const expanded = openId === item.id;
                const afterDone = item.after ? doneKeys.has(item.after) : false;
                const hasSession = Boolean(item.sessionId);
                return (
                  <li
                    key={item.id}
                    draggable={!item.locked}
                    onDragStart={() => setDragId(item.id)}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={() => drop(item.id)}
                    className={cn('grid grid-cols-[4px_minmax(0,1fr)] border-b border-border last:border-b-0', dragId === item.id && 'opacity-50', item.state === 'done' && 'opacity-60')}
                  >
                    <span className={BAR[item.state] ?? 'bg-border-glow'} aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="flex min-w-0 items-start gap-2.5 py-3 pr-2.5 pl-3">
                        <GripVertical size={16} aria-hidden="true" className={cn('mt-1 flex-none text-muted-foreground', item.locked ? 'opacity-30' : 'cursor-grab')} />
                        <button type="button" className="grid min-w-0 flex-1 gap-1 text-left" aria-expanded={expanded} onClick={() => setOpenId(expanded ? null : item.id)}>
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="text-sm text-muted-foreground tabular-nums">{index + 1}</span>
                            <span className={cn(chipClass, KIND[item.kind] ?? KIND.Fix)}>{item.kind}</span>
                            {item.ticketKey && <span className="font-mono text-[0.85rem] font-bold text-accent">{item.ticketKey}</span>}
                            {item.locked && <Lock size={13} aria-label="Locked" className="text-status-warn" />}
                            <span className={cn('ml-auto flex items-center gap-1.5 text-sm font-semibold', STATE[item.state])}>{item.state === 'running' && <Loader2 size={13} className="animate-spin" aria-hidden="true" />}{STATE_LABEL[item.state] ?? item.state}</span>
                          </span>
                          <span className={cn('text-[0.95rem] font-medium leading-snug', item.state === 'done' && 'line-through decoration-muted-foreground')}>{item.title}</span>
                          {(item.gate || item.mergeText) && (
                            <span className="flex flex-wrap gap-1.5">
                              {item.mergeText && <span className="rounded-xs border border-accent/40 bg-accent-dim px-1.5 py-px text-xs text-accent">{item.mergeText}</span>}
                              {item.gate && <span className="rounded-xs border border-status-warn/40 px-1.5 py-px text-xs text-status-warn">{item.gate}</span>}
                            </span>
                          )}
                        </button>
                        <span className="mt-0.5 text-muted-foreground" aria-hidden="true">{expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</span>
                      </div>
                      {expanded && (
                        <div className="grid gap-2 border-t border-border bg-surface-1/50 px-4 py-3.5">
                          <p className="text-pretty text-sm leading-relaxed text-secondary-foreground">{item.why}</p>
                          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                            <span>{item.weight === 'heavy' ? 'Heavy' : 'Light'} session</span>
                            {item.after && <span className={cn('inline-flex items-center gap-1.5', afterDone && 'text-status-merged')}><Link2 size={13} aria-hidden="true" />After {item.after}{afterDone && ' (done)'}</span>}
                            <span>{item.updatedBy === 'developer' ? 'Edited by you' : `Set by ${item.updatedBy}`}</span>
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <Button size="sm" variant="ghost" className="px-2" aria-label={`Move ${item.ticketKey ?? item.title} up`} disabled={moveTarget(items, item.id, index - 1) === null} onClick={() => moveItem(item.id, index - 1)}><ChevronUp size={14} aria-hidden="true" />Up</Button>
                            <Button size="sm" variant="ghost" className="px-2" aria-label={`Move ${item.ticketKey ?? item.title} down`} disabled={moveTarget(items, item.id, index + 1) === null} onClick={() => moveItem(item.id, index + 1)}><ChevronDown size={14} aria-hidden="true" />Down</Button>
                            <Button size="sm" variant="ghost" className="px-2" aria-pressed={item.locked} onClick={() => toggleLock(item)}>{item.locked ? <Unlock size={14} aria-hidden="true" /> : <Lock size={14} aria-hidden="true" />}{item.locked ? 'Unlock' : 'Lock'}</Button>
                            <Button size="sm" variant="ghost" className="px-2" disabled={item.state === 'done'} onClick={() => markDone(item)}><Check size={14} aria-hidden="true" />Done</Button>
                            <Button size="sm" variant="ghost" className="px-2" aria-label={`Remove ${item.ticketKey ?? item.title}`} onClick={() => removeItem(item)}><Trash2 size={14} aria-hidden="true" />Remove</Button>
                            {hasSession && <Button size="sm" className="px-2.5" onClick={() => onNavigate(sessionUrl(item.sessionId))}><TerminalSquare size={14} aria-hidden="true" />Session</Button>}
                          </div>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
              {plan && shown.length === 0 && <li className="px-5 py-5 text-sm text-muted-foreground">{items.length === 0 ? 'Nothing planned today yet.' : 'Nothing in this filter.'}</li>}
            </ol>
            {plan && (
              <button type="button" className="flex w-full items-center gap-2 border-t border-border px-4 py-3 text-left text-sm text-muted-foreground hover:text-foreground max-[760px]:min-h-11" onClick={() => setAddOpen(true)}><Plus size={15} aria-hidden="true" />Add an item</button>
            )}
          </Section>

          <Section label="Duet did on its own" title="Duet did on its own" meta={`today · ${actions.length}`} open={timelineOpen} onToggle={() => setTimelineOpen((value) => !value)}>
            {actionsError && actions.length === 0 && <p className={cn(hint, 'text-status-conflict')} role="alert">The timeline failed to load: {actionsError.message}</p>}
            {actionsLoading && actions.length === 0 && !actionsError && <p className={hint} role="status">Loading the timeline…</p>}
            {!actionsLoading && !actionsError && actions.length === 0 && <p className={hint}>Duet has not done anything on its own today.</p>}
            <ol className="m-0 list-none p-0">
              {listedActions.map((action) => {
                const Icon = SOURCE[action.source] ?? Cpu;
                return (
                  <li key={action.id} className="grid grid-cols-[46px_minmax(0,1fr)] gap-2.5 border-b border-border px-4 py-3 last:border-b-0">
                    <span className={cn(timeClass, 'pt-0.5')}>{hhmm(action.at)}</span>
                    <div className="grid min-w-0 gap-1">
                      <p className="flex items-start gap-2 text-sm text-secondary-foreground"><Icon size={15} aria-hidden="true" className="mt-0.5 flex-none" /><span className="sr-only">{action.source}: </span><span className="min-w-0">{action.saw}</span></p>
                      <p className="flex items-start gap-2 text-[0.95rem] font-medium leading-snug text-foreground"><ArrowRight size={15} aria-hidden="true" className="mt-1 flex-none text-accent" /><span className="min-w-0">{action.did}</span></p>
                      <p className="pl-[23px] text-sm text-status-merged">{action.result}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
            {actions.length > TIMELINE_SHOWN && (
              <button type="button" className="flex w-full items-center justify-between border-t border-border px-4 py-3 text-left text-sm text-muted-foreground hover:text-foreground max-[760px]:min-h-11" aria-expanded={allActions} onClick={() => setAllActions((value) => !value)}>
                <span>{allActions ? 'Show the latest 5' : `Show all (${actions.length})`}</span>
                {allActions ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
              </button>
            )}
          </Section>

          <DuetCapacity capacity={capacityData?.duetCapacity ?? null} />

          <DuetRiskCard risk={riskData?.duetRisk ?? null} onOpen={setDossierKey} />

          <DuetDrafts drafts={draftData?.duetDrafts ?? []} busy={sendDraftState.loading} onSend={(id, pin) => sendDraft({ variables: { id, pin } }).catch(fail)} onDismiss={(id) => dismissDraft({ variables: { id } }).catch(fail)} />

          <DuetQaControl control={qaControlData?.duetQaControl ?? null} busy={stopQaState.loading || prioritizeQaState.loading} onStop={(key) => stopQa({ variables: { key } }).catch(fail)} onFirst={(key) => prioritizeQa({ variables: { key } }).catch(fail)} />

          <DuetDigest buckets={digestData?.duetDigest ?? []} onOpen={setDossierKey} />

          <DuetFeed items={feedData?.duetFeed ?? []} busy={undoActionState.loading} onUndo={(id) => undoAction({ variables: { id } }).catch(fail)} />

          <DuetRetroCard retro={retroData?.duetRetro ?? null} />
        </div>
      </div>

      <DuetDossierDrawer ticketKey={dossierKey} onClose={() => setDossierKey(null)} />

      <DuetSettingsDialog open={settingsOpen} agent={agent} onClose={() => setSettingsOpen(false)} onSaved={() => { setToast({ message: 'Duet settings saved', type: 'success' }); void refetchAgent(); }} />
      <AddItemDialog open={addOpen} onClose={() => setAddOpen(false)} onAdded={() => setToast({ message: 'Added to the plan', type: 'success' })} onFail={failMessage} />

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </Page>
  );
};

/** Duet: a pair that talks first. The conversation is the page; the plan and what Duet did on its own sit beside it. */
const DuetPage: React.FC<{ onNavigate: (path: string) => void }> = ({ onNavigate }) => {
  const visible = usePageVisible();
  const { data, loading, error, refetch } = useQuery<{ duetStatus: DuetStatus }>(GET_DUET_STATUS, { ...CACHED_QUERY_OPTIONS, pollInterval: visible ? POLL_MS : 0 });
  const [start, starting] = useMutation(START_DUET, { refetchQueries: [{ query: GET_DUET_STATUS }], awaitRefetchQueries: true });
  const [failure, setFailure] = useState<string | null>(null);
  const status = data?.duetStatus ?? null;

  if (!status && loading) return <Page width="full"><LoadingSkeleton /></Page>;
  if (!status) {
    return (
      <Notice icon={Sparkles} title="Duet did not load" action={<Button onClick={() => void refetch()}>Try again</Button>}>
        <span role="alert">{error ? error.message : 'The server sent no Duet status.'}</span>
      </Notice>
    );
  }
  if (status.state === 'unavailable') {
    return <Notice icon={Sparkles} title="Duet is not available here">Duet runs on the workspace DOCK.</Notice>;
  }
  if (status.state === 'none') {
    return (
      <Notice
        icon={Sparkles}
        title="Set up Duet"
        action={(
          <>
            <Button variant="primary" disabled={starting.loading} onClick={() => { setFailure(null); start().catch((problem: unknown) => setFailure(errorText(problem))); }}><Sparkles size={15} aria-hidden="true" />Open Duet</Button>
            {failure && <p className="text-sm text-status-conflict" role="alert">{failure}</p>}
          </>
        )}
      >
        Duet is your lead agent. It keeps today's plan, wakes on events and runs work through the Conductor and its gates. It starts when you open it.
      </Notice>
    );
  }
  return <DuetWorkspace status={status} onNavigate={onNavigate} />;
};

export default DuetPage;
