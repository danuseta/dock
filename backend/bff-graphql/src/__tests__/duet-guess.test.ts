import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DuetGuess, codePaths, quoteFound, stripHtml, type DuetGuessDeps, type GuessJob } from '../integrations/duet-guess';

const AC = '- The list shows ten rows per page\n- An empty list shows   "No data yet"';
const run = { key: 'QRD-1', decisions: [{ n: 2, status: 'GUESS', text: 'Ten rows per page' }] };

function setup(over: Partial<DuetGuessDeps> = {}) {
  const calls: string[] = [];
  const deps: DuetGuessDeps = {
    acText: async () => AC,
    contractText: async () => ({ text: stripHtml('<p>Rows: <strong>ten</strong> per page.</p>'), id: '123', version: 4, title: 'Contract' }),
    artifactText: async () => null,
    run: async () => run,
    confirm: async (_run, ns, auto) => { calls.push(`confirm:${ns.join(',')}:${auto}`); },
    answerTicket: async (key, text) => { calls.push(`answer:${key}:${text.split('\n')[0]}`); },
    askDeveloper: async (key, n, why) => { calls.push(`ask:${key}:${n}:${why}`); },
    askChange: async (job, source) => { calls.push(`confirm-change:${job.n}:${source}`); },
    ...over,
  };
  return { guess: new DuetGuess(deps), calls };
}
const job = (text: string, extra: Partial<GuessJob> = {}): GuessJob => ({ ticketKey: 'QRD-1', n: 2, answer: 'keep', text: null, quote: { source: 'ac', ref: 'QRD-1', text }, ...extra });

describe('Duet GUESS answers', () => {
  it('quote check normalises whitespace and quotes, needs a real substring', () => {
    assert.ok(quoteFound(AC, 'an empty list shows "No data yet"'));
    assert.ok(quoteFound(AC, '- The list shows ten rows'));
    assert.equal(quoteFound(AC, 'The list shows twenty rows'), false);
    assert.equal(quoteFound(AC, 'ten'), false);
    assert.equal(quoteFound(null, 'The list shows ten rows'), false);
  });

  it('a quote absent from the AC asks the developer', async () => {
    const t = setup();
    const out = await t.guess.run(job('The list shows twenty rows per page'));
    assert.equal(out.ok, false);
    assert.match(out.result, /^No source for D-2/);
    assert.deepEqual(t.calls, ['ask:QRD-1:2:the quote is not in ac QRD-1']);
  });

  it('a first miss on the AC hands Duet the Jira AC file instead of asking; a second miss asks', async () => {
    const saved: string[] = [];
    const t = setup({ saveAc: async (key, text) => { saved.push(`${key}:${text}`); return `/state/duet-ac/${key}.txt`; } });
    const first = await t.guess.run(job('The list shows twenty rows per page'));
    assert.equal(first.ok, false);
    assert.match(first.result, /The Jira AC text is in \/state\/duet-ac\/QRD-1\.txt/);
    assert.deepEqual(saved, [`QRD-1:${AC}`]);
    assert.deepEqual(t.calls, []);
    await t.guess.run(job('The list shows twenty rows per page'));
    assert.deepEqual(t.calls, ['ask:QRD-1:2:the quote is not in ac QRD-1']);
  });

  it('a quote present in the AC confirms with "Duet: ac"', async () => {
    const t = setup();
    const out = await t.guess.run(job('The list shows ten rows per page'));
    assert.equal(out.ok, true);
    assert.deepEqual(t.calls, ['confirm:2:Duet: ac QRD-1']);
  });

  it('a change from Duet is never applied: the developer is asked to confirm it', async () => {
    const t = setup();
    const out = await t.guess.run(job('Rows: ten per page.', { answer: 'change', text: 'Use ten rows', quote: { source: 'contract', ref: '123', text: 'Rows: ten per page.' } }));
    assert.equal(out.ok, true);
    assert.deepEqual(t.calls, ['confirm-change:2:contract 123 v4']);
  });

  it('a change the developer confirmed goes to the session with the page id and version', async () => {
    const t = setup();
    const out = await t.guess.run(job('Rows: ten per page.', { answer: 'change', text: 'Use ten rows', approvedBy: 'developer', quote: { source: 'contract', ref: '123', text: 'Rows: ten per page.' } }));
    assert.equal(out.ok, true);
    assert.deepEqual(t.calls, ['answer:QRD-1:D-2: change to: Use ten rows']);
    assert.match(out.result, /contract 123 v4/);
  });

  it('a contract page other than the sprint contract is no source', async () => {
    const t = setup({ contractText: async (_key, ref) => (ref === '123' ? { text: 'Rows: ten per page.', id: '123', version: 4, title: 'Contract' } : null) });
    await t.guess.run(job('Rows: ten per page.', { quote: { source: 'contract', ref: '999', text: 'Rows: ten per page.' } }));
    assert.deepEqual(t.calls, ['ask:QRD-1:2:contract 999 could not be read']);
  });

  it('ledger, decisions and prompts files are never artifact sources', async () => {
    const read: string[] = [];
    const t = setup({ artifactText: async (_key, ref) => { read.push(ref); return 'The list shows ten rows per page'; } });
    for (const ref of ['ledger.md', 'decisions/D-2.md', 'prompts/S1.md', 'decisions\\D-2.md', 'status.json', 'ledger-old.md', 'decision-log.html', 'notes/../ledger.md', 'notes.txt']) {
      await t.guess.run(job('The list shows ten rows per page', { quote: { source: 'artifact', ref, text: 'The list shows ten rows per page' } }));
    }
    assert.deepEqual(read, []);
    assert.equal(t.calls.filter((call) => call.startsWith('ask:')).length, 9);
    assert.equal(t.calls.some((call) => call.startsWith('confirm:')), false);
  });

  it('a .md or .html artifact of the blackboard is a source', async () => {
    const t = setup({ artifactText: async () => 'The list shows ten rows per page' });
    for (const ref of ['wireframe.html', 'notes\\plan.md']) await t.guess.run(job('The list shows ten rows per page', { quote: { source: 'artifact', ref, text: 'The list shows ten rows per page' } }));
    assert.equal(t.calls.filter((call) => call.startsWith('confirm:')).length, 2);
  });

  it('a quote that only repeats the decision text is refused', async () => {
    const t = setup({ acText: async () => 'Ten rows per page, as decided' });
    await t.guess.run(job('Ten rows per page'));
    assert.deepEqual(t.calls, ['ask:QRD-1:2:the quote repeats the decision itself']);
  });

  it('an unreadable source asks the developer', async () => {
    const t = setup();
    await t.guess.run(job('anything long enough here', { quote: { source: 'artifact', ref: 'ac.md', text: 'anything long enough here' } }));
    assert.deepEqual(t.calls, ['ask:QRD-1:2:artifact ac.md could not be read']);
  });

  it('L8: an epic, docs or code pattern quote is a source; without the reader it becomes a question', async () => {
    const t = setup({ codeText: async (key, file, line) => (key === 'QRD-1' && file === 'src/agent/hub.ts' && line === 42 ? 'const copyName = `${name} (copy)`;' : null), epicText: async () => 'Every agent keeps a unique display name' });
    const code = await t.guess.run(job('const copyName = `${name} (copy)`', { quote: { source: 'code', ref: 'src/agent/hub.ts:42', text: 'const copyName = `${name} (copy)`' } }));
    assert.equal(code.ok, true);
    assert.match(code.result, /code src\/agent\/hub\.ts:42/);
    const epic = await t.guess.run(job('x', { quote: { source: 'epic', ref: 'QRD-100', text: 'Every agent keeps a unique display name' } }));
    assert.equal(epic.ok, true);
    const blind = setup();
    const docs = await blind.guess.run(job('x', { quote: { source: 'docs', ref: 'docs/agents.md', text: 'Agents are listed by name' } }));
    assert.equal(docs.ok, false);
    assert.deepEqual(blind.calls, ['ask:QRD-1:2:docs docs/agents.md could not be read']);
  });
});

describe('codePaths', () => {
  const home = '/home/coder';
  const folders = ['wt-1698-be', 'wt-1698-fe', 'wt-16980-be', 'wt-1672-fe', 'ms-admin-worker-backend'];

  it('tries the path as given, the projects folder, then only the worktrees of the ticket', () => {
    assert.deepEqual(codePaths('src/services/agent-resolver.service.ts', 'QRD-1698', home, folders), [
      'src/services/agent-resolver.service.ts',
      'projects/src/services/agent-resolver.service.ts',
      'projects/wt-1698-be/src/services/agent-resolver.service.ts',
      'projects/wt-1698-fe/src/services/agent-resolver.service.ts',
    ]);
  });

  it('reads an absolute path inside home relative to home, and none outside it', () => {
    assert.deepEqual(codePaths('/home/coder/projects/wt-1698-be/src/a.ts', 'QRD-1698', home, folders), ['projects/wt-1698-be/src/a.ts']);
    assert.deepEqual(codePaths('~/projects/wt-1698-be/src/a.ts', 'QRD-1698', home, folders), ['projects/wt-1698-be/src/a.ts']);
    assert.deepEqual(codePaths('/etc/passwd', 'QRD-1698', home, folders), []);
  });
});
