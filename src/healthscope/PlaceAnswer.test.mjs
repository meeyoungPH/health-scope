import '../testSupport/registerDom.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp, nextTick } from 'vue';
import { mapLayerPanelOutlet } from '../ui/mapLayerPanelOutlet.js';
import { useOmnibarStore } from '../ui/stores/omnibar.js';
import { applicationPinia } from '../ui/vueRuntime.js';
import PlaceAnswer from './PlaceAnswer.vue';
import { searchedAreaState, showSearchedArea } from './searchedAreaState.js';

const square = [
  [
    [
      [-82, 26],
      [-81, 26],
      [-81, 27],
      [-82, 27],
    ],
  ],
];
const lee = {
  name: 'Lee County',
  label: 'Lee County, Florida, United States',
  area: {
    kind: 'county',
    id: '12071',
    name: 'Lee County',
    country: 'United States of America',
    polygons: square,
  },
};
const line = (id, layer) => ({
  id,
  layer,
  group: 'resources',
  title: id,
  detail: [],
  source: 'A source',
});

const settle = async () => {
  await new Promise(setImmediate);
  await nextTick();
};

test('one line is on the map at a time, and layers turned on elsewhere stay', async (t) => {
  const calls = [];
  let refuse = false;
  const omnibar = useOmnibarStore(applicationPinia());
  omnibar.connect({
    setLayer(id, on) {
      if (refuse) return false;
      calls.push([id, on]);
      const keys = mapLayerPanelOutlet.layerKeys.filter((key) => key.id !== id);
      mapLayerPanelOutlet.layerKeys = on ? [...keys, { id }] : keys;
      return true;
    },
  });
  mapLayerPanelOutlet.layerKeys = [{ id: 'other' }];
  showSearchedArea(lee);
  const reads = [];
  const facts = {
    async read(area, { publish }) {
      reads.push(area.code);
      publish({
        lines: [line('hospitals', 'lib-a'), line('shelters', 'lib-b')],
        none: [{ group: 'events', text: 'wildfires' }],
        gaps: [{ group: 'resources', text: 'Beds: not reported by county.' }],
        failed: [{ group: 'events', text: 'river gauges' }],
        waiting: 0,
      });
    },
  };
  const host = document.body.appendChild(document.createElement('div'));
  const app = createApp(PlaceAnswer, { facts });
  app.mount(host);
  t.after(() => {
    app.unmount();
    host.remove();
    showSearchedArea(null);
    mapLayerPanelOutlet.layerKeys = [];
    omnibar.connect(null);
  });
  await settle();
  const row = (id) => host.querySelector(`[data-line="${id}"]`);
  row('hospitals').click();
  await settle();
  assert.equal(row('hospitals').getAttribute('aria-pressed'), 'true');
  assert.match(row('hospitals').textContent, /On map/);
  row('shelters').click();
  await settle();
  assert.deepEqual(calls, [
    ['lib-a', true],
    ['lib-a', false],
    ['lib-b', true],
  ]);
  row('shelters').click();
  await settle();
  assert.deepEqual(
    mapLayerPanelOutlet.layerKeys.map(({ id }) => id),
    ['other'],
  );

  refuse = true;
  row('hospitals').click();
  await settle();
  assert.match(
    host.querySelector('[role="alert"]').textContent,
    /could not be shown/,
  );

  // What is missing is said, and what failed can be asked for again.
  assert.match(host.textContent, /None listed: wildfires/);
  assert.match(host.textContent, /Beds: not reported by county/);
  assert.match(host.textContent, /Could not be read just now: river gauges/);
  host.querySelector('.hs-retry').click();
  await settle();
  assert.deepEqual(reads, ['12071', '12071']);
  assert.equal(searchedAreaState.countedArea, null);
});
