import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DiscordDm } from '../integrations/discord-dm';
import { DuetNotify } from '../integrations/duet-notify';
import { DEFAULT_DUET_SETTINGS, readDuetSettings, validateDuetSettings, type DuetSettings } from '../integrations/duet-settings';

function setup(settings: Partial<DuetSettings> = {}) {
  const calls: string[] = [];
  const notify = new DuetNotify({
    settings: async () => ({ ...DEFAULT_DUET_SETTINGS, discordUserId: '123456789', ...settings }),
    push: async (message) => { calls.push(`push:${message.url}:${(message.actions ?? []).map((action) => action.title).join('|')}`); },
    dm: async (userId, content) => { calls.push(`dm:${userId}:${content.split('\n')[0]}`); },
    record: async (_saw, did) => { calls.push(`record:${did}`); },
  });
  return { notify, calls };
}

describe('Duet notifications', () => {
  it('need-you goes to push and Discord DM, important waits for the digest, info to the feed only', async () => {
    const t = setup();
    await t.notify.notify({ level: 'need-you', title: 'Duet needs you', body: 'Merge QRD-1647?', actions: [{ id: 'merge', label: 'Merge' }, { id: 'later', label: 'Later' }] });
    await t.notify.notify({ level: 'important', title: 'Duet', body: 'QA REVISION on 1641' });
    await t.notify.notify({ level: 'info', title: 'Duet', body: 'CI green' });
    assert.deepEqual(t.calls, ['push:/duet:Merge|Later', 'dm:123456789:**Duet needs you**']);
  });

  it('with escalation off important still pushes; the digest push is one push for the pending count', async () => {
    const off = setup({ escalation: false });
    await off.notify.notify({ level: 'important', title: 'Duet', body: 'QA REVISION on 1641' });
    assert.deepEqual(off.calls, ['push:/duet:']);
    const on = setup();
    assert.equal(await on.notify.pushDigest(0), false);
    assert.equal(await on.notify.pushDigest(3), true);
    assert.deepEqual(on.calls, ['push:/duet:']);
  });

  it('respects the settings and records a missing Discord id once', async () => {
    const off = setup({ pushNotify: false, discordDm: false });
    await off.notify.notify({ level: 'need-you', title: 't', body: 'b' });
    assert.deepEqual(off.calls, []);
    const noId = setup({ discordUserId: null });
    await noId.notify.notify({ level: 'need-you', title: 't', body: 'b' });
    await noId.notify.notify({ level: 'need-you', title: 't', body: 'b' });
    assert.deepEqual(noId.calls, ['push:/duet:', 'record:Skipped the Discord DM', 'push:/duet:']);
  });

  it('a DM opens the channel once, then posts without pings', async () => {
    const requests: Array<{ path: string; body: any }> = [];
    const dm = new DiscordDm({
      token: async () => 'bot-token',
      request: async (path, _token, body) => {
        requests.push({ path, body });
        return path === '/users/@me/channels' ? { status: 200, body: { id: '55555' } } : { status: 200, body: { id: `m${requests.length}` } };
      },
    });
    await dm.send('123456789', 'hello');
    await dm.send('123456789', 'again');
    assert.deepEqual(requests.map((request) => request.path), ['/users/@me/channels', '/channels/55555/messages', '/channels/55555/messages']);
    assert.deepEqual(requests[0].body, { recipient_id: '123456789' });
    assert.deepEqual(requests[1].body.allowed_mentions, { parse: [] });
    await assert.rejects(() => dm.send('abc', 'x'), /No Discord user id/);
    await assert.rejects(() => new DiscordDm({ token: async () => null, request: async () => ({ status: 200, body: {} }) }).send('123456789', 'x'), /No Discord bot token/);
  });

  it('settings parse with defaults and validate input', () => {
    assert.deepEqual(readDuetSettings(null), DEFAULT_DUET_SETTINGS);
    assert.deepEqual(readDuetSettings('{"model":"sonnet","discordUserId":"bad"}'), { ...DEFAULT_DUET_SETTINGS, model: 'sonnet' });
    assert.throws(() => validateDuetSettings({ model: 'gpt', effort: 'high', pushNotify: true, discordDm: true }), /model must be/);
    assert.deepEqual(validateDuetSettings({ model: 'opus', effort: 'max', pushNotify: false, discordDm: true, discordUserId: ' 123456789 ' }), { ...DEFAULT_DUET_SETTINGS, model: 'opus', effort: 'max', pushNotify: false, discordUserId: '123456789' });
  });

  it('"Merge docs-sync PRs without asking" is off unless turned on', () => {
    assert.equal(DEFAULT_DUET_SETTINGS.mergeDocsSync, false);
    assert.equal(readDuetSettings('{"mergeDocsSync":"yes"}').mergeDocsSync, false);
    assert.equal(readDuetSettings('{"mergeDocsSync":true}').mergeDocsSync, true);
    const base = { model: 'opus', effort: 'high', pushNotify: true, discordDm: false };
    assert.equal(validateDuetSettings({ ...base, mergeDocsSync: true }).mergeDocsSync, true);
    assert.throws(() => validateDuetSettings({ ...base, mergeDocsSync: 'on' }), /mergeDocsSync must be true or false/);
    assert.equal(validateDuetSettings({ ...base, idleMinutes: 90 }).idleMinutes, 90);
    assert.throws(() => validateDuetSettings({ ...base, idleMinutes: 5 }), /idleMinutes must be a whole number/);
    assert.equal(readDuetSettings('{"idleMinutes":2}').idleMinutes, 60);
  });

  it('hands-off tickets are upper-case ticket keys, without duplicates', () => {
    assert.deepEqual(readDuetSettings('{"handsOff":["qrd-1694"," QRD-1694 ","nope",7]}').handsOff, ['QRD-1694']);
    const base = { model: 'opus', effort: 'high', pushNotify: true, discordDm: false };
    assert.deepEqual(validateDuetSettings({ ...base, handsOff: ['qrd-1694'] }).handsOff, ['QRD-1694']);
    assert.deepEqual(validateDuetSettings(base).handsOff, []);
    assert.throws(() => validateDuetSettings({ ...base, handsOff: ['1694'] }), /handsOff must be a list of ticket keys/);
  });
});
