import assert from 'node:assert/strict';
import test from 'node:test';
import '../testSupport/registerDom.mjs';
import { LayerLifecycle } from '../data/lifecycle.js';
import {
  installSlowLayerDemo,
  slowLayerDemoRequested,
} from './slowLayerDemo.js';

const LAYER_ID = 'air-quality';
const DELAYED = 'Simulation: Air quality layer delayed for 45 seconds';
const OPT_IN = '?healthscope=1&healthscopeSlowLayer=1';
const drain = () => new Promise(setImmediate);

function install(t, update = () => true) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const controller = new AbortController();
  const viewer = {};
  const dataManager = new LayerLifecycle(viewer);
  const calls = [];
  const layer = {
    id: LAYER_ID,
    name: 'Air quality',
    source: 'Test',
    updateInterval: -1,
    init(targetViewer, { signal }) {
      assert.equal(this, layer);
      assert.equal(targetViewer, viewer);
      assert.ok(signal instanceof AbortSignal);
      calls.push('init');
    },
    enable() {},
    disable() {},
    update() {
      calls.push('update');
      return update();
    },
  };
  const originalInit = layer.init;
  const attachNotice = installSlowLayerDemo({
    catalog: new Map([[LAYER_ID, layer]]),
    document,
    signal: controller.signal,
    defer(cleanup) {
      t.after(() => {
        controller.abort();
        cleanup();
        assert.equal(layer.init, originalInit);
        assert.equal(
          document.getElementById('healthscope-slow-layer-status'),
          null,
        );
      });
    },
  });
  attachNotice(dataManager);
  dataManager.register(layer);
  const notice = document.getElementById('healthscope-slow-layer-status');
  return { calls, controller, dataManager, notice };
}

test('requires both query flags and a loopback hostname', () => {
  for (const hostname of ['localhost', '127.0.0.1', '[::1]']) {
    assert.equal(slowLayerDemoRequested({ hostname, search: OPT_IN }), true);
  }
  for (const [hostname, search] of [
    ['localhost', '?healthscope=1'],
    ['localhost', '?healthscopeSlowLayer=1'],
    ['localhost', '?healthscope=1&healthscopeSlowLayer=0'],
    ['localhost.example', OPT_IN],
    ['192.168.1.1', OPT_IN],
  ]) {
    assert.equal(slowLayerDemoRequested({ hostname, search }), false);
  }
});

test('a catalog without the air-quality layer skips the old demo', (t) => {
  const defer = t.mock.fn();
  assert.equal(
    installSlowLayerDemo({ catalog: new Map(), document, defer }),
    undefined,
  );
  assert.equal(document.getElementById('healthscope-slow-layer-status'), null);
  assert.equal(defer.mock.callCount(), 0);
});

test('delays real initialization and reports success after the first update', async (t) => {
  let finishUpdate;
  const { calls, dataManager, notice } = install(
    t,
    () => new Promise((resolve) => (finishUpdate = resolve)),
  );
  assert.equal(notice.getAttribute('role'), 'status');
  assert.match(notice.textContent, /Simulation ready/);
  assert.deepEqual(calls, []);

  const enabling = dataManager.setEnabled(LAYER_ID, true, { origin: 'share' });
  await drain();
  assert.equal(notice.textContent, DELAYED);
  t.mock.timers.tick(44_999);
  await drain();
  assert.deepEqual(calls, []);
  assert.equal(dataManager.isEnabled(LAYER_ID), false);

  t.mock.timers.tick(1);
  await drain();
  assert.deepEqual(calls, ['init', 'update']);
  assert.match(notice.textContent, /Loading air quality data/);
  finishUpdate(true);
  assert.equal(await enabling, true);
  assert.equal(notice.textContent, 'Simulation: Air quality layer loaded.');
});

test('a cancelled enable clears the timer and skips the real layer calls', async (t) => {
  const { calls, dataManager, notice } = install(t);
  const enabling = dataManager.setEnabled(LAYER_ID, true, { origin: 'share' });
  await drain();
  assert.equal(notice.textContent, DELAYED);

  const disabling = dataManager.setEnabled(LAYER_ID, false, { origin: 'user' });
  assert.equal(await enabling, false);
  assert.equal(await disabling, true);
  t.mock.timers.tick(45_000);
  assert.deepEqual(calls, []);
  assert.equal(
    notice.textContent,
    'Simulation: Air quality layer loading cancelled.',
  );
});

test('shutting down the application cancels the delay', async (t) => {
  const { calls, controller, dataManager, notice } = install(t);
  const enabling = dataManager.setEnabled(LAYER_ID, true, { origin: 'share' });
  await drain();
  assert.equal(notice.textContent, DELAYED);

  controller.abort();
  assert.equal(await enabling, false);
  t.mock.timers.tick(45_000);
  assert.deepEqual(calls, []);
  assert.match(notice.textContent, /loading cancelled/);
});

test('reports failure when the layer cannot complete its first update', async (t) => {
  const { calls, dataManager, notice } = install(t, () => false);
  const warning = t.mock.method(console, 'warn', () => {});
  const enabling = dataManager.setEnabled(LAYER_ID, true, { origin: 'share' });
  await drain();
  t.mock.timers.tick(45_000);
  assert.equal(await enabling, false);
  assert.deepEqual(calls, ['init', 'update']);
  assert.equal(warning.mock.callCount(), 1);
  assert.equal(
    notice.textContent,
    'Simulation: Air quality layer failed to load.',
  );
});
