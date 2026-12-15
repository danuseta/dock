export type DuetSource = 'GitHub' | 'Jira' | 'Discord' | 'Session' | 'QA' | 'Machine' | 'You' | 'Duet';

export interface DuetEventInput { source: DuetSource; kind: string; ticketKey?: string | null; summary: string; dedupKey: string; payload?: unknown; forLead?: boolean; dueAt?: Date | null }

export interface StoredEvent {
  id: string;
  developer: string;
  source: string;
  kind: string;
  ticketKey: string | null;
  summary: string;
  payload: string | null;
  dedupKey: string;
  forLead: boolean;
  receivedAt: Date;
  dueAt: Date | null;
  readAt: Date | null;
  turnMessageId: number | null;
}

export interface DuetBusStore {
  /** null when the dedupKey is already stored. */
  createEvent(row: Omit<StoredEvent, 'id' | 'receivedAt' | 'readAt' | 'turnMessageId'>): Promise<StoredEvent | null>;
  unread(developer: string, max: number, now: Date): Promise<StoredEvent[]>;
  markRead(ids: string[], turnMessageId: number, now: Date): Promise<unknown>;
  hasEvent(dedupKey: string): Promise<boolean>;
}

export interface DuetBusDeps {
  store: DuetBusStore;
  developer(): string;
  /** Ticket keys of the developer's Jira tickets. */
  myKeys(): Promise<Set<string>>;
  /** The Discord ids that count as the developer. */
  myDiscordIds(): Promise<string[]>;
  now(): Date;
}

export function isQuiet(event: Pick<StoredEvent, 'payload'>): boolean {
  try {
    return (JSON.parse(event.payload ?? 'null') as { quiet?: unknown } | null)?.quiet === true;
  } catch {
    return false;
  }
}

export function youMessageId(event: Pick<StoredEvent, 'kind' | 'dedupKey'>): string | null {
  return event.kind === 'you.message' && event.dedupKey.startsWith('message:') ? event.dedupKey.slice('message:'.length) || null : null;
}

const ALWAYS_MINE = new Set<string>(['Machine', 'Session', 'You', 'Duet']);
const MAX_SUMMARY = 2100;
const MAX_PAYLOAD = 4000;

export class DuetBus {
  onEvent: (event: StoredEvent) => void = () => undefined;

  constructor(private readonly deps: DuetBusDeps) {}

  async mine(input: DuetEventInput): Promise<boolean> {
    if (ALWAYS_MINE.has(input.source)) return true;
    if (input.forLead) return true;
    if (input.ticketKey && (await this.deps.myKeys()).has(input.ticketKey.toUpperCase())) return true;
    if (input.source === 'Discord') {
      const mentions = (input.payload as { mentions?: unknown } | null | undefined)?.mentions;
      const ids = await this.deps.myDiscordIds();
      return Array.isArray(mentions) && mentions.some((id) => ids.includes(String(id)));
    }
    return false;
  }

  async emit(input: DuetEventInput): Promise<StoredEvent | null> {
    if (!input.dedupKey || !input.summary.trim()) return null;
    if (!(await this.mine(input))) return null;
    const payload = input.payload === undefined ? null : JSON.stringify(input.payload).slice(0, MAX_PAYLOAD);
    const stored = await this.deps.store.createEvent({
      developer: this.deps.developer(),
      source: input.source,
      kind: input.kind,
      ticketKey: input.ticketKey ? input.ticketKey.toUpperCase() : null,
      summary: input.summary.trim().slice(0, MAX_SUMMARY),
      payload,
      dedupKey: input.dedupKey.slice(0, 300),
      forLead: input.forLead === true,
      dueAt: input.dueAt ?? null,
    });
    if (stored) {
      try {
        this.onEvent(stored);
      } catch (error) {
        console.warn('[DuetBus] onEvent failed:', error instanceof Error ? error.message : 'unknown error');
      }
    }
    return stored;
  }

  has(dedupKey: string): Promise<boolean> {
    return this.deps.store.hasEvent(dedupKey.slice(0, 300));
  }

  async unread(developer: string, max: number): Promise<StoredEvent[]> {
    return (await this.deps.store.unread(developer, max, this.deps.now())).filter((event) => !event.forLead);
  }

  coalesce(events: StoredEvent[]): string[] {
    const groups = new Map<string, { first: StoredEvent; last: StoredEvent; count: number }>();
    for (const event of [...events].sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime())) {
      if (event.forLead) continue;
      const asked = youMessageId(event);
      const group = asked ? `${event.kind}|${asked}` : `${event.kind}|${event.ticketKey ?? ''}`;
      const seen = groups.get(group);
      if (seen) {
        seen.count += 1;
        seen.last = event;
      } else groups.set(group, { first: event, last: event, count: 1 });
    }
    return [...groups.values()].map(({ last, count }) => {
      const asked = youMessageId(last);
      return `[${last.source}]${asked ? ` [id ${asked}]` : ''} ${last.summary}${count > 1 ? ` (x${count})` : ''}`;
    });
  }

  async markRead(ids: string[], turnMessageId: number): Promise<void> {
    if (ids.length) await this.deps.store.markRead(ids, turnMessageId, this.deps.now());
  }
}
