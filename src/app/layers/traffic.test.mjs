import assert from 'node:assert/strict';
import test from 'node:test';
import { createStandaloneCatalog } from '../../standalone/catalog.js';
import { LayerLifecycle } from '../../data/lifecycle.js';
import { LayerStateCoordinator } from '../../data/layerStateCoordinator.js';
import {
  decodeLayerStateParams,
  encodeLayerStateParams,
} from '../../data/layerState.js';
import { bindRenderer } from '../../render/rendererOf.js';
import { fakeDrawPort } from '../../testSupport/fakeDrawPort.mjs';
import { createTrafficSource } from '../../layers/traffic/source.js';
import { LayerPanel, presentLayerToggle } from '../../ui/layerPanel.js';

const road = {
  coordinates: [
    [-97.75, 30.26],
    [-97.74, 30.27],
  ],
};

function setup(t, fetchBounds, requestOsmRoads) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const lifetime = new AbortController();
  const flowRequests = [];
  const roadRequests = [];
  const source = createTrafficSource({
    fetchImpl: async (url) => {
      flowRequests.push(url);
      throw new Error('Unexpected traffic flow acquisition');
    },
    mapTiles: {
      fetchBounds(bounds, options) {
        roadRequests.push({ bounds, options });
        return fetchBounds(bounds, options);
      },
    },
  });
  if (requestOsmRoads) source.requestOsmRoads = requestOsmRoads;
  const catalog = createStandaloneCatalog({
    healthScopePilot: true,
    sources: { traffic: source },
    signal: lifetime.signal,
  });
  const layer = catalog.get('traffic');
  const viewer = {};
  const draw = fakeDrawPort();
  const credits = new Set();
  const subscriptions = new Map();
  const pose = { lon: -97.744, lat: 30.267, height: 3000 };
  const unbind = bindRenderer(viewer, {
    draw,
    camera: {
      pose: () => pose,
      viewRectangle: () => ({
        south: pose.lat - 0.02,
        west: pose.lon - 0.02,
        north: pose.lat + 0.02,
        east: pose.lon + 0.02,
      }),
      on(event, fn) {
        subscriptions.set(event, fn);
        return () => subscriptions.delete(event);
      },
    },
    credits: {
      addStatic(credit) {
        credits.add(credit.text);
        return () => credits.delete(credit.text);
      },
    },
  });
  const data = new LayerLifecycle(viewer, {
    getSourceAvailability: catalog.getSourceAvailability,
  });
  data.register(layer);
  data.finalizeRegistrations(
    catalog.metadata.filter(({ id }) => id === 'traffic'),
  );
  t.after(async () => {
    await data.destroyAll();
    lifetime.abort();
    unbind();
  });
  async function tick() {
    t.mock.timers.tick(0);
    for (let i = 0; i < 20; i++) await Promise.resolve();
  }
  return {
    layer,
    data,
    draw,
    subscriptions,
    pose,
    credits,
    flowRequests,
    roadRequests,
    tick,
  };
}

test('pilot restores the legacy traffic token and draws static OSM lines only', async (t) => {
  const app = setup(t, async () => ({ tiles: [{ roads: [road] }] }));
  const row = app.data.getAll()[0];
  assert.equal(
    presentLayerToggle(row).ariaLabel,
    'Road context (OpenStreetMap): OFF',
  );
  const params = new URLSearchParams({ v: '2' });
  encodeLayerStateParams(params, {
    enabledLayerIds: ['traffic'],
    options: { traffic: { roadMode: 'tomtom', dots: true, lines: false } },
  });
  assert.equal(params.get('l'), 't');
  const state = decodeLayerStateParams(params);
  assert.equal(state.options.traffic.roadMode, 'tomtom');
  const coordinator = new LayerStateCoordinator(app.data, null, {
    storage: null,
  });
  t.after(() => coordinator.destroy());
  const outcome = await coordinator.start({ shareLayerState: state });
  assert.equal(
    outcome.find(({ layerId }) => layerId === 'traffic').succeeded,
    true,
  );
  await app.tick();
  assert.deepEqual(app.data.getLayerParams('traffic'), {});
  assert.equal(app.roadRequests.length, 1);
  assert.equal(app.roadRequests[0].options.zoom, 14);
  assert.deepEqual(app.flowRequests, []);
  assert.deepEqual(
    [...app.draw.sets.values()].map(({ kind }) => kind),
    ['lines'],
  );
  assert.equal(app.layer.getDetectableObjects, undefined);
  const set = app.draw.find('road-context:');
  const [line] = set.items.values();
  assert.equal(line.mode, 'draped');
  assert.equal(line.positions.length, 2);
  assert.equal(line.style.color[0], line.style.color[1]);
  assert.equal(line.style.color[0], line.style.color[2]);
  assert.deepEqual([...app.credits], ['© OpenStreetMap', '© OpenMapTiles']);
  const shown = app.data.getAll()[0];
  assert.equal(
    presentLayerToggle(shown).ariaLabel,
    'Road context (OpenStreetMap): ON',
  );
  assert.match(
    LayerPanel.prototype._buildMetaText(shown),
    /Static roads · Closure and incident status unknown/,
  );
  await app.data.setEnabled('traffic', false);
  assert.equal(set.items.size, 0);
  assert.equal(app.credits.size, 0);
});

test('static road context distinguishes zoom guidance, partial geometry and a new-view outage', async (t) => {
  const app = setup(t, async (bounds) => {
    if (bounds.west > -90) throw new Error('Test road-tile outage');
    return { tiles: [{ roads: [road] }], partial: true };
  });
  app.pose.height = 9000;
  await app.data.setEnabled('traffic', true);
  await app.tick();
  assert.equal(app.layer.getStats().status, 'zoom-in');
  assert.match(app.layer.getStats().statusMessage, /Zoom in/);
  assert.equal(app.roadRequests.length, 0);
  app.pose.height = 5000;
  app.subscriptions.get('moveEnd')();
  await app.tick();
  assert.equal(app.layer.getStats().count, 1);
  assert.equal(app.roadRequests[0].options.zoom, 12);
  assert.equal(presentLayerToggle(app.data.getAll()[0]).feedState, 'partial');
  app.pose.lon = -85;
  app.subscriptions.get('moveEnd')();
  await app.tick();
  assert.equal(app.layer.getStats().status, 'unavailable');
  assert.match(
    app.layer.getStats().error,
    /Closure and incident status unknown/,
  );
  assert.equal(app.draw.find('road-context:').items.size, 0);
  assert.equal(app.credits.size, 0);
  assert.deepEqual(app.flowRequests, []);
});

test('nonpilot standalone retains its Street Traffic module', (t) => {
  const controller = new AbortController();
  t.after(() => controller.abort());
  const traffic = createStandaloneCatalog({ signal: controller.signal }).get(
    'traffic',
  );
  assert.equal(traffic.name, 'Street Traffic');
  assert.equal(typeof traffic.getDetectableObjects, 'function');
});

test('static road context skips malformed lines and ignores a late response after disable', async (t) => {
  let resolveLate;
  const late = new Promise((resolve) => {
    resolveLate = resolve;
  });
  let requestCount = 0;
  const app = setup(t, undefined, async () => {
    requestCount++;
    if (requestCount > 1) return late;
    return Response.json({
      roads: [
        null,
        {
          coordinates: [
            [-97.75, null],
            [-97.74, 30.27],
          ],
        },
        road,
      ],
    });
  });
  await app.data.setEnabled('traffic', true);
  await app.tick();
  assert.equal(app.layer.getStats().count, 1);
  assert.equal(app.layer.getStats().partial, true);
  app.pose.lon = -85;
  app.subscriptions.get('moveEnd')();
  await app.tick();
  assert.equal(app.layer.getStats().loading, true);
  await app.data.setEnabled('traffic', false);
  resolveLate(Response.json({ roads: [road] }));
  await app.tick();
  assert.equal(app.draw.find('road-context:').items.size, 0);
  assert.equal(app.layer.getStats().status, 'idle');
  assert.equal(app.credits.size, 0);
});
