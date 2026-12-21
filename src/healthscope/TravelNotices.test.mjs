import '../testSupport/registerDom.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp, nextTick } from 'vue';
import TravelNotices from './TravelNotices.vue';
import { travelNoticesState as state } from './travelNoticesState.js';
const record = {
  id: 'fixture',
  title: 'Test notice',
  type: 'Test',
  level: 4,
  summary: 'Province-specific advice',
  destinationLabels: ['Ituri Province'],
  references: [],
  unmapped: ['Ituri Province'],
  mappingNote: 'List only: subnational scope',
  sourceDate: null,
  reviewDate: null,
  status: 'Currently listed by CDC',
  sourceUrl: 'https://wwwnc.cdc.gov/travel/notices/level4/fixture',
};
test('selected notice shows list-only information, Unknown dates and official source link', async (t) => {
  const root = document.createElement('div');
  document.body.append(root);
  const app = createApp(TravelNotices);
  app.mount(root);
  t.after(() => {
    app.unmount();
    root.remove();
    state.enabled = false;
    state.records = [];
    state.selection = null;
  });
  assert.equal(root.textContent, '');
  Object.assign(state, {
    enabled: true,
    records: [record],
    status: 'Current CDC listing retrieved',
    snapshot: { retrievedAt: '2026-12-08T10:00:00Z' },
    level: '',
    type: '',
    destination: '',
    includeUnlisted: false,
  });
  await nextTick();
  assert.equal(root.textContent, '');
  state.selection = { destination: 'Ituri', records: [record] };
  await nextTick();
  assert.match(root.textContent, /Unknown/);
  assert.match(root.textContent, /List only: subnational scope/);
  assert.equal(
    root.querySelector('a[href$="/fixture"]').getAttribute('rel'),
    'noopener noreferrer',
  );
  assert.equal(root.querySelector('#hs-travel-level'), null);
  assert.equal(root.querySelector('details').open, true);
  const focus = root.querySelector('details button');
  assert.equal(focus.disabled, true);
  assert.match(
    root.querySelector(`#${focus.getAttribute('aria-describedby')}`)
      .textContent,
    /No mapped destination/,
  );
  assert.equal(root.querySelector('a[href^="#"]'), null);
});

test('focus frames the selected destination and leaves external links independent', async (t) => {
  const root = document.createElement('div');
  document.body.append(root);
  const kenya = { west: 33, south: -5, east: 42, north: 5 };
  const cuba = { west: -85, south: 19, east: -74, north: 24 };
  const focusCalls = [];
  const app = createApp(TravelNotices, {
    focusExtent: (extent) => {
      focusCalls.push(extent);
      return true;
    },
  });
  app.mount(root);
  t.after(() => {
    app.unmount();
    root.remove();
    Object.assign(state, {
      enabled: false,
      records: [],
      destination: '',
      selection: null,
      eventView: null,
    });
  });
  const selected = {
    ...record,
    destinationLabels: ['Kenya', 'Cuba'],
    references: [
      { name: 'Kenya', bounds: kenya },
      { name: 'Cuba', bounds: cuba },
    ],
  };
  Object.assign(state, {
    enabled: true,
    eventView: { records: [selected], destination: 'Cuba' },
    selection: { records: [selected], destination: 'Cuba' },
  });
  await nextTick();
  root.querySelector('details button').click();
  assert.deepEqual(focusCalls, [cuba]);
  const source = root.querySelector('details a');
  source.addEventListener('click', (event) => event.preventDefault());
  source.click();
  assert.deepEqual(focusCalls, [cuba]);
});
