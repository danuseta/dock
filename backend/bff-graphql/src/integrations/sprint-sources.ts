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

/** The design source of the sprint for the readiness check: the Figma link, else the first link of the storyboard field. */
export const sprintDesignLink = (sources: SprintSources): string | null => firstLink(sources.figma) ?? firstLink(sources.storyboard);

export const developerReferenceLink = (developerContext: string | null | undefined): string | null =>
  /https?:\/\/[^\s)\]]+\/wiki\/[^\s)\]]+/.exec(String(developerContext ?? ''))?.[0] ?? null;

export const confluencePageId = (link: string): string | null => /\/pages\/(\d+)/.exec(link)?.[1] ?? null;

const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };

export function storageText(storage: string): string {
  return storage
    .replace(/<(br|\/p|\/li|\/h[1-6]|\/tr|\/td|\/th)\b[^>]*>/gi, (tag) => (/^<\/t[dh]/i.test(tag) ? ' | ' : '\n'))
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (_, name: string) => ENTITIES[name])
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export const PAGE_PART_CHARS = 5000;

export function textPart(text: string, part: number): { part: number; parts: number; text: string } {
  const parts = Math.max(1, Math.ceil(text.length / PAGE_PART_CHARS));
  const at = Math.min(Math.max(1, part), parts);
  return { part: at, parts, text: text.slice((at - 1) * PAGE_PART_CHARS, at * PAGE_PART_CHARS) };
}

export function developerReferenceLine(developerContext: string | null | undefined): string | null {
  const link = developerReferenceLink(developerContext);
  return link ? `Developer reference (Jira Developer Context): ${link}. Read the whole page before writing code: build detail, tests, names, and its Design and fidelity steps (download the design bundle it names). Where it and the AC disagree, the AC wins.` : null;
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
