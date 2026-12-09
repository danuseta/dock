import assert from 'node:assert';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DiscordMessagesSection } from '../settings/sections/DiscordMessagesSection';
import { savedValues, sectionErrors, sectionInput } from '../settings/sections';
import { DEFAULT_PERSONALITIES, MESSAGE_FORMATS, parsePersonalities, personalityError, previewMessage, withPersonality } from '../lib/reviewMessages';

const values = savedValues({});
const noop = () => undefined;
const save = async () => true;

test('Personality is the third post format and the fourth reply format; skill and template stay', () => {
  assert.deepStrictEqual(MESSAGE_FORMATS.post.map((option) => option.value), ['skill', 'template', 'personality']);
  assert.deepStrictEqual(MESSAGE_FORMATS.reply.map((option) => option.value), ['builtin', 'skill', 'template', 'personality']);
  assert.deepStrictEqual([values.messages.reviewPostFormat, values.messages.reviewReplyFormat], ['skill', 'builtin']);
});

test('each DOCK picks a personality, saved with the messages section', () => {
  assert.deepStrictEqual([values.messages.reviewPostPersonality, values.messages.reviewReplyPersonality], ['Santai', 'Santai']);
  const picked = savedValues({ reviewPostPersonality: 'Formal' }).messages;
  assert.strictEqual(sectionInput('messages', picked).reviewPostPersonality, 'Formal');
  assert.ok(!('reviewPersonalities' in sectionInput('messages', picked)), 'the guild list never goes through the Settings save');
  assert.deepStrictEqual(sectionErrors('messages', { ...picked, reviewPostFormat: 'personality' }), []);
});

test('the personality format shows the radio list with descriptions and a preview with the marker', () => {
  const html = renderToStaticMarkup(<DiscordMessagesSection values={{ ...values.messages, reviewPostFormat: 'personality', reviewPostPersonality: 'Ringkas' }} set={noop} />);
  assert.match(html, /aria-label="Review post personality"/);
  for (const item of DEFAULT_PERSONALITIES) assert.ok(html.includes(item.description.replace(/'/g, '&#x27;')), item.name);
  assert.match(html, /role="radio" aria-checked="true"[^>]*><span[^>]*><\/span><span class="min-w-0"><b class="font-semibold text-foreground">Ringkas/);
  assert.ok(html.includes('DOCK-REVIEW on it by'));
  assert.ok(previewMessage('post', 'personality', '').length > 0);
});

test('the guild personalities card is read-only without the Guild Master and editable with it', () => {
  const readOnly = renderToStaticMarkup(<DiscordMessagesSection values={values.messages} set={noop} />);
  assert.match(readOnly, /Guild personalities/);
  assert.doesNotMatch(readOnly, /New personality/);
  assert.doesNotMatch(readOnly, /aria-label="Edit Santai"/);
  const editable = renderToStaticMarkup(<DiscordMessagesSection values={values.messages} set={noop} onSavePersonalities={save} />);
  assert.match(editable, /New personality/);
  assert.match(editable, /aria-label="Edit Santai"/);
});

test('a personality edit is checked before it is sent', () => {
  const list = DEFAULT_PERSONALITIES;
  assert.strictEqual(personalityError(list, { name: 'Pirate', description: 'Talk like a pirate.' }, null), null);
  assert.match(personalityError(list, { name: 'santai', description: 'x' }, null) ?? '', /already a personality/);
  assert.strictEqual(personalityError(list, { name: 'Santai', description: 'Shorter.' }, 0), null, 'editing keeps its own name');
  assert.match(personalityError(list, { name: '', description: 'x' }, null) ?? '', /name/);
  assert.match(personalityError(list, { name: 'A', description: ' ' }, null) ?? '', /description/);
  assert.deepStrictEqual(withPersonality(list, { name: ' Pirate ', description: 'Arr. ' }, null).at(-1), { name: 'Pirate', description: 'Arr.' });
  assert.strictEqual(withPersonality(list, { name: 'Santai', description: 'New.' }, 0)[0].description, 'New.');
  assert.deepStrictEqual(parsePersonalities('nope'), DEFAULT_PERSONALITIES);
  assert.deepStrictEqual(parsePersonalities(JSON.stringify([{ name: 'A', description: 'b' }])), [{ name: 'A', description: 'b' }]);
});
