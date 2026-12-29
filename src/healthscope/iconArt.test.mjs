import '../testSupport/registerDom.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { screenDensity, symbolImage } from './iconArt.js';
import { drawAtScreenDensity } from './localPilot.js';

function setRatio(t, value) {
  const before = Object.getOwnPropertyDescriptor(
    globalThis,
    'devicePixelRatio',
  );
  Object.defineProperty(globalThis, 'devicePixelRatio', {
    value,
    configurable: true,
    writable: true,
  });
  t.after(() => {
    if (before) Object.defineProperty(globalThis, 'devicePixelRatio', before);
    else delete globalThis.devicePixelRatio;
  });
}

test('the map is drawn at the pixels of the screen, within reason', () => {
  assert.equal(screenDensity(1.5), 1.5);
  assert.equal(screenDensity(3), 2);
  assert.equal(screenDensity(0.8), 1);
  assert.equal(screenDensity(NaN), 1);
});

test('a symbol keeps its size and is drawn with pixels to spare', (t) => {
  setRatio(t, 1.5);
  const { svg } = symbolImage(32, 28, '');
  assert.match(svg, /width="96" height="84" viewBox="0 0 32 28"/);
});

test('moving to a display with another scale redraws the map at it', (t) => {
  setRatio(t, 1.5);
  const before = globalThis.matchMedia;
  t.after(() => (globalThis.matchMedia = before));
  let change;
  globalThis.matchMedia = () => ({
    addEventListener: (_, fn) => (change = fn),
    removeEventListener: () => (change = null),
  });
  const set = [];
  const stop = drawAtScreenDensity({ set: (value) => set.push(value) });
  globalThis.devicePixelRatio = 1;
  change();
  stop();
  assert.equal(change, null);
  assert.deepEqual(set, [{ pixelRatio: 1.5 }, { pixelRatio: 1 }]);
  assert.doesNotThrow(() => drawAtScreenDensity(null)());
});
