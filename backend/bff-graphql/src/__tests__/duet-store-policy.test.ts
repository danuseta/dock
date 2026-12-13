import assert from 'node:assert/strict';
import { it } from 'node:test';
import { DuetStore } from '../integrations/duet-store';

it('seeding twice at the same time adds each tag once', async () => {
  const rows: Array<{ developer: string; tag: string }> = [];
  const db = {
    duetPolicy: {
      findMany: async () => { await new Promise((resolve) => setTimeout(resolve, 5)); return rows.map((row) => ({ tag: row.tag })); },
      create: async ({ data }: { data: { developer: string; tag: string } }) => { rows.push(data); return data; },
    },
  };
  const store = new DuetStore(db as never);
  const seeds = [{ tag: 'a', rule: 'one' }, { tag: 'b', rule: 'two' }, { tag: 'a', rule: 'one again' }];
  const [first, second] = await Promise.all([store.seedPolicies('Danu', seeds), store.seedPolicies('Danu', seeds)]);
  assert.deepEqual(rows.map((row) => row.tag), ['a', 'b']);
  assert.equal(first, 2);
  assert.equal(second, 2);
  assert.equal(await store.seedPolicies('Danu', seeds), 0);
});
