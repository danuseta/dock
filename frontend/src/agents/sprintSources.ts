export const SPRINT_LINK_KINDS = ['contract', 'design', 'storyboard', 'figma', 'other'] as const;
export type SprintLinkKind = (typeof SPRINT_LINK_KINDS)[number];
export interface SprintLink { kind: SprintLinkKind; label: string; url: string }
export interface SprintSources { contract: string; storyboard: string; figma: string; notes: string; links: SprintLink[] }
export interface SprintFile { name: string; size: number; modifiedAt: string; readable: boolean; path: string }

export const EMPTY_SOURCES: SprintSources = { contract: '', storyboard: '', figma: '', notes: '', links: [] };

export const KIND_LABEL: Record<SprintLinkKind, string> = { contract: 'Contract', design: 'Design', storyboard: 'Storyboard', figma: 'Figma', other: 'Other' };

export const isLink = (url: string) => /^https?:\/\/\S+$/.test(url.trim());

export const sourcesValue = (links: SprintLink[], notes: string) => JSON.stringify({
  links: links.map(({ kind, label, url }) => ({ kind, label: label.trim(), url: url.trim() })),
  notes,
});

export function sourcesSummary(sources: SprintSources, files: number): string[] {
  const kinds = new Set(sources.links.map((link) => link.kind));
  return [
    kinds.has('contract') ? 'Contract' : null,
    kinds.has('design') || kinds.has('storyboard') || kinds.has('figma') ? 'Design' : null,
    sources.links.length ? `${sources.links.length} link${sources.links.length === 1 ? '' : 's'}` : null,
    files ? `${files} file${files === 1 ? '' : 's'}` : null,
    sources.notes.trim() ? 'Notes' : null,
  ].filter((item): item is string => !!item);
}

export const fileSize = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
