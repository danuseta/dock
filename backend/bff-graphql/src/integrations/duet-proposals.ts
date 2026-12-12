import { promises as fs } from 'node:fs';
import path from 'node:path';
import { maskSecrets } from './duet-senders';

export interface FixProposal { title: string; problem: string; evidence: string; suggestion: string }

export const PROPOSALS_DIR = 'duet-proposals';

const slugOf = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'proposal';

export function proposalText(input: FixProposal, now: Date): string {
  const clean = (text: string) => maskSecrets(text).replace(/\r/g, '').trim();
  return [
    `# ${clean(input.title).replace(/\n+/g, ' ')}`,
    '',
    `Draft by Duet, ${now.toISOString()}. Nothing was changed: this is a proposal for the owner to read.`,
    '',
    '## Problem',
    clean(input.problem),
    '',
    '## Evidence',
    clean(input.evidence),
    '',
    '## Suggestion',
    clean(input.suggestion) || 'None given.',
    '',
  ].join('\n');
}

export async function writeProposal(root: string, input: FixProposal, now: Date): Promise<string> {
  const dir = path.join(root, PROPOSALS_DIR);
  await fs.mkdir(dir, { recursive: true });
  if ((await fs.lstat(dir)).isSymbolicLink()) throw new Error('the proposals folder is a symlink');
  const [realRoot, realDir] = await Promise.all([fs.realpath(root), fs.realpath(dir)]);
  if (path.relative(realRoot, realDir).startsWith('..') || path.isAbsolute(path.relative(realRoot, realDir))) throw new Error('the proposals folder is outside the blackboard');
  const base = `${now.toISOString().slice(0, 10)}-${slugOf(input.title)}`;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const name = `${base}${attempt ? `-${attempt + 1}` : ''}.md`;
    try {
      await fs.writeFile(path.join(dir, name), proposalText(input, now), { flag: 'wx' });
      return `${PROPOSALS_DIR}/${name}`;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  throw new Error('too many proposals with the same title today');
}
