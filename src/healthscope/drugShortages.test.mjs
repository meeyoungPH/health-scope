import test from 'node:test';
import assert from 'node:assert/strict';
import { loadDrugShortages } from './drugShortages.js';

const now = () => Date.parse('2026-12-24T05:42:00Z');
const answer = (results, { total = results.length, day = '2026-12-23' } = {}) =>
  Response.json({ meta: { last_updated: day, results: { total } }, results });
const drug = (generic_name, update_date) => ({ generic_name, update_date });

test('a drug counts once, with the newest update of its packages', async () => {
  const urls = [];
  const pages = [
    [drug('Zinc Injection', '01/02/2026'), drug('Carboplatin', '10/20/2026')],
    [drug('carboplatin ', '11/05/2026'), drug('', '11/05/2026')],
  ];
  const result = await loadDrugShortages({
    now,
    fetchImpl: async (url) => {
      urls.push(new URL(url).searchParams.get('skip'));
      return answer(pages[urls.length - 1], { total: 4 });
    },
  });
  assert.deepEqual(urls, ['0', '2']);
  assert.deepEqual(result, {
    count: 2,
    items: [
      { name: 'Carboplatin', updated: '2026-11-05' },
      { name: 'Zinc Injection', updated: '2026-01-02' },
    ],
    updatedAt: '2026-12-23',
  });
});

test('a list that cannot be read, or is old, is refused', async () => {
  const load = (response) =>
    loadDrugShortages({ now, fetchImpl: async () => response });
  await assert.rejects(load(new Response('', { status: 503 })), /503/);
  await assert.rejects(load(Response.json({})), /not the FDA/);
  await assert.rejects(
    load(answer([drug('Zinc', '01/02/2026')], { day: '2026-12-01' })),
    /out of date/,
  );
  await assert.rejects(
    load(answer([drug('Zinc', '01/02/2026')], { day: null })),
    /out of date/,
  );
});
