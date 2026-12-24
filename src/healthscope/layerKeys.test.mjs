import '../testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { layerKey } from '../ui/mapLayerPanelOutlet.js';
import { KEYED_LAYER_IDS, layerKeyFor } from './layerKeys.js';
import { PILOT_LAYER_GROUPS } from './layerGroups.js';

test('every described layer is listed and its colors are named', () => {
  const listed = new Set(PILOT_LAYER_GROUPS.flatMap(({ ids }) => ids));
  for (const id of KEYED_LAYER_IDS) {
    assert.ok(listed.has(id), id);
    const { items = [], note } = layerKeyFor(id);
    assert.ok(items.length || note, id);
    for (const { label, color } of items) {
      assert.ok(label, id);
      assert.match(
        color,
        /^(#[0-9a-f]{6}|rgb\(\d+,\d+,\d+\))$/i,
        `${id} ${label}`,
      );
    }
  }
});

test("a layer's own legend comes first, then its chips, its one color, and the description", () => {
  const keyFor = () => ({
    items: [{ label: 'Known', color: '#111111' }],
    note: 'What it means.',
  });
  const key = (controls, answer = keyFor) =>
    layerKey({ id: 'x', name: 'X', controls, keyFor: answer });
  const legend = [{ label: 10, color: '#222222', blurb: '10 dBZ' }];
  const chips = [
    { label: 'On', active: true, swatch: '#333333' },
    { label: 'Off', active: false, swatch: '#444444' },
    { label: 'Zoom' },
  ];
  assert.deepEqual(key({ legend, chips }), {
    id: 'x',
    name: 'X',
    items: [{ label: '10', color: '#222222', title: '10 dBZ' }],
    note: 'What it means.',
  });
  assert.deepEqual(key({ chips }).items, [{ label: 'On', color: '#333333' }]);
  assert.deepEqual(key({ chips: [], swatch: '#555555' }).items, [
    { label: '', color: '#555555' },
  ]);
  assert.deepEqual(key(null).items, [{ label: 'Known', color: '#111111' }]);
  assert.deepEqual(layerKey({ id: 'x', name: 'X', controls: null }), {
    id: 'x',
    name: 'X',
    items: [],
    note: '',
  });
});
