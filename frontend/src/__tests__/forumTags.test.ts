import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { matchSections, savedValues, sectionInput, SETTINGS_SECTIONS } from '../settings/sections';

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (file: string) => readFileSync(join(src, file), 'utf8');

test('both forum tag toggles start on, keep a saved off, and save with the Discord section', () => {
  assert.deepStrictEqual([savedValues({}).discord.forumTagsEnabled, savedValues({}).discord.forumDoneTagEnabled], ['true', 'true']);
  const off = savedValues({ forumTagsEnabled: false, forumDoneTagEnabled: false }).discord;
  assert.deepStrictEqual([off.forumTagsEnabled, off.forumDoneTagEnabled], ['false', 'false']);
  assert.ok(['forumTagsEnabled', 'forumDoneTagEnabled'].every((key) => key in sectionInput('discord', off)));
  assert.deepStrictEqual(matchSections(SETTINGS_SECTIONS, 'forum tags').map((section) => section.id), ['discord']);
});

test('the Forum tags card shows the name tag or missing, the priority table and the refused warning', () => {
  const section = read('settings/sections/DiscordSection.tsx');
  assert.match(section, /Tag the forum post/);
  assert.match(section, /Add done after the merge/);
  assert.match(section, /Manage Threads/);
  assert.match(section, /status\?\.nameTag \? <Badge variant="success">\{status\.nameTag\}<\/Badge> : <Badge variant="warn">missing<\/Badge>/);
  assert.match(section, /\['Highest', 'urgent'\], \['High', 'high'\], \['Medium', 'medium'\], \['Low, Lowest', 'low'\]/);
  assert.match(section, /status\?\.doneRefusedAt &&/);
  const queries = read('graphql/queries.ts');
  assert.match(queries, /forumTagStatus \{ name nameTag read doneRefusedAt \}/);
  assert.match(queries, /forumTagsEnabled\s+forumDoneTagEnabled/);
});

test('the Discord page shows forum tags in the list rows and the detail header', () => {
  const page = read('pages/DiscordPage.tsx');
  assert.match(page, /row\.tags\.length > 0 && <ForumTagList tags=\{row\.tags\} \/>/);
  assert.match(page, /\['Tags', thread\.tags\.length \? <ForumTagList tags=\{thread\.tags\} \/> : 'None'\]/);
});
