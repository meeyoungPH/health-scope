import test from 'node:test';
import assert from 'node:assert/strict';
import { createShapeLoader, loadShapes } from './shapes.js';
import { validLibraryGeometry } from './formats.js';

test('bundled outlines cover every state and county code sources use', async () => {
  const states = await loadShapes('us-states');
  assert.equal(states.size, 52);
  assert.equal(states.get('GA').area, 'Georgia');
  assert.equal(states.get('PR').area, 'Puerto Rico');
  const counties = await loadShapes('us-counties');
  assert.equal(counties.get('13121').area, 'Fulton County, GA');
  // Codes from before a county was renamed.
  assert.equal(counties.get('46113').area, 'Oglala Lakota County, SD');
  assert.equal(counties.get('02270').area, 'Kusilvak Census Area, AK');
  assert.equal(counties.get('09000').area, 'Connecticut (whole state)');
  for (const { geometry } of [...states.values(), ...counties.values()])
    assert.ok(validLibraryGeometry(geometry));
});

test('a failed outline read is retried', async () => {
  let calls = 0;
  const load = createShapeLoader(async () => {
    calls += 1;
    if (calls === 1) throw new Error('offline');
    return { meta: { decimals: 0 }, features: [] };
  });
  await assert.rejects(load('us-states'), /offline/);
  assert.equal((await load('us-states')).size, 0);
});
