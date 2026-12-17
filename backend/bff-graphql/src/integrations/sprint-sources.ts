export const SPRINT_SOURCES_PREFIX = 'sprintSources:';
export const SPRINT_SOURCE_FIELDS = ['contract', 'storyboard', 'figma', 'notes'] as const;
export type SprintSourceField = (typeof SPRINT_SOURCE_FIELDS)[number];
export type SprintSources = Record<SprintSourceField, string>;
const MAX_FIELD = 4000;
const LABEL: Record<SprintSourceField, string> = { contract: 'contract', storyboard: 'storyboard', figma: 'Figma', notes: 'notes' };

export class SprintSourcesInputError extends Error {}

export const emptySprintSources = (): SprintSources => ({ contract: '', storyboard: '', figma: '', notes: '' });

export function parseSprintSources(raw: unknown): SprintSources {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try { value = JSON.parse(raw || '{}'); } catch { throw new SprintSourcesInputError('Sprint sources must be JSON'); }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SprintSourcesInputError('Sprint sources must be an object');
  const record = value as Record<string, unknown>;
  const sources = emptySprintSources();
  for (const field of SPRINT_SOURCE_FIELDS) {
    const text = record[field];
    if (text === undefined || text === null) continue;
    if (typeof text !== 'string') throw new SprintSourcesInputError(`${field} must be text`);
    if (text.length > MAX_FIELD) throw new SprintSourcesInputError(`${field} is longer than ${MAX_FIELD} characters`);
    sources[field] = text.trim();
  }
  return sources;
}

export function readSprintSources(raw: string | null | undefined): SprintSources {
  try { return parseSprintSources(raw ?? '{}'); } catch { return emptySprintSources(); }
}

export const firstLink = (text: string): string | null => /https?:\/\/\S+/.exec(text)?.[0] ?? null;

export function sprintSourcesLine(sprint: string, sources: SprintSources): string | null {
  const parts = SPRINT_SOURCE_FIELDS.filter((field) => sources[field]).map((field) => `${LABEL[field]}: ${sources[field].replace(/\s+/g, ' ')}`);
  return parts.length ? `Sprint sources (${sprint}, Planning): ${parts.join(' | ')}` : null;
}

export interface SprintSourcesStore {
  getSettingValues(keys: string[]): Promise<Array<{ key: string; value: string }>>;
  upsertSetting(key: string, value: string, description?: string): Promise<unknown>;
}

export class SprintSourcesService {
  constructor(private readonly store: SprintSourcesStore) {}

  async get(sprint: string): Promise<SprintSources> {
    const name = sprint.trim();
    if (!name) return emptySprintSources();
    return readSprintSources((await this.store.getSettingValues([`${SPRINT_SOURCES_PREFIX}${name}`]))[0]?.value);
  }

  async save(sprint: string, raw: unknown): Promise<SprintSources> {
    const name = typeof sprint === 'string' ? sprint.trim() : '';
    if (!name || name.length > 120) throw new SprintSourcesInputError('A sprint name is required');
    const sources = parseSprintSources(raw);
    await this.store.upsertSetting(`${SPRINT_SOURCES_PREFIX}${name}`, JSON.stringify(sources), `Contract, storyboard, Figma and notes of ${name}, kept in DOCK only`);
    return sources;
  }
}
