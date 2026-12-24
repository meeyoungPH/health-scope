import assert from 'node:assert/strict';
import test from 'node:test';
import { createConditions, isAbout, VISIT_MS } from './conditions.js';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const record = (key, title, submissionRaw = '2026-12-20') => ({
  key,
  title,
  submissionRaw,
});
function store() {
  const kept = new Map();
  return {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => kept.set(key, value),
  };
}

test('a condition is matched by whole words, not by pieces inside them', () => {
  const flu = record(
    '1',
    'Influenza A viruses of high pathogenicity (Inf. with)',
  );
  assert.ok(isAbout(flu, 'influenza'));
  assert.ok(isAbout(flu, 'High pathogenicity influenza'));
  assert.equal(isAbout(flu, 'fluenza'), false);
  assert.equal(isAbout(flu, ' '), false);
});

test('what is new is measured from the visit before, not from a reload', () => {
  let time = NOW;
  const storage = store();
  const open = () => createConditions({ storage, now: () => time });
  const rabies = record('1', 'Rabies');
  let visit = open();
  assert.equal(visit.lastVisit, null);
  assert.equal(visit.add('Rabies', [rabies]), true);
  assert.equal(visit.add('rabies'), false);
  visit.see([rabies]);

  time += VISIT_MS / 2;
  visit = open();
  assert.equal(visit.lastVisit, null, 'a reload is the same visit');
  visit.see([rabies]);

  time += 48 * VISIT_MS;
  visit = open();
  assert.deepEqual(visit.names, ['Rabies']);
  assert.equal(visit.lastVisit, NOW + VISIT_MS / 2);
  assert.equal(visit.isNew(rabies), false);
  const updated = record('1', 'Rabies', '2026-12-24');
  assert.equal(visit.isNew(updated), true);
  assert.equal(visit.isNew(record('2', 'Rabies')), true);
  visit.see([updated]);
  assert.equal(open().isNew(updated), true, 'still new after a reload');

  // Following something does not make all its older records news.
  const mpox = record('3', 'Mpox');
  visit.add('Mpox', [mpox]);
  assert.equal(visit.isNew(mpox), false);
});

test('a browser that keeps nothing, or something unreadable, still works', () => {
  const refuses = {
    getItem: () => '{',
    setItem() {
      throw new Error('full');
    },
  };
  for (const storage of [null, refuses]) {
    const conditions = createConditions({ storage });
    assert.equal(conditions.add('Rabies'), true);
    assert.equal(conditions.see([]), false);
    assert.deepEqual(conditions.names, ['Rabies']);
  }
});
