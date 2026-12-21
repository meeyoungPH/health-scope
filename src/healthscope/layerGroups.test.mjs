import test from 'node:test';
import assert from 'node:assert/strict';
import { libraryEntryIdOf } from '../data/libraryLayerIds.js';
import { LIBRARY_ENTRIES } from '../library/catalog.js';
import { PILOT_LAYER_GROUPS, PILOT_LIBRARY_ENTRIES } from './layerGroups.js';

test('every library entry the dashboard lists exists and has one group', () => {
  const known = new Set(LIBRARY_ENTRIES.map(({ id }) => id));
  const grouped = PILOT_LAYER_GROUPS.flatMap(({ ids }) => ids)
    .map(libraryEntryIdOf)
    .filter(Boolean);
  assert.deepEqual([...grouped].sort(), [...PILOT_LIBRARY_ENTRIES].sort());
  assert.deepEqual(
    PILOT_LIBRARY_ENTRIES.filter((id) => !known.has(id)),
    [],
  );
});
