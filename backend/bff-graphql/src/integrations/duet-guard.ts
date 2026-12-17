import { DUET_BRAIN_TOOL, DUET_MCP_PREFIX, DUET_MCP_TOOLS } from './duet-mcp';

export const DUET_TITLE = /^Duet-/;
export const DUET_READ_TOOLS: ReadonlySet<string> = new Set(['Read', 'Grep', 'Glob']);
export const DUET_PERMISSION_MODE = 'plan';
const TOOL_KINDS = new Set(['tool', 'agent', 'skill']);
const HARMLESS_TOOLS: ReadonlySet<string> = new Set(['ExitPlanMode', 'TodoWrite']);
const DUET_MCP_TOOL: ReadonlySet<string> = new Set([...DUET_MCP_TOOLS, DUET_BRAIN_TOOL].map((tool) => `${DUET_MCP_PREFIX}${tool.name}`));
const allowed = (name: string) => DUET_READ_TOOLS.has(name) || HARMLESS_TOOLS.has(name) || DUET_MCP_TOOL.has(name);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export function forbiddenTool(input: unknown): string | null {
  if (!isRecord(input)) return null;
  for (const event of Array.isArray(input.events) ? input.events : []) {
    if (!isRecord(event) || !TOOL_KINDS.has(String(event.kind))) continue;
    const name = String(event.name ?? '').trim();
    if (name && !allowed(name)) return name;
  }
  for (const item of Array.isArray(input.items) ? input.items : []) {
    if (!isRecord(item) || item.role !== 'tool' || typeof item.text !== 'string') continue;
    const name = item.text.split(' · ')[0].trim();
    if (name && !allowed(name)) return name;
  }
  return null;
}

export interface DuetGuardChat {
  activity(input: unknown, machine: string): Promise<unknown>;
  delta(input: unknown, machine: string): Promise<unknown>;
  ask(input: unknown, machine: string): Promise<unknown>;
  stopTurn(sessionId: string): Promise<unknown>;
}

export interface DuetGuardDeps {
  title(sessionId: string): Promise<string | null>;
  refused(sessionId: string, what: string, stopped: boolean): Promise<unknown>;
  refuseAsk(): Error;
  allowAsk?(sessionId: string, id: number): Promise<unknown>;
}

export function ownMcpAsk(input: unknown): boolean {
  if (!isRecord(input) || input.kind !== 'permission') return false;
  let body: unknown = input.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { return false; }
  }
  return isRecord(body) && typeof body.tool === 'string' && DUET_MCP_TOOL.has(body.tool);
}

export function guardDuetChat(chat: DuetGuardChat, deps: DuetGuardDeps): void {
  const titles = new Map<string, boolean>();
  const isDuet = async (input: unknown) => {
    const id = isRecord(input) && typeof input.sessionId === 'string' ? input.sessionId : null;
    if (!id) return null;
    if (!titles.has(id)) {
      const title = await deps.title(id).catch(() => null);
      if (title === null) return null;
      if (titles.size > 500) titles.clear();
      titles.set(id, DUET_TITLE.test(title));
    }
    return titles.get(id) ? id : null;
  };
  const watch = (name: 'activity' | 'delta') => {
    const before = chat[name].bind(chat);
    chat[name] = async (input, machine) => {
      const tool = forbiddenTool(input);
      const id = tool ? await isDuet(input) : null;
      if (id && tool) await deps.refused(id, tool, true).catch(() => undefined);
      const result = await before(input, machine);
      if (id) await chat.stopTurn(id).catch(() => undefined);
      return result;
    };
  };
  watch('activity');
  watch('delta');
  const ask = chat.ask.bind(chat);
  chat.ask = async (input, machine) => {
    const id = await isDuet(input);
    if (id && deps.allowAsk && ownMcpAsk(input)) {
      const created = await ask(input, machine);
      if (isRecord(created) && typeof created.id === 'number' && created.closed !== true) await deps.allowAsk(id, created.id);
      return created;
    }
    if (id) {
      await deps.refused(id, `a ${isRecord(input) ? String(input.kind ?? 'permission') : 'permission'} request`, false).catch(() => undefined);
      throw deps.refuseAsk();
    }
    return ask(input, machine);
  };
}
