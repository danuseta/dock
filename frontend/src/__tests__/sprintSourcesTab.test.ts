import assert from 'node:assert/strict';
import test from 'node:test';
import { planningRoute } from '../agents/plan';
import { EMPTY_SOURCES, fileSize, isLink, sourcesSummary, sourcesValue } from '../agents/sprintSources';

test('the Sources tab has its own route next to Draft', () => {
  assert.equal(planningRoute('?tab=sources').tab, 'sources');
  assert.equal(planningRoute('?tab=draft').tab, 'draft');
});

test('the sources summary names what the sprint holds, and the saved value carries trimmed links and notes', () => {
  assert.deepEqual(sourcesSummary(EMPTY_SOURCES, 0), []);
  const sources = { ...EMPTY_SOURCES, notes: 'One lane, one developer', links: [{ kind: 'contract' as const, label: 'Contract', url: 'https://wiki/c' }, { kind: 'storyboard' as const, label: '', url: 'https://drive/d' }] };
  assert.deepEqual(sourcesSummary(sources, 1), ['Contract', 'Design', '2 links', '1 file', 'Notes']);
  assert.equal(sourcesValue([{ kind: 'other', label: ' Doc ', url: ' https://x.y/z ' }], 'n'), '{"links":[{"kind":"other","label":"Doc","url":"https://x.y/z"}],"notes":"n"}');
  assert.equal(isLink('https://x.y'), true);
  assert.equal(isLink('javascript:alert(1)'), false);
  assert.equal(fileSize(82405), '80.5 KB');
});
