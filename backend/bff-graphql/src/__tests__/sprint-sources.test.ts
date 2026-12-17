import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_CRON_SETTINGS, PLAN_ORDER_BASE, candidates, orderOf, orderSourceOf, shownOrder, type CronTicket } from '../integrations/orchestrator-cron';
import { SprintSourcesInputError, SprintSourcesService, firstLink, parseSprintSources, readSprintSources, sprintSourcesLine } from '../integrations/sprint-sources';

const AC = 'Acceptance criteria\n\nThe page shows the plan status.';
const ticket = (key: string, labels: string[] = []): CronTicket => ({ key, title: key, description: AC, status: 'To Do', sprintState: 'ACTIVE', sprintName: 'QRD Sprint 27', labels });

test('sprint sources keep the four fields trimmed and refuse anything else', () => {
  assert.deepEqual(parseSprintSources('{"contract":" https://wiki/x ","figma":"https://figma.com/design/a","extra":1}'), { contract: 'https://wiki/x', storyboard: '', figma: 'https://figma.com/design/a', notes: '', links: [{ kind: 'contract', label: '', url: 'https://wiki/x' }, { kind: 'figma', label: '', url: 'https://figma.com/design/a' }] });
  assert.throws(() => parseSprintSources('{"notes":5}'), SprintSourcesInputError);
  assert.throws(() => parseSprintSources('[]'), SprintSourcesInputError);
  assert.throws(() => parseSprintSources(JSON.stringify({ notes: 'x'.repeat(4001) })), SprintSourcesInputError);
  assert.deepEqual(readSprintSources('not json'), { contract: '', storyboard: '', figma: '', notes: '', links: [] });
  assert.equal(firstLink('see https://figma.com/design/a?node=1 for the flow'), 'https://figma.com/design/a?node=1');
  assert.equal(firstLink('no link'), null);
});

test('the prompt line names only the filled fields, and is null when all are empty', () => {
  assert.equal(sprintSourcesLine('QRD Sprint 27', readSprintSources(null)), null);
  assert.equal(sprintSourcesLine('QRD Sprint 27', parseSprintSources({ contract: 'https://wiki/c', notes: 'Line one\nline two' })), 'Sprint sources (QRD Sprint 27, Planning): contract: https://wiki/c | notes: Line one line two');
});

test('links carry a kind, label and URL, fill the old fields for their readers, and name files in the prompt line', () => {
  const sources = parseSprintSources({
    links: [
      { kind: 'contract', label: 'Working contract', url: 'https://wiki/c' },
      { kind: 'design', label: 'Design bundle', url: 'https://drive.google.com/d' },
      { kind: 'other', label: '', url: 'https://example.com/o' },
    ],
    notes: 'One lane, one developer',
    contract: 'ignored when links are given',
  });
  assert.equal(sources.contract, 'Working contract https://wiki/c');
  assert.equal(sources.storyboard, 'Design bundle https://drive.google.com/d');
  assert.equal(sources.figma, '');
  assert.equal(sprintSourcesLine('QRD Sprint 30', sources, ['/b/sprint-30/sources/timeline.html']), 'Sprint sources (QRD Sprint 30, Planning): contract: Working contract https://wiki/c | design: Design bundle https://drive.google.com/d | other: https://example.com/o | files: /b/sprint-30/sources/timeline.html | notes: One lane, one developer');
  assert.throws(() => parseSprintSources({ links: [{ kind: 'video', url: 'https://x' }] }), SprintSourcesInputError);
  assert.throws(() => parseSprintSources({ links: [{ kind: 'other', url: 'javascript:alert(1)' }] }), SprintSourcesInputError);
  assert.throws(() => parseSprintSources({ links: 'https://x' }), SprintSourcesInputError);
  assert.deepEqual(parseSprintSources({ storyboard: 'Design bundle https://drive.google.com/d at ~/dev-assets' }).links, [{ kind: 'storyboard', label: 'Design bundle at ~/dev-assets', url: 'https://drive.google.com/d' }]);
});

test('the service saves under the sprint and reads it back', async () => {
  const rows = new Map<string, string>();
  const service = new SprintSourcesService({
    getSettingValues: async (keys) => keys.filter((key) => rows.has(key)).map((key) => ({ key, value: rows.get(key)! })),
    upsertSetting: async (key, value) => { rows.set(key, value); },
  });
  await service.save('QRD Sprint 27', JSON.stringify({ storyboard: 'https://wiki/sb' }));
  assert.equal((await service.get('QRD Sprint 27')).storyboard, 'https://wiki/sb');
  assert.equal((await service.get('QRD Sprint 28')).storyboard, '');
  await assert.rejects(service.save(' ', '{}'), SprintSourcesInputError);
});

test('the cron orders the owner order and Jira #N first, then the DOCK plan, then the ticket number', () => {
  const order = new Map([['QRD-5', 2], ['QRD-3', PLAN_ORDER_BASE + 1], ['QRD-4', PLAN_ORDER_BASE + 2], ['QRD-6', PLAN_ORDER_BASE + 3]]);
  const tickets = [ticket('QRD-1'), ticket('QRD-4'), ticket('QRD-3'), ticket('QRD-5'), ticket('QRD-6', ['#1'])];
  assert.deepEqual(candidates(tickets, new Set(), new Set(), DEFAULT_CRON_SETTINGS, order).map((item) => item.key), ['QRD-6', 'QRD-5', 'QRD-3', 'QRD-4', 'QRD-1']);
  assert.deepEqual(tickets.map((item) => orderSourceOf(item, order)), [null, 'plan', 'plan', 'owner', 'jira']);
  assert.equal(shownOrder(orderOf(ticket('QRD-4'), order)), 2);
  assert.equal(shownOrder(orderOf(ticket('QRD-5'), order)), 2);
});

test('the developer reference line carries the Confluence page of the Developer Context field, and the design link falls back to the storyboard', async () => {
  const { developerReferenceLine, sprintDesignLink } = await import('../integrations/sprint-sources');
  const context = 'Everything technical is on [Org Chat developer reference](https://example.atlassian.net/wiki/spaces/MS/pages/535134246).\n\n**Start here**';
  assert.match(developerReferenceLine(context)!, /^Developer reference \(Jira Developer Context\): https:\/\/example\.atlassian\.net\/wiki\/spaces\/MS\/pages\/535134246\. Read the whole page/);
  assert.equal(developerReferenceLine('no page here'), null);
  assert.equal(developerReferenceLine(null), null);
  assert.equal(sprintDesignLink(parseSprintSources({ storyboard: 'bundle: https://drive.google.com/drive/folders/abc' })), 'https://drive.google.com/drive/folders/abc');
  assert.equal(sprintDesignLink(parseSprintSources({ figma: 'https://figma.com/design/x', storyboard: 'https://drive.google.com/y' })), 'https://figma.com/design/x');
});

test('the developer reference page is read as plain text in parts, from the page id of its link', async () => {
  const { confluencePageId, storageText, textPart, PAGE_PART_CHARS } = await import('../integrations/sprint-sources');
  assert.equal(confluencePageId('https://example.atlassian.net/wiki/spaces/MS/pages/535134246/Org+Chat'), '535134246');
  assert.equal(confluencePageId('https://example.atlassian.net/wiki/x/AbC'), null);
  assert.equal(storageText('<h2>Design and fidelity</h2><p>No Figma &amp; no&nbsp;mock.</p><table><tr><th>Lane</th><th>Dev</th></tr><tr><td>A</td><td>one</td></tr></table>'), 'Design and fidelity\nNo Figma & no mock.\nLane | Dev |\nA | one |');
  const text = 'x'.repeat(PAGE_PART_CHARS + 10);
  assert.deepEqual({ ...textPart(text, 2), text: textPart(text, 2).text.length }, { part: 2, parts: 2, text: 10 });
  assert.equal(textPart(text, 9).part, 2);
  assert.deepEqual(textPart('', 1), { part: 1, parts: 1, text: '' });
});
