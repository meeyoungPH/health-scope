import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { findPickOwner } from '../data/pickRegistry.js';
import { acquireImageryComparison } from '../maps/imageryComparison.js';
import { fakeDrawPort } from '../testSupport/fakeDrawPort.mjs';
import { describeLinkedFeature } from './linkedFeatures.js';
import { createStateBoundariesLayer } from './stateBoundariesLayer.js';
import { stateBoundariesViewport } from './stateBoundariesModel.js';

const sourceDates = { publishedAt: '2025-02-24', retrievedAt: '2026-12-08' };
const sources = {
  lsib: { edition: '11.4', ...sourceDates },
  worldPolygons: { edition: '11.4 beta', ...sourceDates },
};
const linePath = [
  [0, 0],
  [0.9, 0.3],
  [2, 0.5],
];
const line = (id, rank, label = null) => ({
  id,
  type: 'Feature',
  geometry: { type: 'LineString', coordinates: linePath },
  properties: {
    RANK: rank,
    LABEL: label,
    STATUS: 'Source status',
    NOTES: 'Source notes',
    COUNTRY1: 'A',
    COUNTRY2: 'B',
    CC1: 'AA',
    CC2: 'BB',
    LSIB_ID: id,
    EXTENT: [170, 0, -177, 1],
  },
});
const country = {
  id: 'country',
  type: 'Feature',
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [0, 0],
        [3, 0],
        [3, 3],
        [0, 0],
      ],
      [
        [1, 1],
        [1.6, 1.2],
        [1.7, 1.1],
        [1, 1],
      ],
    ],
  },
  properties: {
    NAME: 'State source name',
    GENC: null,
    WP_ID: 'country',
    EXTENT: [0, 0, 3, 3],
  },
};
const fc = (features) => ({ type: 'FeatureCollection', features });

function responseFor(url, overrides = {}) {
  const params = new URL(url, 'http://127.0.0.1').searchParams;
  return Response.json({
    detail: params.get('detail'),
    bounds: params.get('bounds').split(',').map(Number),
    complete: true,
    generalization: '65% generalized',
    sources,
    lines: fc([
      line('primary', 1),
      line('secondary', 2, 'Source LABEL'),
      line('special', 3),
    ]),
    countries: fc([country]),
    shorelines: fc([
      {
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: linePath },
      },
    ]),
    ...overrides,
  });
}

function setup(
  t,
  { initial = 'esri-imagery', fallback, fetchImpl = responseFor } = {},
) {
  const draw = fakeDrawPort();
  const mapListeners = new Set();
  const cameraListeners = new Map();
  const stackChoices = [];
  const requests = [];
  const state = {};
  let activeId = initial;
  let generation = 0;
  let projectionScale = 1;
  let rectangle = { west: -4, south: -4, east: 4, north: 4 };
  let entries = [];
  const mapStack = {
    getActiveId: () => activeId,
    getSwitchGeneration: () => generation,
    subscribe(listener) {
      mapListeners.add(listener);
      return () => mapListeners.delete(listener);
    },
    acquireImageryComparison(options) {
      return acquireImageryComparison(this, options);
    },
    async setStack(id) {
      stackChoices.push(id);
      generation++;
      activeId = id === 'esri-imagery' && fallback ? fallback : id;
      for (const listener of mapListeners) listener();
    },
  };
  const layer = createStateBoundariesLayer({
    state,
    credit() {},
    render() {},
    settleDelay: 0,
    overlayHost: {
      setEntries(_id, next) {
        entries = next;
      },
      clearSource() {
        entries = [];
      },
    },
    fetchImpl(url, options) {
      requests.push({ url, options });
      return fetchImpl(url, options);
    },
    renderer: {
      drawOf: () => draw,
      canvasOf: () => ({ clientWidth: 1000, clientHeight: 800 }),
      findQuery: () => ({
        project: ({ y, z }) => ({
          x: 500 + (y / 1200) * projectionScale,
          y: 300 + (z / 1200) * projectionScale,
        }),
        isOccluded: () => false,
      }),
      cameraOf: () => ({
        viewRectangle: () => rectangle,
        on(event, listener) {
          cameraListeners.set(event, listener);
          return () => cameraListeners.delete(event);
        },
      }),
    },
  });
  layer.attachMapStackController(mapStack);
  layer.init({});
  t.after(() => layer.destroy());
  return {
    layer,
    state,
    draw,
    mapStack,
    stackChoices,
    requests,
    cameraListeners,
    entries: () => entries,
    move(next) {
      rectangle = next;
      cameraListeners.get('moveEnd')?.();
    },
    projectAt(scale) {
      projectionScale = scale;
      cameraListeners.get('moveEnd')?.();
    },
  };
}

async function until(check) {
  for (let tries = 0; tries < 120; tries++) {
    if (check()) return;
    await wait(5);
  }
  assert.ok(check(), 'condition did not settle');
}

test('camera windows are bounded at each detail and preserve antimeridian spans', () => {
  assert.deepEqual(stateBoundariesViewport(null), {
    detail: 'world',
    bounds: [-180, -90, 180, 90],
  });
  assert.deepEqual(
    stateBoundariesViewport({
      west: 179.72,
      south: -2.21,
      east: -179.75,
      north: 2.21,
    }),
    { detail: 'local', bounds: [179.7, -2.3, -179.7, 2.3] },
  );
  assert.deepEqual(
    stateBoundariesViewport({
      west: 3.2,
      south: -7.2,
      east: 35.1,
      north: 13.1,
    }),
    { detail: 'regional', bounds: [3, -8, 36, 14] },
  );
  assert.deepEqual(
    stateBoundariesViewport({ west: -161, south: -85, east: 33, north: 71 }),
    { detail: 'world', bounds: [-165, -85, 35, 75] },
  );
});

test('lazy rendering uses the State ranks, fill-only country shapes, exact labels, and linked feature detail', async (t) => {
  const f = setup(t);
  assert.equal(f.requests.length, 0);
  assert.equal(f.draw.sets.size, 0);
  f.layer.enable();
  await until(() => f.state.phase === 'ready');
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].options.headers['X-HealthScope-Local-Pilot'], '1');
  const lines = f.draw.set('state-boundaries:lines');
  assert.equal(lines.show, true);
  const [primary, secondary, special] = [...lines.items.values()];
  assert.equal(primary.style.kind, 'solid');
  assert.ok(primary.style.outline);
  assert.equal(secondary.style.kind, 'dash');
  assert.equal(special.style.kind, 'solid');
  assert.ok(
    primary.widthPx > secondary.widthPx && secondary.widthPx > special.widthPx,
  );
  const [fill] = f.draw.set('state-boundaries:countries').items.values();
  assert.equal(fill.outline, undefined);
  assert.equal(fill.geometry.rings.length, 2);
  assert.equal(f.draw.set('state-boundaries:shorelines').spec.pickable, false);
  assert.deepEqual(
    f.entries().map(({ title }) => title),
    ['Source LABEL'],
  );
  assert.equal(f.entries()[0].interactive, false);
  const manager = {
    isEnabled: (id) => id === f.layer.id && f.state.enabled,
    layers: new Map([[f.layer.id, { module: f.layer }]]),
  };
  const descriptor = describeLinkedFeature({ id: secondary.id }, null, manager);
  assert.equal(descriptor.title, 'Source LABEL');
  assert.equal(descriptor.layerId, 'state-boundaries');
  assert.equal(descriptor.dedicated, false);
  assert.deepEqual(descriptor.extent, {
    west: 170,
    south: 0,
    east: 183,
    north: 1,
  });
  assert.ok(
    descriptor.facts.some(
      ({ label, value }) =>
        label === 'Source notes' && value === 'Source notes',
    ),
  );
  assert.ok(
    descriptor.facts.some(
      ({ label, value }) =>
        label === 'Source retrieved' && value === '2026-12-08',
    ),
  );
  assert.equal(findPickOwner(secondary.id), 'state-boundaries');
  const countryDetail = f.layer.describeHealthScopePick({ id: fill.id });
  assert.equal(countryDetail.title, 'State source name');
  assert.match(countryDetail.source, /beta/);
  assert.equal(countryDetail.facts[0].value, null);
  f.projectAt(0.1);
  await until(() => !f.entries().length);
  assert.equal(f.requests.length, 1);
  await f.layer.disable();
  assert.equal(f.state.phase, 'off');
  assert.equal(f.cameraListeners.size, 0);
  assert.equal(f.layer.describeHealthScopePick({ id: secondary.id }), null);
  assert.equal(descriptor.isCurrent(), false);
  assert.equal(findPickOwner(secondary.id), null);
  assert.equal(lines.disposed, true);
});

test('imagery switch is restored only while owned, and an unsafe fallback holds the State layer', async (t) => {
  const original = setup(t, { initial: 'osm' });
  original.layer.enable();
  await until(() => original.state.phase === 'ready');
  assert.deepEqual(original.stackChoices, ['esri-imagery']);
  assert.equal(original.state.temporaryBasemap, true);
  await original.layer.disable();
  assert.deepEqual(original.stackChoices, ['esri-imagery', 'osm']);

  const changed = setup(t, { initial: 'bing-labels' });
  changed.layer.enable();
  await until(() => changed.state.phase === 'ready');
  await changed.mapStack.setStack('bing-aerial');
  assert.equal(changed.state.temporaryBasemap, false);
  await changed.mapStack.setStack('osm');
  assert.equal(changed.state.phase, 'blocked');
  assert.equal(changed.draw.set('state-boundaries:lines'), undefined);
  await changed.layer.disable();
  assert.deepEqual(changed.stackChoices, [
    'esri-imagery',
    'bing-aerial',
    'osm',
  ]);

  const failed = setup(t, { initial: 'bing-labels', fallback: 'osm' });
  failed.layer.enable();
  await until(() => failed.state.phase === 'blocked');
  assert.match(failed.state.message, /Choose Esri Satellite or Bing Aerial/);
  assert.equal(failed.requests.length, 0);
  assert.equal(failed.draw.sets.size, 0);
  await failed.mapStack.setStack('bing-aerial');
  await until(() => failed.state.phase === 'ready');
});

test('coarser complete viewport fallback is labeled and an outdated request cannot submit', async (t) => {
  let release;
  const first = new Promise((resolve) => {
    release = resolve;
  });
  let firstUrl;
  const f = setup(t, {
    fetchImpl(url) {
      if (!firstUrl) {
        firstUrl = url;
        return first;
      }
      return url.includes('detail=local')
        ? Response.json({ fallbackDetail: 'regional' }, { status: 413 })
        : responseFor(url);
    },
  });
  f.layer.enable();
  await until(() => f.requests.length === 1);
  f.move({ west: 60, south: -4, east: 68, north: 4 });
  await until(() => f.state.phase === 'ready');
  assert.equal(f.requests.length, 3);
  assert.ok(f.requests[0].options.signal.aborted);
  assert.match(f.state.message, /generalized/);
  release(responseFor(firstUrl, { lines: fc([]) }));
  await wait(5);
  assert.equal(f.draw.set('state-boundaries:lines').items.size, 3);
});

test('disabled requests and mismatched source responses never paint', async (t) => {
  let release;
  const f = setup(t, {
    fetchImpl: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  f.layer.enable();
  await until(() => f.requests.length);
  await f.layer.disable();
  assert.ok(f.requests[0].options.signal.aborted);
  release(responseFor(f.requests[0].url));
  await wait(5);
  assert.equal(f.draw.sets.size, 0);
  const wrongRelease = setup(t, {
    fetchImpl: (url) =>
      responseFor(url, {
        sources: { ...sources, lsib: { edition: '11.3.1' } },
      }),
  });
  wrongRelease.layer.enable();
  await until(() => wrongRelease.state.phase === 'unavailable');
  assert.equal(wrongRelease.state.enabled, true);
  assert.equal(wrongRelease.draw.sets.size, 0);
});

test('a large shoreline collection submits bounded batches without dropping parts', async (t) => {
  const count = 2_701;
  const f = setup(t, {
    fetchImpl: (url) =>
      responseFor(url, {
        shorelines: fc([
          {
            type: 'Feature',
            geometry: {
              type: 'MultiLineString',
              coordinates: Array.from({ length: count }, () => linePath),
            },
          },
        ]),
      }),
  });
  f.layer.enable();
  await until(() => f.state.phase === 'ready');
  const sets = [...f.draw.sets.values()].filter((set) =>
    set.spec.id.includes(':shorelines'),
  );
  assert.ok(sets.length > 1);
  assert.ok(sets.every((set) => set.show && set.items.size <= 900));
  assert.equal(
    sets.reduce((sum, set) => sum + set.items.size, 0),
    count,
  );
});
