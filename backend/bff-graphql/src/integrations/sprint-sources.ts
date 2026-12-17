export const SPRINT_SOURCES_PREFIX = 'sprintSources:';
export const SPRINT_SOURCE_FIELDS = ['contract', 'storyboard', 'figma', 'notes'] as const;
export type SprintSourceField = (typeof SPRINT_SOURCE_FIELDS)[number];
export const SPRINT_LINK_KINDS = ['contract', 'design', 'storyboard', 'figma', 'other'] as const;
export type SprintLinkKind = (typeof SPRINT_LINK_KINDS)[number];
export interface SprintLink { kind: SprintLinkKind; label: string; url: string }
export type SprintSources = Record<SprintSourceField, string> & { links: SprintLink[] };
const MAX_FIELD = 4000;
const MAX_LINKS = 40;
const MAX_LABEL = 200;
const MAX_URL = 2000;
const URL_TEXT = /https?:\/\/\S+/g;
const LINK_FIELDS: Record<SprintLinkKind, SprintSourceField | null> = { contract: 'contract', design: 'storyboard', storyboard: 'storyboard', figma: 'figma', other: null };
const KIND_LABEL: Record<SprintLinkKind, string> = { contract: 'contract', design: 'design', storyboard: 'storyboard', figma: 'Figma', other: 'other' };

export class SprintSourcesInputError extends Error {}

export const emptySprintSources = (): SprintSources => ({ contract: '', storyboard: '', figma: '', notes: '', links: [] });

const linkText = (link: SprintLink) => (link.label ? `${link.label} ${link.url}` : link.url);

function parseLink(raw: unknown, index: number): SprintLink {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SprintSourcesInputError(`Link ${index + 1} must be an object`);
  const { kind, label, url } = raw as Record<string, unknown>;
  if (!SPRINT_LINK_KINDS.includes(kind as SprintLinkKind)) throw new SprintSourcesInputError(`Link ${index + 1} needs a kind: ${SPRINT_LINK_KINDS.join(', ')}`);
  const address = typeof url === 'string' ? url.trim() : '';
  if (!/^https?:\/\/\S+$/.test(address) || address.length > MAX_URL) throw new SprintSourcesInputError(`Link ${index + 1} needs an http(s) URL`);
  if (label !== undefined && label !== null && typeof label !== 'string') throw new SprintSourcesInputError(`Link ${index + 1} label must be text`);
  const name = String(label ?? '').replace(/\s+/g, ' ').trim();
  if (name.length > MAX_LABEL) throw new SprintSourcesInputError(`Link ${index + 1} label is longer than ${MAX_LABEL} characters`);
  return { kind: kind as SprintLinkKind, label: name, url: address };
}

function legacyLinks(sources: Record<SprintSourceField, string>): SprintLink[] {
  return (['contract', 'storyboard', 'figma'] as const).flatMap((field) => {
    const urls = sources[field].match(URL_TEXT) ?? [];
    const label = sources[field].replace(URL_TEXT, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL);
    return urls.map((url) => ({ kind: field, label, url }));
  });
}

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
  if (record.links === undefined || record.links === null) return { ...sources, links: legacyLinks(sources) };
  if (!Array.isArray(record.links)) throw new SprintSourcesInputError('links must be a list');
  if (record.links.length > MAX_LINKS) throw new SprintSourcesInputError(`At most ${MAX_LINKS} links`);
  const links = record.links.map(parseLink);
  const joined = (field: SprintSourceField) => links.filter((link) => LINK_FIELDS[link.kind] === field).map(linkText).join('\n');
  return { contract: joined('contract'), storyboard: joined('storyboard'), figma: joined('figma'), notes: sources.notes, links };
}

export function readSprintSources(raw: string | null | undefined): SprintSources {
  try { return parseSprintSources(raw ?? '{}'); } catch { return emptySprintSources(); }
}

export const firstLink = (text: string): string | null => /https?:\/\/\S+/.exec(text)?.[0] ?? null;

export function sprintSourcesLine(sprint: string, sources: SprintSources, files: string[] = []): string | null {
  const parts = SPRINT_LINK_KINDS.map((kind) => [kind, sources.links.filter((link) => link.kind === kind)] as const)
    .filter(([, links]) => links.length)
    .map(([kind, links]) => `${KIND_LABEL[kind]}: ${links.map(linkText).join('; ')}`);
  for (const field of ['contract', 'storyboard', 'figma'] as const) {
    if (sources[field] && !sources.links.some((link) => LINK_FIELDS[link.kind] === field)) parts.push(`${field}: ${sources[field].replace(/\s+/g, ' ')}`);
  }
  if (files.length) parts.push(`files: ${files.join(', ')}`);
  if (sources.notes) parts.push(`notes: ${sources.notes.replace(/\s+/g, ' ')}`);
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
    await this.store.upsertSetting(`${SPRINT_SOURCES_PREFIX}${name}`, JSON.stringify(sources), `Links and notes of ${name}, kept in DOCK only`);
    return sources;
  }
}
