import assert from 'node:assert/strict';
import test from 'node:test';
import { createFraRailLayer, fraViewportBounds } from './fraRailLayer.js';
import { FRA_LAYERS } from './fraRailState.js';
import { fakeDrawPort } from '../testSupport/fakeDrawPort.mjs';
import { createStandaloneCatalog } from '../standalone/catalog.js';
import {
  encodeLayerStateParams,
  decodeLayerStateParams,
} from '../data/layerState.js';
import { LayerLifecycle } from '../data/lifecycle.js';

const feature = {
  id: '1',
  properties: { FRAARCID: 10 },
  paths: [
    [
      [-84.4, 33.7],
      [-84.3, 33.8],
    ],
  ],
};
test('FRA layers are pilot-only, registered off and round-trip independently', (t) => {
  const lifetime = new AbortController();
  t.after(() => lifetime.abort());
  const regular = createStandaloneCatalog({ signal: lifetime.signal });
  const pilot = createStandaloneCatalog({
    healthScopePilot: true,
    signal: lifetime.signal,
  });
  for (const definition of FRA_LAYERS) {
    assert.equal(regular.get(definition.id), undefined);
    assert.ok(pilot.get(definition.id));
  }
  const manager = new LayerLifecycle({});
  manager.register(pilot.get('fra-rail-lines'));
  assert.equal(manager.getAll()[0].enabled, false);
  const params = new URLSearchParams({ v: '2' });
  encodeLayerStateParams(params, {
    enabledLayerIds: ['fra-rail-lines', 'fra-rail-yards'],
    options: {},
  });
  assert.deepEqual(decodeLayerStateParams(params).enabledLayerIds.sort(), [
    'fra-rail-lines',
    'fra-rail-yards',
  ]);
});
test('viewport query is bounded and rejects antimeridian/global views', () => {
  assert.equal(
    fraViewportBounds({
      west: -84.401,
      south: 33.701,
      east: -84.299,
      north: 33.799,
    }),
    '-84.41,33.7,-84.29,33.8',
  );
  assert.equal(
    fraViewportBounds({ west: 170, south: 20, east: -170, north: 25 }),
    null,
  );
  assert.equal(
    fraViewportBounds({ west: -180, south: -90, east: 180, north: 90 }),
    null,
  );
});
function setup(t, fetchImpl) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const draw = fakeDrawPort();
  const state = { selection: null };
  const callbacks = new Map();
  const pose = { height: 3000 };
  const rect = { west: -84.4, south: 33.7, east: -84.3, north: 33.8 };
  const layer = createFraRailLayer(FRA_LAYERS[0], {
    state,
    fetchImpl,
    render() {},
    renderer: {
      drawOf: () => draw,
      cameraOf: () => ({
        pose: () => pose,
        viewRectangle: () => rect,
        on: (event, callback) => {
          callbacks.set(event, callback);
          return () => callbacks.delete(event);
        },
      }),
      inputFor: () => ({
        onClick: (callback) => {
          callbacks.set('click', callback);
          return () => callbacks.delete('click');
        },
      }),
    },
  });
  layer.init({});
  const refreshes = [];
  layer.attachDataManager({
    refreshLayerStats: (id) => refreshes.push({ id, stats: layer.getStats() }),
  });
  t.after(() => layer.destroy());
  const tick = async () => {
    t.mock.timers.tick(301);
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  return { layer, draw, state, callbacks, pose, rect, tick, refreshes };
}
test('no off-state fetch; enabling draws source lines, click selects and disabling cleans up', async (t) => {
  const calls = [];
  const x = setup(t, async (url) => {
    calls.push(url);
    return new Response(
      JSON.stringify({
        kind: 'lines',
        count: 1,
        complete: true,
        features: [feature],
        sourceDate: '2026-10-19',
      }),
    );
  });
  await x.tick();
  assert.equal(calls.length, 0);
  x.layer.enable();
  await x.tick();
  assert.equal(calls.length, 1);
  assert.ok(
    x.refreshes.some((row) => row.id === 'fra-rail-lines' && row.stats.loading),
  );
  assert.equal(x.refreshes.at(-1).stats.count, 1);
  const set = x.draw.sets.get('fra-rail-lines');
  assert.equal(set.items.size, 1);
  const [item] = set.items.values();
  assert.equal(item.mode, 'draped');
  assert.equal(item.positions.length, 2);
  assert.equal(
    x.draw.sets.size,
    1,
    'one pickable drawing, no competing casing set',
  );
  assert.equal(item.widthPx, 5);
  assert.equal(item.style.outline.widthPx, 3);
  assert.deepEqual(item.style.color, [238 / 255, 204 / 255, 102 / 255, 1]);
  x.callbacks.get('click')({
    hit: { set: 'fra-rail-lines', id: item.id },
    screenPosition: { x: 1, y: 1 },
  });
  assert.equal(x.state.selection.feature.id, '1');
  x.layer.disable();
  assert.equal(x.callbacks.size, 0);
  assert.equal(x.state.selection, null);
  assert.equal(set.items.size, 0);
});
test('late results after disable do not repaint; broad views do not fetch', async (t) => {
  let complete;
  let calls = 0;
  const x = setup(t, () => {
    calls++;
    return new Promise((resolve) => {
      complete = resolve;
    });
  });
  x.pose.height = 250_000;
  x.layer.enable();
  await x.tick();
  assert.equal(calls, 0);
  x.pose.height = 3000;
  x.callbacks.get('moveEnd')();
  await x.tick();
  assert.equal(calls, 1);
  x.layer.disable();
  complete(
    new Response(
      JSON.stringify({
        kind: 'lines',
        count: 1,
        complete: true,
        features: [feature],
      }),
    ),
  );
  await x.tick();
  assert.equal(x.draw.sets.get('fra-rail-lines').items.size, 0);
});

test('a selected rail feature survives a focus-induced viewport refresh by stable ID and clears when absent', async (t) => {
  let features = [feature];
  const x = setup(
    t,
    async () =>
      new Response(
        JSON.stringify({
          kind: 'lines',
          complete: true,
          count: features.length,
          features,
        }),
      ),
  );
  x.layer.enable();
  await x.tick();
  const item = [...x.draw.sets.get('fra-rail-lines').items.values()][0];
  x.callbacks.get('click')({
    hit: { set: 'fra-rail-lines', id: item.id },
    screenPosition: { x: 1, y: 1 },
  });
  const prior = x.state.selection.feature;
  x.rect.west += 0.01;
  x.callbacks.get('moveEnd')();
  await x.tick();
  assert.equal(x.state.selection.feature.id, feature.id);
  assert.notEqual(
    x.state.selection.feature,
    prior,
    'detail uses the refreshed record',
  );
  features = [];
  x.rect.west += 0.01;
  x.callbacks.get('moveEnd')();
  await x.tick();
  assert.equal(x.state.selection, null);
});
test('returning to A while B is pending cancels B and restores only A', async (t) => {
  const pending = [];
  const x = setup(
    t,
    (url, options) =>
      new Promise((resolve) =>
        pending.push({ url, signal: options.signal, resolve }),
      ),
  );
  const response = (id) =>
    new Response(
      JSON.stringify({
        kind: 'lines',
        count: 1,
        complete: true,
        features: [{ ...feature, id }],
      }),
    );
  x.layer.enable();
  await x.tick();
  pending[0].resolve(response('A'));
  await x.tick();
  assert.equal(x.state.lines.snapshot.features[0].id, 'A');
  x.rect.west = -84.5;
  x.callbacks.get('moveEnd')();
  await x.tick();
  x.rect.west = -84.4;
  x.callbacks.get('moveEnd')();
  await x.tick();
  assert.equal(pending.length, 3);
  assert.equal(pending[1].signal.aborted, true);
  pending[2].resolve(response('A'));
  await x.tick();
  pending[1].resolve(response('B'));
  await x.tick();
  assert.equal(x.state.lines.snapshot.features[0].id, 'A');
});
