// The click dispatcher's input port over a viewer double: the Cesium adapter's.
import '../render/cesium/input.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveCatalogSources,
  CATALOG_SOURCE_CONTRACTS,
} from './sourceComposition.js';
import { createApplicationCatalog } from './constructCatalog.js';
import { catalogControlServices } from './catalog.js';
import { createSurfaceServices } from './surfaceServices.js';
import { createStandaloneLayerSources } from '../standalone/layerSources.js';
import { createStandaloneCatalog } from '../standalone/catalog.js';
import { decodeLayerStateParams } from '../data/layerState.js';
import { LayerStateCoordinator } from '../data/layerStateCoordinator.js';
import { LayerLifecycle } from '../data/lifecycle.js';

function catalog(sources, t) {
  const lifetime = new AbortController();
  t.after(() => lifetime.abort());
  return createApplicationCatalog({
    sources,
    signal: lifetime.signal,
    surface: createSurfaceServices({
      terrainSource: { getHeights: async () => [] },
      signal: lifetime.signal,
      eventTarget: null,
    }),
  });
}

test('every acquisition source can be omitted without losing catalog membership', (t) => {
  const baseline = catalog(createStandaloneLayerSources(), t);
  for (const name of Object.keys(CATALOG_SOURCE_CONTRACTS)) {
    const sources = createStandaloneLayerSources({ [name]: null });
    const actual = catalog(sources, t);
    assert.deepEqual(actual.metadata, baseline.metadata, name);
    for (const id of CATALOG_SOURCE_CONTRACTS[name].layers) {
      assert.equal(actual.getSourceAvailability(id).available, false, id);
    }
  }
});

test('a standalone catalog without air quality cannot restore an older link to that layer', async (t) => {
  const lifetime = new AbortController();
  t.after(() => lifetime.abort());
  const getSnapshot = t.mock.fn(async () => []);
  const options = {
    signal: lifetime.signal,
    sources: { 'air-quality': { getSnapshot } },
  };
  const standard = createStandaloneCatalog(options);
  const healthScope = createStandaloneCatalog({
    ...options,
    includeAirQuality: false,
  });
  assert.ok(standard.get('air-quality'));
  assert.equal(standard.getSourceAvailability('air-quality').available, true);
  assert.equal(healthScope.get('air-quality'), undefined);
  assert.equal(healthScope.getSourceAvailability('air-quality'), undefined);
  assert.deepEqual(
    healthScope.metadata,
    standard.metadata.filter(({ id }) => id !== 'air-quality'),
  );
  for (const id of ['flights', 'earthquakes']) assert.ok(healthScope.get(id));

  const manager = new LayerLifecycle(
    {},
    { getSourceAvailability: healthScope.getSourceAvailability },
  );
  for (const layer of healthScope.layers) manager.register(layer);
  manager.finalizeRegistrations(healthScope.metadata);
  const coordinator = new LayerStateCoordinator(manager, null, {
    storage: null,
  });
  t.after(() => coordinator.destroy());
  const shareLayerState = decodeLayerStateParams(
    new URLSearchParams('v=2&l=4'),
  );
  assert.deepEqual(shareLayerState.enabledLayerIds, ['air-quality']);
  const results = await coordinator.start({ shareLayerState });
  const omitted = results.find(({ layerId }) => layerId === 'air-quality');
  assert.equal(omitted.lifecycleState, 'missing');
  assert.equal(omitted.settledEnabled, false);
  assert.deepEqual(coordinator.getDurableState().enabledLayerIds, []);
  assert.equal(manager.layers.has('air-quality'), false);
  assert.equal(getSnapshot.mock.callCount(), 0);
});

test('HealthScope omits the selected layers and cannot activate them from existing links', async (t) => {
  const omittedLayers = new Map([
    ['air-quality', 'Air quality'],
    ['satellites', 'Satellites'],
    ['military', 'Military Flights'],
    ['local-adsb', 'Local ADS-B'],
    ['bikeshare', 'Bikeshare'],
    ['transit', 'Transit'],
    ['drone-airspace', 'Prohibited & Restricted Airspace'],
    ['local-datacenters', 'Datacenters'],
    ['telegeography-submarine-cables', 'Submarine Cables'],
    ['ski-pistes', 'Ski Pistes'],
    ['rocket-launches', 'Space Missions (30d)'],
    ['s2-ghostmaps', 'S2 GhostMaps'],
    ['shipwrecks', 'Shipwrecks'],
    ['wildlife-sightings', 'Wildlife Sightings'],
  ]);
  const lifetime = new AbortController();
  t.after(() => lifetime.abort());
  const acquisition = t.mock.fn(async () => ({ records: [] }));
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Unexpected acquisition');
  });
  const sources = Object.fromEntries(
    Object.entries(CATALOG_SOURCE_CONTRACTS)
      .filter(([, { layers }]) => layers.some((id) => omittedLayers.has(id)))
      .map(([id, { methods }]) => [
        id,
        {
          label: id,
          ...Object.fromEntries(methods.map((method) => [method, acquisition])),
        },
      ]),
  );
  const options = { sources, signal: lifetime.signal };
  const standard = createStandaloneCatalog(options);
  const healthScope = createStandaloneCatalog({
    ...options,
    healthScopePilot: true,
  });
  for (const [id, name] of omittedLayers) {
    assert.equal(standard.get(id)?.name, name, id);
    assert.equal(healthScope.get(id), undefined, id);
    assert.equal(healthScope.getSourceAvailability(id), undefined, id);
  }
  assert.equal(
    standard.metadata.find(({ id }) => id === 'local-adsb')?.disposition,
    'local-only',
  );
  const pilotLayers = new Set([
    'fra-rail-lines',
    'fra-rail-yards',
    'cdc-travel-notices',
    'state-boundaries',
  ]);
  assert.deepEqual(
    healthScope.metadata.filter(({ id }) => !pilotLayers.has(id)),
    standard.metadata.filter(({ id }) => !omittedLayers.has(id)),
  );
  assert.deepEqual(
    healthScope.layers.map(({ id }) => id).filter((id) => !pilotLayers.has(id)),
    standard.layers.map(({ id }) => id).filter((id) => !omittedLayers.has(id)),
  );
  const controls = catalogControlServices(healthScope);
  assert.equal(controls.flightsLayer, healthScope.get('flights'));
  assert.equal(controls.militaryFlightsLayer, undefined);
  assert.equal(controls.satellitesLayer, undefined);
  assert.equal(controls.rocketLaunchesLayer, undefined);
  assert.equal(standard.get('state-boundaries'), undefined);
  assert.equal(
    healthScope.get('state-boundaries')?.name,
    'State Department boundaries',
  );
  for (const id of [
    'earthquakes',
    'rail',
    'weather-satellite',
    'military-installations',
    'military-awareness',
  ]) {
    assert.ok(healthScope.get(id), id);
  }

  const manager = new LayerLifecycle(
    {},
    { getSourceAvailability: healthScope.getSourceAvailability },
  );
  for (const layer of healthScope.layers) manager.register(layer);
  manager.finalizeRegistrations(healthScope.metadata);
  const coordinator = new LayerStateCoordinator(manager, null, {
    storage: null,
  });
  t.after(() => coordinator.destroy());
  // Local ADS-B uses no share token. The remaining exclusions all appeared in v2 links.
  const shareLayerState = decodeLayerStateParams(
    new URLSearchParams('v=2&l=4.s.m.b.j.8.d.u.7.x.5.01.9'),
  );
  assert.deepEqual(
    new Set(shareLayerState.enabledLayerIds),
    new Set([...omittedLayers.keys()].filter((id) => id !== 'local-adsb')),
  );
  const results = await coordinator.start({ shareLayerState });
  for (const id of omittedLayers.keys()) {
    assert.equal(manager.getLayerLifecycleState(id), null, id);
    assert.equal(await manager.setEnabled(id, true), undefined, id);
    const restored = results.find(({ layerId }) => layerId === id);
    assert.equal(
      restored?.lifecycleState,
      id === 'local-adsb' ? undefined : 'missing',
      id,
    );
  }
  assert.deepEqual(coordinator.getDurableState().enabledLayerIds, []);
  await healthScope.militaryRegistry.refreshMilitaryRegistryIfStale();
  const context = healthScope.get('military-awareness');
  const window = context.collectAircraftProximityWindow({ x: 1, y: 2, z: 3 });
  assert.equal(window.completeByLayer.military, false);
  assert.equal(acquisition.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test('all acquisition sources may be absent, and enable fails before initializing or fetching', async (t) => {
  const actual = catalog({}, t);
  assert.equal(actual.layers.length, 41);
  const manager = new LayerLifecycle(
    {},
    { getSourceAvailability: actual.getSourceAvailability },
  );
  for (const layer of actual.layers) manager.register(layer);
  for (const { layers: ids } of Object.values(CATALOG_SOURCE_CONTRACTS)) {
    for (const id of ids) {
      assert.equal(await manager.setEnabled(id, true), false, id);
      assert.equal(manager.layers.get(id).initialized, false, id);
      const row = manager.getAll().find((entry) => entry.id === id);
      assert.equal(row.enabled, false);
      assert.equal(row.stats.status, 'unavailable');
      assert.match(row.stats.error, /data source not configured/);
    }
  }
});

test('configured sources retain identity; invalid implementations never become unavailable silently', () => {
  const source = { getSnapshot: async () => [] };
  assert.equal(
    resolveCatalogSources({ earthquakes: source }).sources.earthquakes,
    source,
  );
  for (const name of Object.keys(CATALOG_SOURCE_CONTRACTS)) {
    assert.throws(
      () => resolveCatalogSources({ [name]: {} }),
      /Invalid catalog source/,
    );
  }
  const missing = resolveCatalogSources({}).sources.earthquakes;
  assert.throws(() => missing.getSnapshot(), { code: 'unavailable' });
});

test('standalone defaults allow exact replacements and explicit removal, and reject typos', () => {
  const source = { getSnapshot: async () => [] };
  const sources = createStandaloneLayerSources({
    flights: source,
    military: null,
  });
  assert.equal(sources.flights, source);
  assert.equal(sources.military, null);
  assert.equal(typeof sources.cctv.getCatalog, 'function');
  assert.throws(
    () => createStandaloneLayerSources({ fligts: source }),
    /Unknown source/,
  );
});

test('GhostMaps obeys source omission, replacement and explicit removal', async (t) => {
  let fetches = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    fetches++;
    throw new Error('Unexpected standalone acquisition');
  });
  const missing = catalog({}, t);
  assert.equal(missing.getSourceAvailability('s2-ghostmaps')?.available, false);
  const manager = new LayerLifecycle(
    {},
    { getSourceAvailability: missing.getSourceAvailability },
  );
  manager.register(missing.get('s2-ghostmaps'));
  assert.equal(await manager.setEnabled('s2-ghostmaps', true), false);
  assert.equal(manager.layers.get('s2-ghostmaps').initialized, false);
  assert.equal(
    createStandaloneLayerSources({ 's2-ghostmaps': null })['s2-ghostmaps'],
    null,
  );

  let reads = 0;
  let subscriptions = 0;
  let unsubscribed = 0;
  const source = {
    getCatalog: async () => {
      reads++;
      return { commit: 'a'.repeat(40), products: [] };
    },
    getFile: async () => {
      throw new Error('Empty catalog must not read files');
    },
    subscribe: () => {
      subscriptions++;
      return () => {
        unsubscribed++;
      };
    },
  };
  const supplied = createStandaloneLayerSources({ 's2-ghostmaps': source });
  assert.equal(supplied['s2-ghostmaps'], source);
  const configured = catalog(supplied, t);
  assert.equal(
    configured.getSourceAvailability('s2-ghostmaps').available,
    true,
  );
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  globalThis.document = { addEventListener() {}, removeEventListener() {} };
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  const layer = configured.get('s2-ghostmaps');
  t.after(() => layer.destroy());
  layer.init({ scene: { requestRender() {} } });
  layer.enable();
  await layer.update();
  layer.disable();
  assert.equal(reads, 1);
  assert.equal(subscriptions, 1);
  assert.equal(unsubscribed, 1);
  assert.equal(layer.getStats().commit, 'a'.repeat(40));
  assert.equal(fetches, 0);
});

test('News is unavailable without a source and the standalone default reads only same-origin /api/news', async (t) => {
  const missing = catalog({}, t);
  assert.equal(missing.getSourceAvailability('news')?.available, false);
  const manager = new LayerLifecycle(
    {},
    { getSourceAvailability: missing.getSourceAvailability },
  );
  manager.register(missing.get('news'));
  assert.equal(await manager.setEnabled('news', true), false);
  assert.equal(manager.layers.get('news').initialized, false);
  assert.equal(createStandaloneLayerSources({ news: null }).news, null);

  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(url);
    return new Response(
      JSON.stringify({
        error: 'news_not_configured',
        unavailable: true,
        retryable: false,
      }),
      { status: 503 },
    );
  });
  const standalone = createStandaloneLayerSources().news;
  await assert.rejects(standalone.getHotspots(), { unavailable: true });
  assert.deepEqual(urls, ['/api/news/hotspots']);
});

test('empty Street Level uses the shared unavailable lifecycle without initialization', async (t) => {
  const actual = catalog({}, t);
  const manager = new LayerLifecycle(
    {},
    { getSourceAvailability: actual.getSourceAvailability },
  );
  manager.register(actual.get('street-level'));
  assert.equal(await manager.setEnabled('street-level', true), false);
  assert.equal(manager.layers.get('street-level').initialized, false);
  const row = manager.getAll()[0];
  assert.equal(row.stats.status, 'unavailable');
  assert.equal(row.stats.error, 'No street-level imagery providers configured');
  assert.equal(await manager.setEnabled('street-level', false), true);
  const configured = catalog(createStandaloneLayerSources(), t);
  assert.equal(
    configured.get('street-level').getSourceAvailability().available,
    true,
  );
});

test('availability lookup accepts frozen layers and uses their display names', () => {
  const composition = resolveCatalogSources({});
  const layers = Object.values(CATALOG_SOURCE_CONTRACTS)
    .flatMap(({ layers }) => layers)
    .map((id) =>
      Object.freeze({
        id,
        name: id === 'fire-perimeters' ? 'Fire perimeters' : id,
      }),
    );
  const lookup = composition.createAvailabilityLookup(layers);
  assert.equal(
    lookup('fire-perimeters').reason,
    'Fire perimeters: data source not configured',
  );
  assert.equal(Object.hasOwn(layers[0], 'getSourceAvailability'), false);
  const manager = new LayerLifecycle({}, { getSourceAvailability: lookup });
  manager.register(layers.find(({ id }) => id === 'fire-perimeters'));
  assert.equal(
    manager.getAll()[0].stats.error,
    'Fire perimeters: data source not configured',
  );
});

test('absent military acquisition does not poll, suppress flights, or erase supplied classification', async (t) => {
  let fetches = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    fetches++;
    throw new Error('Unexpected fallback acquisition');
  });
  const actual = catalog(createStandaloneLayerSources({ military: null }), t);
  const registry = actual.militaryRegistry;
  assert.equal(actual.getSourceAvailability('flights').available, true);
  assert.equal(registry.isMilitaryLayerActive(), false);
  assert.equal(registry.isMilitaryIcao('abc123'), false);
  registry.registerMilitaryIcaos([' ABC123 ']);
  await registry.refreshMilitaryRegistryIfStale();
  assert.equal(registry.isMilitaryIcao('abc123'), true);
  assert.equal(registry.isMilitaryIcao('def456'), false);
  const manager = new LayerLifecycle(
    {},
    { getSourceAvailability: actual.getSourceAvailability },
  );
  manager.register(actual.get('military'));
  assert.equal(await manager.setEnabled('military', true), false);
  assert.equal(registry.isMilitaryLayerActive(), false);
  assert.equal(fetches, 0);
});

test('a rail source must carry the feed catalog that keeps unbuilt packs out', () => {
  // Without getFeeds the layer could never learn which schedule packs are
  // built, so the live feeds that read their routes from one would never run.
  assert.throws(
    () =>
      resolveCatalogSources({ rail: { requestSnapshot: async () => null } }),
    /Invalid catalog source: rail/,
  );
  const source = {
    requestSnapshot: async () => null,
    getFeeds: async () => [],
  };
  assert.equal(resolveCatalogSources({ rail: source }).sources.rail, source);
});
