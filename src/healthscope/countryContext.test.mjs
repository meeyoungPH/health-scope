import assert from 'node:assert/strict';
import test from 'node:test';
import { claimPointer, inputFor, releasePointer } from '../input/dispatcher.js';
import { findPickOwner } from '../data/pickRegistry.js';
import { bindRenderer } from '../render/rendererOf.js';
import { fakeDrawPort } from '../testSupport/fakeDrawPort.mjs';
import { createEventMap, mapLocations } from './countryContext.js';

const markersId = 'healthscope-source-points';
const first = {
  key: 'GDACS:DR:1',
  source: 'GDACS',
  sourcePoints: [
    { latitude: 1, longitude: 2 },
    { latitude: 1, longitude: 2 },
  ],
};
const second = {
  ...first,
  key: 'GDACS:WF:2',
  sourcePoints: first.sourcePoints.slice(0, 1),
};

test('source point interaction shares map picks, deduplicates events and respects the current frame and pointer owner', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const matchMedia = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: true });
  t.after(() => {
    if (matchMedia) globalThis.matchMedia = matchMedia;
    else delete globalThis.matchMedia;
  });
  const viewer = {};
  const draw = fakeDrawPort();
  const pointer = new Map();
  const camera = new Map();
  const canvas = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ top: 10, left: 50 }),
  });
  let top = null;
  let under = [];
  const windows = [];
  const unbind = bindRenderer(viewer, {
    canvas,
    draw,
    input: {
      on(type, fn) {
        pointer.set(type, fn);
        return () => pointer.delete(type);
      },
      claimPointer() {
        return { release() {} };
      },
      isPointerFree() {
        return true;
      },
    },
    camera: {
      on(type, fn) {
        camera.set(type, fn);
        return () => camera.delete(type);
      },
    },
    query: {
      pick: () => top,
      drillPick(_x, _y, options) {
        windows.push(options);
        return under;
      },
    },
  });
  const map = createEventMap(viewer);
  const dispatcher = inputFor(viewer);
  t.after(() => {
    map.dispose();
    dispatcher.destroy();
    unbind();
  });
  const messages = [];
  map.subscribeInteractions((event) => messages.push(event));
  const initial = await map.setRecords([first, second]);
  const [a, a2] = initial.byEvent.get(first.key);
  const [b] = initial.byEvent.get(second.key);
  const hit = (point, set = markersId) => ({
    id: point.id,
    set,
    surface: false,
  });
  const preview = map.describeHealthScopePick(hit(a));
  assert.equal(
    preview.previewFacts.find(({ label }) => label === 'Representative point')
      .value,
    'Lat 1, lon 2',
  );
  assert.equal(
    preview.previewFacts.find(({ label }) => label === 'Event alert score')
      .value,
    'Score unknown',
  );
  const ev = { position: { x: 10, y: 20 }, modifiers: {}, button: 0 };
  const click = (extra = {}) => pointer.get('click')({ ...ev, ...extra });
  const move = () => pointer.get('move')(ev);

  const drawSet = draw.find(markersId);
  assert.equal(drawSet.items.size, 3);
  assert.equal(drawSet.kind, 'icons');
  assert.notEqual(drawSet.spec.pickable, false);
  const outlines = draw.find('healthscope-boundaries');
  assert.equal(outlines.spec.pickable, false);
  map.setBoundaryOutlinesVisible(false);
  assert.equal(outlines.show, false);
  assert.equal(drawSet.items.size, 3);
  map.setBoundaryOutlinesVisible(true);
  assert.equal(outlines.show, true);
  assert.equal(findPickOwner(a.id), markersId);
  top = hit(a);
  move();
  t.mock.timers.tick(80);
  assert.deepEqual(messages.at(-1), { type: 'hover', marker: a, x: 60, y: 30 });
  canvas.dispatchEvent(new Event('pointerleave'));
  assert.equal(messages.at(-1).marker, null);
  click();
  assert.deepEqual(messages.at(-1).choices, [a]);

  under = [hit(a), hit(a2), hit(b), hit(b, 'another-set')];
  click();
  assert.deepEqual(messages.at(-1).choices, [a, b]);
  assert.equal(windows.at(-1).width, undefined);
  let count = messages.length;
  click({ gesture: { travelPx: 7, durationMs: 200 } });
  assert.equal(messages.length, count);

  top = null;
  click({ pointerType: 'touch' });
  assert.deepEqual(messages.at(-1).choices, [a, b]);
  assert.equal(windows.at(-1).width, 14);
  top = hit(a, 'another-set');
  click();
  assert.deepEqual(messages.at(-1).choices, []);
  const lease = claimPointer('test-draw-mode');
  try {
    count = messages.length;
    click();
    assert.equal(messages.length, count);
  } finally {
    releasePointer(lease);
  }

  map.setSelection(a.key);
  assert.equal(drawSet.items.get(a.id).scale, 1.12);
  map.setSelection(b.key);
  assert.equal(drawSet.items.get(a.id).scale, 1);
  top = hit(a);
  const pending = map.setRecords([first]);
  const newest = map.setRecords([second]);
  assert.equal(findPickOwner(a.id), null);
  click();
  assert.deepEqual(messages.at(-1).choices, []);
  assert.equal(await pending, null);
  await newest;
  assert.equal(drawSet.items.has(a.id), false);
  assert.equal(drawSet.items.get(b.id).scale, 1.12);

  map.dispose();
  assert.equal(dispatcher.subscriberCount(), 0);
  assert.equal(camera.size, 0);
  assert.equal(drawSet.disposed, true);
  assert.equal(findPickOwner(b.id), null);
});

test('camera regroup and filter replacement invalidate cluster picks and leave original points available', async (t) => {
  const requestFrame = globalThis.requestAnimationFrame;
  const cancelFrame = globalThis.cancelAnimationFrame;
  const frames = new Map();
  let lastFrame = 0;
  globalThis.requestAnimationFrame = (callback) => {
    frames.set(++lastFrame, callback);
    return lastFrame;
  };
  globalThis.cancelAnimationFrame = (id) => frames.delete(id);
  function flushFrames() {
    const queued = [...frames.values()];
    frames.clear();
    queued.forEach((callback) => callback());
  }

  const viewer = {};
  const draw = fakeDrawPort();
  const pointer = new Map();
  const camera = new Map();
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: 600,
    clientHeight: 400,
  });
  let zoom = 1;
  let hit;
  const unbind = bindRenderer(viewer, {
    canvas,
    draw,
    input: {
      on(type, fn) {
        pointer.set(type, fn);
        return () => pointer.delete(type);
      },
      isPointerFree: () => true,
    },
    camera: {
      on(type, fn) {
        camera.set(type, fn);
        return () => camera.delete(type);
      },
    },
    query: {
      pick: () => hit,
      drillPick: () => [],
      project: ({ y }) => ({ x: 100 + (y * zoom) / 10_000, y: 100 }),
      isOccluded: ({ x }) => x < 0,
    },
  });
  const map = createEventMap(viewer);
  t.after(() => {
    map.dispose();
    inputFor(viewer).destroy();
    unbind();
    if (requestFrame) globalThis.requestAnimationFrame = requestFrame;
    else delete globalThis.requestAnimationFrame;
    if (cancelFrame) globalThis.cancelAnimationFrame = cancelFrame;
    else delete globalThis.cancelAnimationFrame;
  });

  const messages = [];
  map.subscribeInteractions((event) => messages.push(event));
  const drought = { ...first, title: 'Drought' };
  const earthquake = {
    ...second,
    title: 'Earthquake',
    sourcePoints: [{ latitude: 1, longitude: 2.5 }],
  };
  const invalid = {
    ...first,
    key: 'GDACS:invalid',
    sourcePoints: [null, { latitude: Infinity, longitude: 1 }],
  };
  const belowCutoff = {
    ...earthquake,
    key: 'GDACS:EQ:low',
    sourceEventAlertScore: 1,
  };
  const jurisdiction = {
    key: 'WAHIS:area',
    source: 'WAHIS',
    sourcePoints: null,
  };
  const travel = { ...first, key: 'CDC:1', source: 'CDC' };
  const summary = await map.setRecords([
    drought,
    earthquake,
    belowCutoff,
    invalid,
    jurisdiction,
    travel,
    null,
  ]);
  const [droughtPoint] = summary.byEvent.get(drought.key);
  const [earthquakePoint] = summary.byEvent.get(earthquake.key);
  assert.equal(summary.byEvent.get(drought.key).length, 2);
  assert.equal(summary.pointEvents, 2);
  assert.equal(summary.byEvent.has(belowCutoff.key), false);
  const drawSet = draw.find(markersId);
  assert.equal(drawSet.items.size, 1);
  const [clusterId] = drawSet.items.keys();
  hit = { id: clusterId, set: markersId, surface: false };

  function click() {
    pointer.get('click')({
      position: { x: 10, y: 20 },
      modifiers: {},
      button: 0,
    });
  }
  click();
  const activated = messages.at(-1);
  assert.equal(activated.cluster.kind, 'cluster');
  assert.equal(activated.cluster.topic, null);
  assert.deepEqual(activated.choices, [droughtPoint, earthquakePoint]);
  const details = map.describeHealthScopePick(hit);
  assert.equal(details.title, '2 source records');
  assert.match(details.description, /Weather & climate \(1\)/);
  assert.match(details.description, /Geology \(1\)/);
  map.setSelection(earthquake.key);
  assert.equal(drawSet.items.get(clusterId).scale, 1.12);
  const writes = drawSet.writes;
  camera.get('changed')();
  camera.get('moveEnd')();
  assert.equal(frames.size, 1);
  flushFrames();
  assert.equal(drawSet.writes, writes);
  assert.equal(details.isCurrent(), true);

  zoom = 12;
  camera.get('moveEnd')();
  flushFrames();
  assert.equal(drawSet.items.has(clusterId), false);
  assert.deepEqual(messages.at(-1), { type: 'activate', choices: [] });
  assert.equal(drawSet.items.get(earthquakePoint.id).scale, 1.12);
  assert.equal(details.isCurrent(), false);
  const count = messages.length;
  details.open();
  assert.equal(messages.length, count);
  assert.equal(map.describeHealthScopePick(hit), null);

  hit = { id: earthquakePoint.id, set: markersId, surface: false };
  assert.equal(map.describeHealthScopePick(hit).glyph, earthquakePoint.glyph);
  click();
  assert.deepEqual(messages.at(-1).choices, [earthquakePoint]);
  zoom = 1;
  camera.get('changed')();
  assert.equal(frames.size, 1);
  const pending = map.setRecords([drought]);
  assert.equal(frames.size, 0);
  assert.equal(map.describeHealthScopePick(hit), null);
  assert.equal(drawSet.items.size, 0);
  await pending;
  assert.equal(drawSet.items.has(earthquakePoint.id), false);
  assert.equal(drawSet.items.get(droughtPoint.id).scale, 1);
  assert.ok(
    drawSet.items
      .get(droughtPoint.id)
      .image.svg.includes(droughtPoint.glyph.path),
  );

  camera.get('changed')();
  assert.equal(frames.size, 1);
  map.dispose();
  assert.equal(frames.size, 0);
});

test('WAHIS never gets a reference fallback and GDACS keeps country fallback', () => {
  const canada = {
    name: 'Canada',
    iso: 'CAN',
    iso2: 'CA',
    polygons: [[[0, 0, 1, 0, 0, 1]]],
  };
  const broken = {
    name: 'Ontario',
    iso: 'CA-ON',
    iso2: 'CA',
    polygons: [null],
  };
  const record = {
    key: 'WAHIS:area',
    source: 'WAHIS',
    sourcePoints: [null, { longitude: 1, latitude: null }],
    countries: [null, { name: 'Canada', iso3: 'CAN' }],
    subdivisions: [null, { name: 'Ontario', countryIso2: 'CA' }],
  };
  const pack = (feature) => ({
    features: [null, feature],
    meta: { decimals: 0 },
  });
  const gdacs = { ...record, key: 'GDACS:area', source: 'GDACS' };
  const mapped = mapLocations([record, gdacs], pack(canada), pack(broken));
  assert.equal(mapped.points.length, 0);
  assert.equal(mapped.boundaryEvents, 1);
  assert.equal(mapped.byEvent.has(record.key), false);
  assert.equal(mapped.byEvent.get(gdacs.key)[0].name, 'Canada');
});
