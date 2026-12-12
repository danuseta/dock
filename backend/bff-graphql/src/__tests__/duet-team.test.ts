import assert from 'node:assert/strict';
import { DEFAULT_DUET_SETTINGS, readDuetSettings, validateDuetSettings } from '../integrations/duet-settings';
import test from 'node:test';
import { nudgeDrafts, replyDrafts, TeamDrafts, type Draft, type NudgeTicket } from '../integrations/duet-team';
import { classifyUatComment, liaison, retestDraft, type UatTicket } from '../integrations/duet-uat-liaison';

const NOW = new Date('2026-12-12T08:00:00.000Z');
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3600_000).toISOString();
const nudgeTicket = (over: Partial<NudgeTicket> = {}): NudgeTicket => ({ key: 'QRD-1001', waitKeys: [], waitsOn: [], teammate: false, since: null, ...over });

interface Harness { send?: (draft: Draft) => Promise<{ ok: boolean; result: string }>; off?: string[]; active?: boolean; hold?: (draft: Draft, auto: boolean) => Promise<string | null>; done?: string[] }
function store(initial: Draft[] = [], over: Harness = {}) {
  let drafts = initial;
  let done = over.done ?? [];
  const sent: string[] = [];
  const recorded: string[] = [];
  const send = over.send ?? (async () => ({ ok: true, result: 'Posted' }));
  const team = new TeamDrafts({
    read: async () => drafts, write: async (next) => { drafts = next; },
    send: async (draft) => { sent.push(draft.id); return send(draft); },
    readDone: async () => done, writeDone: async (ids) => { done = ids; },
    handsOff: async () => new Set(over.off ?? []), active: async () => over.active ?? true,
    hold: over.hold ?? (async () => null),
    record: async (draft, result) => { recorded.push(`${draft.id}|${result}`); },
  });
  return { team, sent, recorded, get drafts() { return drafts; }, get done() { return done; } };
}
const flags = (over: Partial<{ teamNudge: boolean; uatLiaison: boolean; uatLiaisonReply: boolean }> = {}) => ({ teamNudge: false, uatLiaison: true, uatLiaisonReply: false, ...over });

test('team nudges', async (t) => {
  await t.test('a teammate blocker older than 2 days is drafted in the blocked ticket, with the PR context', () => {
    const drafts = nudgeDrafts([nudgeTicket({ waitKeys: ['QRD-2001'], waitsOn: ['QRD-2001', 'BE #12'], teammate: true, since: ago(60) })], NOW);
    assert.equal(drafts.length, 1);
    assert.equal(drafts[0].ticketKey, 'QRD-1001');
    assert.equal(drafts[0].kind, 'blocker');
    assert.match(drafts[0].text, /QRD-2001/);
    assert.match(drafts[0].text, /BE #12/);
    assert.match(drafts[0].text, /2 days/);
  });

  await t.test('a blocker of two days or less, and an owner-only blocker, are not nudged', () => {
    assert.deepEqual(nudgeDrafts([nudgeTicket({ waitKeys: ['QRD-2001'], teammate: true, since: ago(40) }), nudgeTicket({ key: 'QRD-1002', waitKeys: ['QRD-1001'], teammate: false, since: ago(100) })], NOW), []);
  });

  await t.test('there is no review nudge: a PR that waits for review drafts nothing', () => {
    assert.deepEqual(nudgeDrafts([nudgeTicket({ reviewWait: { prs: ['https://github.com/acme/api/pull/42'], since: ago(30) } } as Partial<NudgeTicket>)], NOW), []);
  });

  await t.test('with teamNudge off a draft is built and kept, not sent', async () => {
    const harness = store();
    const fresh = nudgeDrafts([nudgeTicket({ waitKeys: ['QRD-2001'], teammate: true, since: ago(60) })], NOW);
    await harness.team.refresh(fresh, flags());
    assert.deepEqual(harness.sent, []);
    assert.deepEqual(harness.drafts.map((draft) => draft.state), ['draft']);
  });

  await t.test('under dry run an auto draft is not sent and a Would line is recorded once', async () => {
    const harness = store();
    const fresh = nudgeDrafts([nudgeTicket({ waitKeys: ['QRD-2001'], teammate: true, since: ago(60) })], NOW);
    await harness.team.refresh(fresh, { ...flags({ teamNudge: true }), dryRun: true });
    await harness.team.refresh(fresh, { ...flags({ teamNudge: true }), dryRun: true });
    assert.deepEqual(harness.sent, []);
    assert.deepEqual(harness.drafts.map((draft) => draft.state), ['draft']);
    assert.equal(harness.recorded.length, 1);
    assert.match(harness.recorded[0], /dry-run/);
  });

  await t.test('with teamNudge on a draft is sent once; a failed send is kept and is not retried by itself', async () => {
    const harness = store([], { send: async () => ({ ok: false, result: 'Held: no Discord thread for QRD-1001' }) });
    const fresh = nudgeDrafts([nudgeTicket({ waitKeys: ['QRD-2001'], teammate: true, since: ago(60) })], NOW);
    await harness.team.refresh(fresh, flags({ teamNudge: true }));
    await harness.team.refresh(fresh, flags({ teamNudge: true }));
    assert.equal(harness.sent.length, 1);
    assert.deepEqual(harness.drafts.map((draft) => [draft.state, draft.result]), [['failed', 'Held: no Discord thread for QRD-1001']]);
  });

  await t.test('sending one draft by hand marks it sent, and a sent draft cannot go twice', async () => {
    const harness = store();
    const [draft] = nudgeDrafts([nudgeTicket({ waitKeys: ['QRD-2001'], teammate: true, since: ago(60) })], NOW);
    await harness.team.refresh([draft], flags());
    assert.equal((await harness.team.sendOne(draft.id)).state, 'sent');
    await assert.rejects(() => harness.team.sendOne(draft.id), /already sent/);
    await assert.rejects(() => harness.team.sendOne('missing'), /Unknown draft/);
  });

  await t.test('a draft whose reason is gone leaves the card; a sent one stays', async () => {
    const harness = store();
    const [draft] = nudgeDrafts([nudgeTicket({ waitKeys: ['QRD-2001'], teammate: true, since: ago(60) })], NOW);
    await harness.team.refresh([draft], flags());
    await harness.team.refresh([], flags());
    assert.deepEqual(harness.drafts, []);
    await harness.team.refresh([draft], flags());
    await harness.team.sendOne(draft.id);
    await harness.team.refresh([], flags());
    assert.equal(harness.drafts.length, 1);
  });

  await t.test('a hands-off ticket never gets a draft, stored or fresh', async () => {
    const fresh = nudgeDrafts([nudgeTicket({ waitKeys: ['QRD-2001'], teammate: true, since: ago(60) })], NOW);
    const harness = store(fresh, { off: ['QRD-1001'] });
    await harness.team.refresh(fresh, flags({ teamNudge: true }));
    assert.deepEqual(harness.drafts, []);
    assert.deepEqual(harness.sent, []);
  });

  await t.test('a paused Duet sends nothing by itself, and a held draft stays a draft', async () => {
    const fresh = nudgeDrafts([nudgeTicket({ waitKeys: ['QRD-2001'], teammate: true, since: ago(60) })], NOW);
    const paused = store([], { active: false });
    await paused.team.refresh(fresh, flags({ teamNudge: true }));
    assert.deepEqual(paused.sent, []);
    const capped = store([], { hold: async () => '3 Discord posts on QRD-1001 in the last hour already' });
    await capped.team.refresh(fresh, flags({ teamNudge: true }));
    assert.deepEqual([capped.sent, capped.drafts.map((draft) => draft.state)], [[], ['draft']]);
  });

  await t.test('every send is recorded, and an evicted sent draft is not sent again', async () => {
    const [draft] = nudgeDrafts([nudgeTicket({ waitKeys: ['QRD-2001'], teammate: true, since: ago(60) })], NOW);
    const harness = store();
    await harness.team.refresh([draft], flags({ teamNudge: true }));
    assert.equal(harness.recorded.length, 1);
    assert.match(harness.recorded[0], /\|sent: Posted$/);
    assert.deepEqual(harness.done, [draft.id]);
    await harness.team.refresh([], flags({ teamNudge: true }));
    const evicted = store([], { done: harness.done });
    await evicted.team.refresh([draft], flags({ teamNudge: true }));
    assert.deepEqual([evicted.sent, evicted.drafts], [[], []]);
    await assert.rejects(() => evicted.team.sendOne(draft.id), /Unknown draft/);
  });

  await t.test('the done ids are capped at 500, newest kept', async () => {
    const harness = store([], { done: Array.from({ length: 600 }, (_, index) => `old-${index}`) });
    const [draft] = nudgeDrafts([nudgeTicket({ waitKeys: ['QRD-2001'], teammate: true, since: ago(60) })], NOW);
    await harness.team.refresh([draft], flags({ teamNudge: true }));
    assert.equal(harness.done.length, 500);
    assert.equal(harness.done.at(-1), draft.id);
  });

  await t.test('sendOne twice at once sends once, and a hand send is held by the same-day rule', async () => {
    const [draft] = nudgeDrafts([nudgeTicket({ waitKeys: ['QRD-2001'], teammate: true, since: ago(60) })], NOW);
    const harness = store([draft], { send: async () => { await new Promise((resolve) => setTimeout(resolve, 5)); return { ok: true, result: 'Posted' }; } });
    const [first, second] = await Promise.allSettled([harness.team.sendOne(draft.id), harness.team.sendOne(draft.id)]);
    assert.deepEqual([first.status, second.status], ['fulfilled', 'rejected']);
    assert.equal(harness.sent.length, 1);
    const held = store([draft], { hold: async () => 'a blocker draft for QRD-1001 was already sent today' });
    await assert.rejects(() => held.team.sendOne(draft.id), /already sent today/);
    const off = store([draft], { off: ['QRD-1001'] });
    await assert.rejects(() => off.team.sendOne(draft.id), /hands-off/);
    assert.equal(off.sent.length, 0);
  });

  await t.test('a failed draft can be dismissed and does not come back; an unsent or sent one cannot', async () => {
    const [draft] = nudgeDrafts([nudgeTicket({ waitKeys: ['QRD-2001'], teammate: true, since: ago(60) })], NOW);
    const harness = store([], { send: async () => ({ ok: false, result: 'Held: no Discord thread' }) });
    await harness.team.refresh([draft], flags({ teamNudge: true }));
    await harness.team.dismiss(draft.id);
    assert.deepEqual(harness.drafts, []);
    await harness.team.refresh([draft], flags({ teamNudge: true }));
    assert.deepEqual([harness.drafts, harness.sent.length], [[], 1]);
    const open = store([draft]);
    await assert.rejects(() => open.team.dismiss(draft.id), /Only a failed draft/);
    await assert.rejects(() => open.team.dismiss('missing'), /Unknown draft/);
  });

  await t.test('a UAT reply is posted by itself only with uatLiaisonReply on', async () => {
    const ticket: UatTicket = { key: 'QRD-1001', status: 'UAT CHECK', since: ago(10), evidence: '20261212T010000Z', steps: ['TC-1: Open the grid'], comments: [{ id: 'c1', at: ago(1), own: false, text: 'Please retest, the step is unclear' }] };
    const drafts = replyDrafts(liaison([ticket], { now: NOW }).findings, NOW);
    const off = store();
    await off.team.refresh(drafts, flags());
    assert.deepEqual(off.sent, []);
    const on = store();
    await on.team.refresh(drafts, flags({ uatLiaisonReply: true }));
    assert.equal(on.sent.length, 1);
  });
});

test('UAT liaison', async (t) => {
  await t.test('comments are classified as environment, retest steps or a real bug', () => {
    assert.equal(classifyUatComment('Login timeout, the server returned 502'), 'environment');
    assert.equal(classifyUatComment('Please send the steps to retest'), 'retest');
    assert.equal(classifyUatComment('Hasil QA QRD-1001: REVISION. TC-2 failed, expected 3 but got 2'), 'bug');
    assert.equal(classifyUatComment('Thanks'), 'other');
    assert.equal(classifyUatComment('Test again: TC-2 failed, expected 3 but got 2'), 'bug');
    assert.equal(classifyUatComment('Langkah 3 tidak jelas'), 'other');
  });

  await t.test('a retest request gets a drafted reply with steps and evidence', () => {
    const ticket: UatTicket = { key: 'QRD-1001', status: 'UAT CHECK', since: ago(10), evidence: '20261212T010000Z', steps: ['TC-1: Open the grid', 'TC-2: Rename a folder'], comments: [{ id: 'c1', at: ago(1), own: false, text: 'Mohon uji ulang, langkahnya?' }] };
    const [finding] = liaison([ticket], { now: NOW }).findings;
    assert.equal(finding.kind, 'retest');
    assert.match(finding.draft!, /1\. TC-1: Open the grid/);
    assert.equal(finding.evidence, '20261212T010000Z');
  });

  await t.test('the retest reply says the fix is deployed only when the deploy check says so', () => {
    const base = { key: 'QRD-1001', steps: ['TC-1: Open the grid'], evidence: null };
    assert.match(retestDraft({ ...base, deployed: true }), /The latest fix is deployed/);
    for (const deployed of [false, undefined]) {
      const text = retestDraft({ ...base, deployed });
      assert.doesNotMatch(text, /fix is deployed/);
      assert.match(text, /merged and waiting for deploy/);
    }
  });

  await t.test('one environment failure on a single ticket is not a cross-ticket problem', () => {
    const report = liaison([{ key: 'QRD-1001', status: 'UAT CHECK', since: ago(10), evidence: null, steps: [], comments: [{ id: 'c1', at: ago(1), own: false, text: 'Timeout on login' }] }], { now: NOW });
    assert.equal(report.environment, null);
    assert.equal(report.findings[0].kind, 'environment');
  });

  await t.test('the same environment failure on two tickets is one environment finding', () => {
    const comment = { id: 'c1', at: ago(1), own: false, text: 'Timeout while loading' };
    const report = liaison([{ key: 'QRD-1001', status: 'UAT CHECK', since: ago(10), evidence: null, steps: [], comments: [comment] }, { key: 'QRD-1002', status: 'UAT CHECK', since: ago(9), evidence: null, steps: [], comments: [comment] }], { now: NOW });
    assert.deepEqual(report.environment?.keys, ['QRD-1001', 'QRD-1002']);
  });

  await t.test('the UAT agent silent on one ticket is a wait, on two a shared environment problem', () => {
    const silent = (key: string, hours: number): UatTicket => ({ key, status: 'UAT CHECK', since: ago(hours), evidence: null, steps: [], comments: [{ id: `o-${key}`, at: ago(hours), own: true, text: 'Ready for UAT' }] });
    assert.equal(liaison([silent('QRD-1001', 6)], { now: NOW }).environment, null);
    assert.equal(liaison([silent('QRD-1001', 2), silent('QRD-1002', 2)], { now: NOW }).environment, null);
    assert.deepEqual(liaison([silent('QRD-1001', 6), silent('QRD-1002', 5)], { now: NOW }).environment?.keys, ['QRD-1001', 'QRD-1002']);
    const merged = (key: string, hours: number): UatTicket => ({ ...silent(key, hours), status: 'UAT MERGED' });
    assert.equal(liaison([merged('QRD-1001', 6), merged('QRD-1002', 5)], { now: NOW }).environment, null);
    assert.equal(liaison([silent('QRD-1001', 6), merged('QRD-1002', 5)], { now: NOW }).environment, null);
  });
});

test('wave 4 settings', () => {
  assert.deepEqual([DEFAULT_DUET_SETTINGS.schedule, DEFAULT_DUET_SETTINGS.riskRadar, DEFAULT_DUET_SETTINGS.workspaceOffAt, DEFAULT_DUET_SETTINGS.teamNudge, DEFAULT_DUET_SETTINGS.uatLiaison, DEFAULT_DUET_SETTINGS.uatLiaisonReply], [true, true, '23:00', false, true, false]);
  assert.equal(readDuetSettings(JSON.stringify({ workspaceOffAt: '9pm', teamNudge: 'yes' })).workspaceOffAt, '23:00');
  assert.equal(readDuetSettings(JSON.stringify({ teamNudge: true })).teamNudge, true);
  const base = { model: 'opus', effort: 'high', pushNotify: true, discordDm: true };
  assert.equal(validateDuetSettings({ ...base, workspaceOffAt: '21:30' }).workspaceOffAt, '21:30');
  assert.throws(() => validateDuetSettings({ ...base, workspaceOffAt: '25:00' }), /workspaceOffAt/);
  assert.throws(() => validateDuetSettings({ ...base, teamNudge: 'on' }), /teamNudge must be true or false/);
});
