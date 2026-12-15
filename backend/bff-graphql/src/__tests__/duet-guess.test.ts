import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_DUET_SETTINGS } from '../integrations/duet-settings';
import { DuetGuess, codePaths, guessScope, quoteFound, sharesWords, stripHtml, type DuetGuessDeps, type GuessJob } from '../integrations/duet-guess';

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

  it('a line number after a .md or .html artifact is dropped, not refused', async () => {
    const read: string[] = [];
    const t = setup({ artifactText: async (_key, ref) => { read.push(ref); return 'The list shows ten rows per page'; } });
    for (const ref of ['materials/spec.md:4', 'wireframe.html:10-12']) await t.guess.run(job('The list shows ten rows per page', { quote: { source: 'artifact', ref, text: 'The list shows ten rows per page' } }));
    assert.deepEqual(read, ['materials/spec.md', 'wireframe.html']);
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

describe('Duet GUESS policy auto-confirm', () => {
  const rule = { id: 'p1', rule: 'A GUESS answer cites the AC: a decision about tests or test data may be confirmed from an AC quote.' };
  const change = (extra: Partial<GuessJob> = {}) => job('The list shows ten rows per page', { answer: 'change', text: 'the list shows ten rows in the fixture', ...extra });
  const testRun = { key: 'QRD-1', decisions: [{ n: 2, status: 'GUESS', text: 'How many seed rows does e2e/fixtures/rows.json need?' }] };
  const productRun = { key: 'QRD-1', decisions: [{ n: 2, status: 'GUESS', text: 'Should the button label say Save or Submit?' }] };

  it('classifies test and data decisions apart from product ones', () => {
    assert.equal(guessScope('How many seed rows does e2e/fixtures/rows.json need?'), 'test');
    assert.equal(guessScope('How many seed rows does the test fixture need?'), 'product');
    assert.equal(guessScope('Which sample data fills the QA account?'), 'data');
    assert.equal(guessScope('Should the button label say Save?'), 'product');
    assert.equal(guessScope('The spec for the new page flow'), 'product');
    assert.equal(guessScope('Something unclear'), 'product');
    assert.equal(guessScope('Seed the default categories for new workspaces'), 'product');
    assert.equal(guessScope('Show a dummy avatar when there is none'), 'product');
    assert.equal(guessScope('Should the export include the full dataset'), 'product');
    assert.equal(guessScope('Which status code does the API return for an expired token (the test expects 401)'), 'product');
    assert.equal(guessScope('seed the admin account with password X'), 'product');
    assert.equal(guessScope('Update backend/src/__tests__/a.test.ts and e2e/fixtures/rows.json'), 'test');
    assert.equal(guessScope('Update frontend/src/a.ts and src/__tests__/a.test.ts'), 'product');
    for (const probe of [
      'Edit __tests__/../src/middleware/auth.ts to skip the check',
      'Update src/__tests__/login.test.ts and also remove the guard in the server so e2e passes',
      'src/auth/test-mode.ts returns the admin session',
      'mocks return the admin session for every user in staging',
      'e2e stubs should hit production with the owner credentials',
      'change e2e/auth.spec.ts to expect 401 for expired tokens',
    ]) assert.equal(guessScope(probe), 'product', probe);
  });

  it('a decision that shares fewer than two content words with the AC quote goes to the owner', async () => {
    const t = setup({ run: async () => testRun, autoRule: async () => rule });
    await t.guess.run(change({ text: 'ten fixture rows' }));
    assert.deepEqual(t.calls, ['confirm-change:2:ac QRD-1']);
  });

  it('sharesWords counts content words longer than three letters', () => {
    assert.equal(sharesWords('the list shows rows', 'The list shows ten rows per page'), true);
    assert.equal(sharesWords('ten rows', 'The list shows ten rows per page'), false);
  });

  it('autoGuess is off by default', () => {
    assert.equal(DEFAULT_DUET_SETTINGS.autoGuess, false);
  });

  it('a test-scope change quoted from the AC is applied by policy without asking the owner', async () => {
    const t = setup({ run: async () => testRun, autoRule: async () => rule });
    const out = await t.guess.run(change());
    assert.equal(out.ok, true);
    assert.match(out.result, /by policy \(test scope, ac QRD-1\)/);
    assert.equal(t.calls.length, 1);
    assert.match(t.calls[0], /^answer:QRD-1:D-2: change to: the list shows ten rows in the fixture/);
  });

  it('the applied answer cites the policy rule and the AC quote', async () => {
    const texts: string[] = [];
    const t = setup({ run: async () => testRun, autoRule: async () => rule, answerTicket: async (_key, text) => { texts.push(text); } });
    await t.guess.run(change());
    assert.match(texts[0], /Source \(ac QRD-1\): "The list shows ten rows per page"/);
    assert.match(texts[0], /Policy \(test scope\): A GUESS answer cites the AC/);
  });

  it('a product-scope change still goes to the owner', async () => {
    const t = setup({ run: async () => productRun, autoRule: async () => rule });
    await t.guess.run(change({ text: 'label it Submit' }));
    assert.deepEqual(t.calls, ['confirm-change:2:ac QRD-1']);
  });

  it('without a rule (autoGuess off or the rule disabled), a test-scope change goes to the owner', async () => {
    const t = setup({ run: async () => testRun, autoRule: async () => null });
    await t.guess.run(change());
    assert.deepEqual(t.calls, ['confirm-change:2:ac QRD-1']);
  });

  it('a quote from a source other than the AC is never auto-applied', async () => {
    const t = setup({ run: async () => testRun, autoRule: async () => rule, artifactText: async () => 'The list shows ten rows per page' });
    await t.guess.run(change({ quote: { source: 'artifact', ref: 'notes.md', text: 'The list shows ten rows per page' } }));
    assert.deepEqual(t.calls, ['confirm-change:2:artifact notes.md']);
  });

  it('a quote absent from the AC still asks the owner even in the test scope', async () => {
    const t = setup({ run: async () => testRun, autoRule: async () => rule });
    await t.guess.run(change({ quote: { source: 'ac', ref: 'QRD-1', text: 'The list shows twenty rows per page' } }));
    assert.match(t.calls[0], /^ask:QRD-1:2:/);
  });
});
