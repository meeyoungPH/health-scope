import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { shallowReactive, nextTick } from 'vue';
import { fakeDrawPort } from '../testSupport/fakeDrawPort.mjs';
import { createTravelNoticesLayer } from './travelNoticesLayer.js';
import { createStandaloneCatalog } from '../standalone/catalog.js';
import { LayerLifecycle } from '../data/lifecycle.js';
import {
  encodeLayerStateParams,
  decodeLayerStateParams,
} from '../data/layerState.js';
const pack = JSON.parse(
  await readFile(
    new URL('../data/local_data/natural_earth/countries.json', import.meta.url),
    'utf8',
  ),
);
const row = {
  id: 'test',
  level: 2,
  title: 'Test in Kenya',
  titleScope: 'Kenya',
  geographicScope: 'Travel concern',
  destinationNames: [],
  status: 'Currently listed by CDC',
};
const snapshot = {
  complete: true,
  stale: false,
  retrievedAt: '2026-12-08T10:00:00Z',
  records: [row, { ...row, id: 'other', level: 1 }],
};
const result = () => ({
  ok: true,
  json: async () => structuredClone(snapshot),
});
const settle = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
  await nextTick();
};
function setup(t, fetchImpl, loadCountries = async () => pack) {
  const draw = fakeDrawPort();
  const state = shallowReactive({
    enabled: false,
    loading: false,
    status: 'Off',
    snapshot: null,
    records: [],
    level: '',
    type: '',
    destination: '',
    includeUnlisted: false,
    selection: null,
  });
  const callbacks = new Map();
  const layer = createTravelNoticesLayer({
    fetchImpl,
    state,
    loadCountries,
    render() {},
    renderer: {
      drawOf: () => draw,
      inputFor: () => ({
        onClick(fn) {
          callbacks.set('click', fn);
          return () => callbacks.delete('click');
        },
      }),
    },
  });
  layer.init({});
  t.after(() => layer.destroy());
  return { layer, draw, state, callbacks };
}
test('CDC layer pilot-only, off by default, independent toggle share token', (t) => {
  const lifetime = new AbortController();
  t.after(() => lifetime.abort());
  const regular = createStandaloneCatalog({ signal: lifetime.signal });
  const pilot = createStandaloneCatalog({
    healthScopePilot: true,
    signal: lifetime.signal,
  });
  assert.equal(regular.get('cdc-travel-notices'), undefined);
  assert.ok(pilot.get('cdc-travel-notices'));
  const manager = new LayerLifecycle({});
  manager.register(pilot.get('cdc-travel-notices'));
  assert.equal(manager.getAll()[0].enabled, false);
  const params = new URLSearchParams({ v: '2' });
  encodeLayerStateParams(params, {
    enabledLayerIds: ['cdc-travel-notices'],
    options: {},
  });
  assert.deepEqual(decodeLayerStateParams(params).enabledLayerIds, [
    'cdc-travel-notices',
  ]);
});
test('no off-state fetch; country-group marker click returns all matching notices and filters repaint', async (t) => {
  let calls = 0;
  const x = setup(t, async () => {
    calls++;
    return result();
  });
  await settle();
  assert.equal(calls, 0);
  x.layer.enable();
  await settle();
  assert.equal(calls, 1);
  assert.equal(x.draw.set('cdc-travel-notices').items.size, 1);
  const set = x.draw.set('cdc-travel-notices');
  assert.equal(set.kind, 'icons');
  const grouped = set.items.get('cdc-travel-notices:KEN');
  assert.match(grouped.image.svg, /fill="#CCBB44"/);
  assert.match(grouped.image.svg, />×2<\/text>/);
  assert.equal(x.layer.getStats().loadingLabel, null);
  const hit = { set: 'cdc-travel-notices', id: 'cdc-travel-notices:KEN' };
  const description = x.layer.describeHealthScopePick(hit);
  assert.equal(description.title, 'Kenya');
  assert.match(description.description, /level 2 · 2 notices/);
  assert.equal(x.state.selection, null);
  description.open();
  assert.equal(x.state.selection.records.length, 2);
  x.state.selection = null;
  x.callbacks.get('click')({
    hit,
    screenPosition: { x: 1, y: 1 },
  });
  assert.equal(x.state.selection.records.length, 2);
  x.state.level = '1';
  await settle();
  const single = set.items.get('cdc-travel-notices:KEN');
  assert.match(single.image.svg, /fill="#228833"/);
  assert.doesNotMatch(single.image.svg, /<text/);
  assert.deepEqual(single.pos, grouped.pos);
  assert.equal(single.anchor, grouped.anchor);
  assert.equal(single.pixelOffset.y, grouped.pixelOffset.y);
  assert.equal(
    single.pixelOffset.x - single.size[0] / 2,
    grouped.pixelOffset.x - grouped.size[0] / 2,
  );
  x.callbacks.get('click')({ hit });
  assert.deepEqual(
    x.state.selection.records.map(({ id }) => id),
    ['other'],
  );
  x.state.level = '4';
  await settle();
  assert.equal(x.draw.set('cdc-travel-notices').items.size, 0);
  assert.equal(x.state.selection, null);
  description.open();
  assert.equal(x.state.selection, null);
  x.layer.disable();
  assert.equal(x.state.enabled, false);
  assert.equal(x.callbacks.size, 0);
});
test('offline re-enable redraws cached notices with stale warning and original retrieval time', async (t) => {
  let fail = false;
  const x = setup(t, async () => {
    if (fail) throw Error('offline');
    return result();
  });
  x.layer.enable();
  await settle();
  x.layer.disable();
  fail = true;
  x.layer.enable();
  await settle();
  assert.equal(x.draw.set('cdc-travel-notices').items.size, 1);
  assert.equal(x.state.snapshot.stale, true);
  assert.equal(x.state.snapshot.retrievedAt, snapshot.retrievedAt);
  assert.equal(x.layer.getStats().stale, true);
});
test('late response after disable cannot re-enable or draw', async (t) => {
  let resolve;
  const x = setup(t, () => new Promise((r) => (resolve = r)));
  x.layer.enable();
  await settle();
  x.layer.disable();
  resolve(result());
  await settle();
  assert.equal(x.state.snapshot, null);
  assert.equal(x.draw.set('cdc-travel-notices').items.size, 0);
});
test('mapping failure retains old complete snapshot timestamp and records', async (t) => {
  let fail = false;
  const x = setup(
    t,
    async () => ({
      ok: true,
      json: async () => ({
        ...snapshot,
        retrievedAt: fail ? '2026-12-08T11:00:00Z' : snapshot.retrievedAt,
      }),
    }),
    async () => (fail ? {} : pack),
  );
  x.layer.enable();
  await settle();
  const oldRecords = x.state.records;
  fail = true;
  await x.layer.update();
  assert.equal(x.state.snapshot.retrievedAt, snapshot.retrievedAt);
  assert.equal(x.state.records, oldRecords);
  assert.equal(x.state.snapshot.stale, true);
});
test('destination filter prunes markers within a multi-destination notice', async (t) => {
  const x = setup(t, async () => ({
    ok: true,
    json: async () => ({
      ...snapshot,
      records: [
        {
          ...row,
          title: 'Global Test',
          global: true,
          titleScope: null,
          destinationNames: ['Kenya', 'Cuba'],
        },
      ],
    }),
  }));
  x.layer.enable();
  await settle();
  assert.equal(x.draw.set('cdc-travel-notices').items.size, 2);
  x.state.destination = 'Cuba';
  await settle();
  assert.deepEqual(
    [...x.draw.set('cdc-travel-notices').items.keys()],
    ['cdc-travel-notices:CUB'],
  );
  assert.equal(
    x.state.records[0].destinationLabels.length,
    2,
    'original source scope retained',
  );
});
