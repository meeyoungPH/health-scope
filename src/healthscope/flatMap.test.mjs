import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { offerFlatMap } from './localPilot.js';
import { useGlobeActionsStore } from '../ui/stores/globeActions.js';

function fakeGlobe() {
  let flat = false;
  return {
    calls: [],
    isFlat: () => flat,
    setFlat(next) {
      this.calls.push(next);
      flat = Boolean(next);
    },
  };
}

test('the flat map button shows only where the renderer can draw one', () => {
  setActivePinia(createPinia());
  const store = useGlobeActionsStore();
  assert.equal(offerFlatMap({ setGlobeVisible() {} }, store), undefined);
  assert.equal(offerFlatMap(null, store), undefined);
  assert.equal(store.flatMap, null);
});

test('the button switches between the globe and the flat map, and goes when stopped', () => {
  setActivePinia(createPinia());
  const store = useGlobeActionsStore();
  const globe = fakeGlobe();
  const stop = offerFlatMap(globe, store);
  assert.equal(store.flatMap, false);
  store.act('flat');
  assert.deepEqual(globe.calls, [true]);
  assert.equal(store.flatMap, true);
  store.act('flat');
  assert.deepEqual(globe.calls, [true, false]);
  assert.equal(store.flatMap, false);
  stop();
  assert.equal(store.flatMap, null);
  store.act('flat');
  assert.deepEqual(globe.calls, [true, false]);
});
