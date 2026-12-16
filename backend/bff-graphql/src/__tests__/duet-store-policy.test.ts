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

it('asked questions cover every decision, answered ones and those past the first fifty', async () => {
  const rows = Array.from({ length: 60 }, (_, index) => ({ developer: 'Danu', question: `D-${index} of QRD-1: Keep or change it?` }));
  rows.push({ developer: 'Danu', question: 'D-0 of QRD-1: Keep or change it?' }, { developer: 'Ana', question: 'D-99 of QRD-2: Keep or change it?' });
  const db = {
    duetDecision: {
      findMany: async ({ where, distinct }: { where: { developer: string }; distinct?: string[] }) => {
        const mine = rows.filter((row) => row.developer === where.developer);
        return distinct ? [...new Map(mine.map((row) => [row.question, row])).values()] : mine.slice(0, 50);
      },
    },
  };
  const questions = await new DuetStore(db as never).askedQuestions('Danu');
  assert.equal(questions.size, 60);
  assert.ok(questions.has('D-59 of QRD-1: Keep or change it?'));
  assert.ok(!questions.has('D-99 of QRD-2: Keep or change it?'));
});
