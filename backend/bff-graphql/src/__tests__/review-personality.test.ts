import assert from 'node:assert';
import test from 'node:test';
import { Kind, type InputObjectTypeDefinitionNode, type ObjectTypeDefinitionNode } from 'graphql';
import {
  DEFAULT_PERSONALITIES, DEFAULT_REVIEW_SKILL, chosenPersonality, isMessageSetting, messageFormat, messageSkill, readPersonalities, reviewAgainPrompt, reviewMarker, reviewPrompt, styleLines,
} from '../integrations/auto-review';
import { heldRoundLines, findingsPrompt, fixMarker } from '../integrations/review-findings';
import { GM_SETTING_KEYS, parseGmSettings } from '../integrations/guild-master';
import { typeDefs } from '../schema/typeDefs';

const THREAD = 'https://discord.com/channels/g/t1';
const PR = 'https://github.com/o/r/pull/1';
const list = JSON.stringify([{ name: 'Pirate', description: 'Talk like a pirate.' }, { name: 'Ringkas', description: 'One line per finding, no greeting.' }]);

test('the default personalities are Santai, Ringkas and Formal', () => {
  assert.deepStrictEqual(DEFAULT_PERSONALITIES.map((item) => item.name), ['Santai', 'Ringkas', 'Formal']);
  assert.strictEqual(chosenPersonality('post', new Map()).name, 'Santai');
});

test('personality is a third post format and a fourth reply format', () => {
  assert.ok(isMessageSetting('reviewPostFormat', 'personality'));
  assert.ok(isMessageSetting('reviewReplyFormat', 'personality'));
  assert.ok(isMessageSetting('reviewPostFormat', 'skill') && isMessageSetting('reviewPostFormat', 'template'));
  assert.ok(isMessageSetting('reviewPostPersonality', 'Santai'));
  assert.ok(!isMessageSetting('reviewPostPersonality', ''));
  assert.ok(!isMessageSetting('reviewReplyPersonality', 'two\nlines'));
});

test('the personality format carries the chosen description as the style and writes through review-message', () => {
  const post = messageFormat('post', new Map([['reviewPostFormat', 'personality'], ['reviewPostPersonality', 'Pirate'], ['reviewPersonalities', list]]));
  assert.strictEqual(post.style, 'Talk like a pirate.');
  assert.strictEqual(messageSkill(post), DEFAULT_REVIEW_SKILL);
  const gone = messageFormat('reply', new Map([['reviewReplyFormat', 'personality'], ['reviewReplyPersonality', 'Removed'], ['reviewPersonalities', list]]));
  assert.strictEqual(gone.style, 'Talk like a pirate.', 'a personality no longer in the list takes the first one');
  const skill = messageFormat('post', new Map([['reviewPostFormat', 'skill'], ['reviewPostSkill', 'my-skill'], ['reviewPersonalities', list]]));
  assert.strictEqual(skill.style, undefined, 'skill and template stay as they were');
  assert.strictEqual(messageSkill(skill), 'my-skill');
});

test('a saved personalities list is checked', () => {
  assert.deepStrictEqual(readPersonalities(list)?.map((item) => item.name), ['Pirate', 'Ringkas']);
  assert.strictEqual(readPersonalities('[]'), null);
  assert.strictEqual(readPersonalities('not json'), null);
  assert.strictEqual(readPersonalities(JSON.stringify([{ name: 'A', description: 'x' }, { name: 'a', description: 'y' }])), null, 'names are unique');
  assert.strictEqual(readPersonalities(JSON.stringify([{ name: 'A', description: '' }])), null);
  assert.strictEqual(readPersonalities(JSON.stringify([{ name: 'A', description: 'x'.repeat(201) }])), null);
});

test('the review prompt asks for the personality voice after the skill line', () => {
  const prompt = reviewPrompt('QRD-1', [PR], THREAD, DEFAULT_REVIEW_SKILL, null, 'Indra', 'Talk like a pirate.');
  const lines = prompt.split('\n');
  const skillAt = lines.findIndex((line) => line.includes(`pakai skill ${DEFAULT_REVIEW_SKILL}`));
  assert.ok(skillAt > 0);
  assert.strictEqual(lines[skillAt + 1], styleLines('Talk like a pirate.')[0]);
  assert.ok(reviewAgainPrompt('QRD-1', [PR], THREAD, 2, DEFAULT_REVIEW_SKILL, null, 'Talk like a pirate.').includes('Talk like a pirate.'));
  assert.strictEqual(reviewPrompt('QRD-1', [PR], THREAD, DEFAULT_REVIEW_SKILL, null, 'Indra'), reviewPrompt('QRD-1', [PR], THREAD, DEFAULT_REVIEW_SKILL, null, 'Indra', null), 'no style, no line');
  assert.ok(!reviewPrompt('QRD-1', [PR], THREAD, null, null, null, 'Talk like a pirate.').includes('pirate'), 'without the skill there is no message to style');
});

test('the reply prompts ask for the personality voice', () => {
  const findings = findingsPrompt({ key: 'QRD-1', threadUrl: THREAD, threadId: 't1', roundId: 'r1', prUrls: [PR], since: 'now', blocks: [], autoReply: true, skill: DEFAULT_REVIEW_SKILL, style: 'One line per finding, no greeting.' });
  assert.ok(findings.includes(styleLines('One line per finding, no greeting.')[0]));
  const held = heldRoundLines({ key: 'QRD-1', roundId: 'r1', threadUrl: THREAD, valid: 1, pushed: true, reviewers: ['Indra'], skill: DEFAULT_REVIEW_SKILL, style: 'Formal.' });
  assert.ok(held.includes(styleLines('Formal.')[0]));
});

test('the marker lines do not change with a personality', () => {
  assert.strictEqual(reviewMarker('123', 2, 'b71e0d4abc'), 'DOCK-REVIEW on it by <@123> · round 2 · @ b71e0d4');
  assert.strictEqual(fixMarker(2, 'b71e0d4abc'), 'DOCK-FIX round 2 · head b71e0d4');
  const prompt = reviewPrompt('QRD-1', [PR], THREAD, DEFAULT_REVIEW_SKILL, null, null, 'Formal.');
  assert.ok(!/DOCK-REVIEW/.test(prompt), 'the session never writes the marker; DOCK appends it');
});

test('only the Guild Master changes the guild personalities', () => {
  assert.ok((GM_SETTING_KEYS as readonly string[]).includes('reviewPersonalities'));
  assert.deepStrictEqual(parseGmSettings({ values: { reviewPersonalities: list } }), { reviewPersonalities: list });
  const input = typeDefs.definitions.find((node): node is InputObjectTypeDefinitionNode => node.kind === Kind.INPUT_OBJECT_TYPE_DEFINITION && node.name.value === 'SettingsInput');
  const fields = input?.fields?.map((field) => field.name.value) ?? [];
  assert.ok(fields.includes('reviewPostPersonality') && fields.includes('reviewReplyPersonality'), 'each DOCK picks its own');
  assert.ok(!fields.includes('reviewPersonalities'), 'the Settings save cannot change the list');
  const mutation = typeDefs.definitions.find((node): node is ObjectTypeDefinitionNode => node.kind === Kind.OBJECT_TYPE_DEFINITION && node.name.value === 'Mutation');
  const edit = mutation?.fields?.find((field) => field.name.value === 'updateReviewPersonalities');
  assert.deepStrictEqual(edit?.arguments?.map((arg) => arg.name.value), ['personalities', 'pin'], 'the Settings page edits it with the Guild Master PIN');
});
