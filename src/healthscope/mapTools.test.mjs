import '../testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp, nextTick, shallowReactive } from 'vue';
import { createMapZoom, installPlaceNames, mapToolsState } from './mapTools.js';
import MapTools from './MapTools.vue';

function fakeAnimator() {
  const moves = [];
  return {
    moves,
    destination: null,
    animate(frame, destination) {
      moves.push(destination);
      this.destination = destination;
      return true;
    },
    cancel() {
      this.destination = null;
    },
  };
}

test('zoom halves or doubles the distance about the view centre, within limits', () => {
  const animator = fakeAnimator();
  const frame = { target: {}, heading: 1, pitch: -1, range: 1000 };
  const map = createMapZoom({}, null, { readFrame: () => frame, animator });
  map.zoom('in');
  assert.deepEqual(animator.moves.at(-1), {
    heading: 1,
    pitch: -1,
    range: 500,
  });
  // A second press while the first is under way goes on from where it ends.
  map.zoom('in');
  assert.equal(animator.moves.at(-1).range, 250);
  map.zoom('in');
  assert.equal(animator.moves.at(-1).range, 250);
  animator.cancel();
  map.zoom('out');
  assert.equal(animator.moves.at(-1).range, 2000);
  animator.destination = { range: 39_000_000 };
  map.zoom('out');
  assert.equal(animator.moves.at(-1).range, 40_000_000);
});

test('zoom resizes the flat map instead of moving the camera', () => {
  const animator = fakeAnimator();
  const factors = [];
  const globe = { isFlat: () => true, zoomFlat: (f) => factors.push(f) };
  const map = createMapZoom({}, globe, { animator });
  map.zoom('in');
  map.zoom('out');
  assert.deepEqual(factors, [0.5, 2]);
  assert.equal(animator.moves.length, 0);
});

function placeNames(active = 'esri-imagery') {
  const added = [];
  const listeners = new Set();
  const basemap = {
    active,
    getActiveId: () => basemap.active,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    show(id) {
      basemap.active = id;
      for (const listener of listeners) listener();
    },
  };
  const globe = {
    imagery: {
      add(spec) {
        const layer = { spec, show: true, removed: false };
        layer.remove = () => (layer.removed = true);
        added.push(layer);
        return layer;
      },
    },
  };
  const boundaries = shallowReactive({ enabled: false });
  const state = shallowReactive({ placeNames: null, togglePlaceNames: null });
  const stop = installPlaceNames({ globe, basemap, boundaries, state });
  return { added, basemap, boundaries, listeners, state, stop };
}

test('place names show on satellite imagery only, and yield to the official boundaries', () => {
  const { added, basemap, boundaries, listeners, state, stop } = placeNames();
  assert.equal(added.length, 1);
  assert.equal(state.placeNames, true);
  assert.equal(added[0].show, true);
  basemap.show('osm');
  assert.equal(state.placeNames, null);
  assert.equal(added[0].show, false);
  basemap.show('esri-imagery');
  assert.equal(added[0].show, true);
  boundaries.enabled = true;
  assert.equal(state.placeNames, null);
  assert.equal(added[0].show, false);
  boundaries.enabled = false;
  assert.equal(added[0].show, true);
  state.togglePlaceNames();
  assert.equal(state.placeNames, false);
  assert.equal(added[0].show, false);
  assert.equal(added.length, 1);
  stop();
  assert.equal(added[0].removed, true);
  assert.equal(listeners.size, 0);
  assert.equal(state.togglePlaceNames, null);
});

test('no place names are fetched for a basemap that has its own', () => {
  const { added, stop } = placeNames('osm');
  assert.equal(added.length, 0);
  stop();
});

test('the buttons zoom and switch place names', async (t) => {
  const host = document.body.appendChild(document.createElement('div'));
  const app = createApp(MapTools);
  app.mount(host);
  t.after(() => {
    app.unmount();
    host.remove();
    Object.assign(mapToolsState, {
      zoom: null,
      placeNames: null,
      togglePlaceNames: null,
    });
  });
  assert.equal(host.querySelector('button'), null);
  const calls = [];
  Object.assign(mapToolsState, {
    zoom: (direction) => calls.push(direction),
    placeNames: true,
    togglePlaceNames: () => (mapToolsState.placeNames = false),
  });
  await nextTick();
  host.querySelector('[aria-label="Zoom in"]').click();
  host.querySelector('[aria-label="Zoom out"]').click();
  assert.deepEqual(calls, ['in', 'out']);
  const names = host.querySelector('.hs-place-names');
  assert.equal(names.getAttribute('aria-pressed'), 'true');
  names.click();
  await nextTick();
  assert.equal(names.getAttribute('aria-pressed'), 'false');
});
