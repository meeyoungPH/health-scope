import '../testSupport/registerDom.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp, nextTick } from 'vue';
import FraRailDetails from './FraRailDetails.vue';
import { fraRailState as state } from './fraRailState.js';

test('reference details show source dates, unknowns, limitations and keyboard feature selection', async (t) => {
  const feature = {
    id: '10',
    properties: { YARDNAME: '<script>untrusted</script>', STCNTYFIPS: null },
  };
  state.lines = {
    enabled: true,
    status: 'Reference infrastructure in this view',
    snapshot: {
      sourceDate: '2026-10-19',
      retrievedAt: '2026-12-08T13:00:00Z',
      sourceUrl: 'https://services.arcgis.com/example',
      features: [feature],
    },
  };
  state.yards = { enabled: false, snapshot: null };
  state.selection = null;
  const host = document.body.appendChild(document.createElement('div'));
  const app = createApp(FraRailDetails);
  app.mount(host);
  t.after(() => {
    app.unmount();
    host.remove();
    state.lines = { enabled: false, snapshot: null };
    state.selection = null;
  });
  assert.match(host.textContent, /Source date: 2026-10-19/);
  assert.match(host.textContent, /not live operations/);
  assert.match(
    host.textContent,
    /every private industrial spur and siding is not established/,
  );
  const select = host.querySelector('select');
  select.value = '10';
  select.dispatchEvent(new Event('change', { bubbles: true }));
  await nextTick();
  assert.equal(state.selection.feature.id, '10');
  assert.match(host.textContent, /Unknown/);
  assert.equal(host.querySelector('script'), null);
  [...host.querySelectorAll('button')]
    .find((button) => button.textContent.includes('Clear rail selection'))
    .click();
  await nextTick();
  assert.equal(state.selection, null);
});
