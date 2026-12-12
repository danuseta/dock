import type { Triage } from './duet-plan';

export type StateKind = 'triage' | 'rerun-spec' | 'open-ask' | 'revision' | 'guess-show' | 'fsm';

export interface StateRow { ticketKey: string; kind: StateKind; ref: string; value: string }

export interface TicketStateStore {
  loadState(developer: string): Promise<StateRow[]>;
  saveState(developer: string, row: StateRow): Promise<unknown>;
  deleteState(developer: string, kind: StateKind, ref: string): Promise<unknown>;
}

export class MemoryTicketState implements TicketStateStore {
  private readonly rows = new Map<string, StateRow & { developer: string }>();

  async loadState(developer: string) {
    return [...this.rows.values()].filter((row) => row.developer === developer);
  }

  async saveState(developer: string, row: StateRow) {
    this.rows.set(`${developer}|${row.kind}|${row.ref}`, { ...row, developer });
  }

  async deleteState(developer: string, kind: StateKind, ref: string) {
    this.rows.delete(`${developer}|${kind}|${ref}`);
  }
}

export interface Dossier {
  ticketKey: string;
  triage: (Triage & { at: string }) | null;
  decisions: Array<{ text: string; at: string }>;
  attempts: Array<{ what: string; at: string; result: string }>;
  qaRunId: string | null;
  qaVerdict: string | null;
  testedHeadBe: string | null;
  testedHeadFe: string | null;
}

export interface DossierStore {
  dossier(developer: string, ticketKey: string): Promise<Dossier | null>;
  saveDossier(developer: string, dossier: Dossier): Promise<unknown>;
}

export class MemoryDossierStore implements DossierStore {
  private readonly rows = new Map<string, Dossier>();

  async dossier(developer: string, ticketKey: string) {
    return this.rows.get(`${developer}|${ticketKey}`) ?? null;
  }

  async saveDossier(developer: string, dossier: Dossier) {
    this.rows.set(`${developer}|${dossier.ticketKey}`, dossier);
  }
}

const MAX_ENTRIES = 20;
const MAX_TEXT = 500;
const cut = (text: string) => text.slice(0, MAX_TEXT);
const last = <T>(list: T[], item: T) => [...list, item].slice(-MAX_ENTRIES);

export const emptyDossier = (ticketKey: string): Dossier =>
  ({ ticketKey, triage: null, decisions: [], attempts: [], qaRunId: null, qaVerdict: null, testedHeadBe: null, testedHeadFe: null });

export const withTriage = (dossier: Dossier, triage: Triage, at: Date): Dossier =>
  ({ ...dossier, triage: { cause: triage.cause, evidence: cut(triage.evidence), at: at.toISOString() } });

export const withDecision = (dossier: Dossier, text: string, at: Date): Dossier =>
  ({ ...dossier, decisions: last(dossier.decisions, { text: cut(text), at: at.toISOString() }) });

export const withAttempt = (dossier: Dossier, what: string, result: string, at: Date): Dossier =>
  ({ ...dossier, attempts: last(dossier.attempts, { what: cut(what), at: at.toISOString(), result: cut(result) }) });

export const withRun = (dossier: Dossier, runId: string, verdict: string | null, heads: { be?: string | null; fe?: string | null } = {}): Dossier =>
  ({ ...dossier, qaRunId: runId, qaVerdict: verdict, testedHeadBe: heads.be ?? dossier.testedHeadBe, testedHeadFe: heads.fe ?? dossier.testedHeadFe });

export class Dossiers {
  constructor(private readonly store: DossierStore, private readonly developer: () => string, private readonly now: () => Date = () => new Date()) {}

  async read(ticketKey: string): Promise<Dossier> {
    return await this.store.dossier(this.developer(), ticketKey.toUpperCase()) ?? emptyDossier(ticketKey.toUpperCase());
  }

  private async update(ticketKey: string, change: (dossier: Dossier) => Dossier): Promise<Dossier> {
    const next = change(await this.read(ticketKey));
    await this.store.saveDossier(this.developer(), next);
    return next;
  }

  recordTriage(ticketKey: string, triage: Triage) {
    return this.update(ticketKey, (dossier) => withTriage(dossier, triage, this.now()));
  }

  recordDecision(ticketKey: string, text: string) {
    return this.update(ticketKey, (dossier) => withDecision(dossier, text, this.now()));
  }

  recordAttempt(ticketKey: string, what: string, result: string) {
    return this.update(ticketKey, (dossier) => withAttempt(dossier, what, result, this.now()));
  }

  recordRun(ticketKey: string, runId: string, verdict: string | null, heads: { be?: string | null; fe?: string | null } = {}) {
    return this.update(ticketKey, (dossier) => withRun(dossier, runId, verdict, heads));
  }
}
