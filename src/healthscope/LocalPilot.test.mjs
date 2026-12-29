import '../testSupport/registerDom.mjs';
import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { createPinia } from 'pinia';
import { createApp, nextTick } from 'vue';
import { LayerPresentation } from '../app/layerPresentation.js';
import { parseGeoJsonText } from '../data/geoFileImport.js';
import { LayerLifecycle } from '../data/lifecycle.js';
import { initGeoFileImport } from '../ui/geoFileImport.js';
import { useDisplayStore } from '../ui/stores/display.js';
import LayerPanelsView from '../ui/views/LayerPanelsView.vue';
import { fraRailState } from './fraRailState.js';
import { linkedFeaturesState } from './linkedFeaturesState.js';
import LocalPilot from './LocalPilot.vue';
import { mountLocalPilot } from './localPilot.js';
import { mapLocations } from './countryContext.js';
import { mapLayerPanelOutlet } from '../ui/mapLayerPanelOutlet.js';
import { stateBoundariesState } from './stateBoundariesState.js';
import { travelNoticesState } from './travelNoticesState.js';
import { showSearchedArea } from './searchedAreaState.js';

const wahis = {
  key: 'WAHIS:10',
  source: 'WAHIS',
  eventId: '10',
  title: 'Rabies',
  status: 'On-going',
  countryLabels: ['Canada'],
  sourceLink: 'https://wahis.woah.org/#/report-info?reportId=10',
  submissionRaw: new Date().toISOString().slice(0, 10),
};
const stable = {
  ...wahis,
  key: 'WAHIS:11',
  status: 'Stable',
  title: 'Screwworm infestation',
};
const historical = {
  ...wahis,
  key: 'WAHIS:12',
  status: 'Resolved',
  historical: true,
};
const gdacs = {
  key: 'GDACS:WF:20',
  source: 'GDACS',
  eventId: '20',
  title: 'Wildfire',
  status: 'Current status unconfirmed',
  countryLabels: [],
  observations: [
    {
      episodeId: '2',
      sourceCurrentFlag: false,
      sourceLink: 'https://unofficial.example/report',
    },
  ],
};

const $ = (selector) => document.querySelector(selector);
const button = (label) =>
  [...document.querySelectorAll('button')].find(
    (item) => item.textContent.trim() === label,
  );
// Sources are switched in Layers, through the rows this outlet describes.
const source = (id) =>
  mapLayerPanelOutlet.eventSources.find((item) => item.id === id);
const eventRow = (key) => $('[data-event-key="' + key + '"]');
const settle = async () => {
  await new Promise(setImmediate);
  await nextTick();
};

// Each test starts in a browser that has not been here before.
beforeEach(() => {
  globalThis.localStorage?.clear();
  showSearchedArea(null);
});

// Its label is followed by the number of layers that are on, and an icon.
const layersButton = () =>
  [...document.querySelectorAll('.hs-sheet button')].find(
    (item) =>
      item.textContent.trim().startsWith('Infrastructure and map layers') &&
      item.closest('.hs-sheet').style.display !== 'none',
  );

/** Open the layers, events and details behind the first view. */
async function lookAround() {
  layersButton().click();
  await settle();
  button('All map layers').click();
  await settle();
}

const shown = (selector) =>
  Boolean($(selector)) && $(selector).style.display !== 'none';
const openView = async (id) => {
  $(`[data-view="${id}"]`).click();
  await settle();
};
const text = (selector) => $(selector).textContent.replace(/\s+/g, ' ');
/** The steps over the answer that is open. */
const trail = () =>
  [...document.querySelectorAll('.hs-answer .hs-trail button')].map((item) =>
    item.textContent.trim(),
  );
const until = async (ready) => {
  for (let turn = 0; turn < 60 && !ready(); turn++)
    await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(ready());
  await settle();
};

async function change(index, value) {
  const field = document.querySelectorAll('.hs-filters select')[index];
  field.value = value;
  field.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
}

function mount(
  t,
  mapContext,
  records = [wahis, stable, historical, gdacs],
  wahisSource = {},
  liveGdacs = () => new Response('{}', { status: 503 }),
  wahisStatus = () => new Response('{}', { status: 404 }),
) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options });
    if (url === '/api/healthscope/gdacs') return liveGdacs();
    if (url === '/api/healthscope/wahis-status') return wahisStatus();
    return new Response(
      JSON.stringify({
        scope: 'local-healthscope-pilot',
        schema: 2,
        snapshotDate: '2026-12-04',
        sources: {
          WAHIS: { attribution: 'WAHIS', ...wahisSource },
          GDACS: { attribution: 'GDACS' },
        },
        records,
      }),
    );
  });
  const host = document.body.appendChild(document.createElement('div'));
  const app = createApp(LocalPilot, { mapContext });
  app.mount(host);
  function unmount() {
    if (host.isConnected) {
      app.unmount();
      host.remove();
    }
  }
  t.after(unmount);
  return { requests, unmount };
}

test('a new WAHIS import reloads the snapshot, and a held file is explained', async (t) => {
  const { requests } = mount(
    t,
    { render() {} },
    [wahis, gdacs],
    { exportDate: '2099-12-15' },
    undefined,
    () =>
      new Response(
        JSON.stringify({
          state: 'held',
          exportDate: '2099-12-17',
          heldFile: 'infur_20991218.xlsx',
          reason: 'Too few rows',
        }),
      ),
  );
  await settle();
  assert.equal(
    requests.filter(({ url }) => url === '/api/healthscope/local-pilot').length,
    2,
  );
  assert.match(
    $('.hs-results').textContent,
    /infur_20991218\.xlsx\) did not pass HealthScope's checks: Too few rows/,
  );
});

test('search result blur leaves the dashboard in place through a pointer click', async (t) => {
  const omnibar = document.body.appendChild(document.createElement('section'));
  omnibar.id = 'gev-omnibar';
  const input = omnibar.appendChild(document.createElement('input'));
  let height = 160;
  omnibar.getBoundingClientRect = () => ({ height });
  let resize;
  let frame;
  const disconnect = t.mock.fn();
  t.mock.method(globalThis, 'ResizeObserver', function (callback) {
    resize = callback;
    return { observe() {}, disconnect };
  });
  t.mock.method(globalThis, 'requestAnimationFrame', (callback) => {
    frame = callback;
    return 1;
  });
  t.mock.method(globalThis, 'cancelAnimationFrame', () => (frame = null));
  t.mock.method(globalThis, 'fetch', async () => new Response('{}'));
  let listener;
  mountLocalPilot(
    {
      subscribe(callback) {
        listener = callback;
        return () => (listener = null);
      },
    },
    new Promise(() => {}),
  );
  const destroy = () => listener?.({ status: 'destroying' });
  t.after(() => {
    destroy();
    omnibar.remove();
  });
  const pointer = (target, type) =>
    target.dispatchEvent(
      new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 1 }),
    );
  const clearance = () =>
    document.body.style.getPropertyValue('--hs-search-height');

  resize();
  input.focus();
  const toggle = button('Hide dashboard');
  pointer(toggle, 'pointerdown');
  toggle.focus();
  height = 44;
  resize();
  assert.equal(frame, null, 'input blur does not release the pointer hold');
  assert.equal(clearance(), '160px');
  pointer(window, 'pointerup');
  assert.equal(clearance(), '160px', 'clearance is held for click dispatch');
  toggle.click();
  frame();
  assert.equal(clearance(), '44px');
  await nextTick();
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');

  input.focus();
  pointer(toggle, 'pointerdown');
  pointer(window, 'pointercancel');
  assert.equal(typeof frame, 'function');
  destroy();
  assert.equal(frame, null);
  assert.equal(clearance(), '');
  // The dashboard's own, and the one that keeps the search field in place.
  assert.equal(disconnect.mock.callCount(), 2);
});

test('dashboard sends all filtered rows to the globe and requests only the read-only snapshot and live GDACS events', async (t) => {
  const render = [];
  const { requests } = mount(t, {
    async setRecords(records) {
      render.push(records.map(({ key }) => key));
      return {
        byEvent: new Map(),
        pointEvents: 0,
        boundaryEvents: records.filter(({ source }) => source === 'WAHIS')
          .length,
      };
    },
  });
  await settle();
  await lookAround();
  assert.deepEqual(
    requests
      .map(({ url }) => String(url))
      // The first view also reads weather alerts, from their own source.
      .filter((url) => !url.includes('NWS_Watches_Warnings'))
      // And the infrastructure sheet, passed on the way, reads what works now.
      .filter((url) => !/shortages|\/api\/library\/data\/|FEMA\/DRC/.test(url)),
    [
      '/api/healthscope/local-pilot',
      '/api/healthscope/gdacs',
      '/api/healthscope/wahis-status',
    ],
  );
  const snapshot = requests.find(
    ({ url }) => url === '/api/healthscope/local-pilot',
  );
  assert.equal(snapshot.options.headers['X-HealthScope-Local-Pilot'], '1');
  assert.deepEqual(render.at(-1), [wahis.key, stable.key, gdacs.key]);
  assert.equal($('.hs-account'), null);
  assert.equal(eventRow(historical.key), null);
  assert.match($('.hs-results').textContent, /3 event records/);

  source('GDACS').toggle();
  await settle();
  assert.deepEqual(render.at(-1), [wahis.key, stable.key]);
  await change(0, 'Screwworm infestation');
  assert.deepEqual(render.at(-1), [stable.key]);
  await change(1, 'On-going');
  assert.deepEqual(render.at(-1), []);
  await change(0, '');
  await change(1, '');
  $('.hs-history-filter input').click();
  await settle();
  assert.match(eventRow(historical.key).textContent, /Resolved.*Historical/);
  assert.deepEqual(render.at(-1), [wahis.key, stable.key, historical.key]);

  source('WAHIS').toggle();
  await settle();
  assert.deepEqual(render.at(-1), []);
  assert.match($('.healthscope').textContent, /Select a source layer/);
});

test('live GDACS events replace the snapshot ones and refresh without disturbing the reader', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const live = (retrievedAt, records, extra) =>
    new Response(
      JSON.stringify({
        source: { live: true, retrievedAt },
        records,
        ...extra,
      }),
    );
  const flood = {
    ...gdacs,
    key: 'GDACS:FL:30',
    title: 'Flood',
    sourceEventAlertScore: 2,
  };
  let answer = () => live('2026-12-22T12:00:00.000Z', [flood]);
  const render = [];
  const { requests, unmount } = mount(
    t,
    {
      async setRecords(records) {
        render.push(records.map(({ key }) => key));
        return { byEvent: new Map(), pointEvents: 0, boundaryEvents: 0 };
      },
    },
    [wahis, gdacs],
    {},
    () => answer(),
  );
  await settle();
  await settle();
  assert.equal(eventRow(gdacs.key), null);
  assert.ok(eventRow(flood.key));
  assert.ok(eventRow(wahis.key));
  assert.equal(
    source('GDACS').lastUpdate,
    Date.parse('2026-12-22T12:00:00.000Z'),
  );
  assert.equal(source('GDACS').error, null);

  const tick = async () => {
    t.mock.timers.tick(5 * 60_000);
    await settle();
    await settle();
  };
  eventRow(flood.key).click();
  await settle();
  const drawn = render.length;
  answer = () => live('2026-12-22T12:15:00.000Z', [flood]);
  await tick();
  assert.equal(render.length, drawn, 'unchanged events are not redrawn');
  assert.match($('.hs-details').textContent, /Flood/);
  assert.match($('.healthscope').textContent, /updated\s+2026-12-22 12:15:00/);

  answer = () => new Response('{}', { status: 503 });
  await tick();
  assert.match(source('GDACS').error, /refresh failed/);
  assert.equal(source('WAHIS').error, null);
  assert.match($('.hs-results').textContent, /GDACS refresh failed/);
  assert.ok(eventRow(flood.key), 'a failed refresh keeps the events');

  answer = () => live('2026-12-22T12:30:00.000Z', [], { stale: true });
  await tick();
  assert.equal(eventRow(flood.key), null);
  assert.match(source('GDACS').error, /refresh failed/);

  unmount();
  const asked = requests.length;
  await tick();
  assert.equal(requests.length, asked, 'the timer stops with the dashboard');
});

test('GDACS cutoff agrees across the layer count, Events list, and records sent to the globe', async (t) => {
  const hidden = { ...gdacs, key: 'GDACS:WF:21', sourceEventAlertScore: 1 };
  const retained = {
    ...gdacs,
    key: 'GDACS:WF:22',
    sourceEventAlertScore: 1.01,
  };
  let mapRows;
  mount(
    t,
    {
      async setRecords(records) {
        mapRows = records;
        return { byEvent: new Map(), pointEvents: 0, boundaryEvents: 0 };
      },
    },
    [wahis, gdacs, hidden, retained],
  );
  await settle();
  assert.deepEqual(
    mapRows.map(({ key }) => key),
    [wahis.key, gdacs.key, retained.key],
  );
  assert.equal(source('GDACS').count, 2);
  assert.match($('.hs-results').textContent, /3 event records/);
  assert.equal(eventRow(hidden.key), null);
  assert.match(eventRow(gdacs.key).textContent, /Score unknown/);
  assert.match(eventRow(retained.key).textContent, /Score 1\.01/);
  eventRow(gdacs.key).click();
  await settle();
  assert.match(
    $('.hs-details').textContent,
    /Event alert score\s*Score unknown/,
  );
});

test('desktop navigation keeps the map key before results and returns to event filters by keyboard', async (t) => {
  mount(t);
  await settle();
  const events = $('#hs-tab-events');
  const layers = $('#hs-tab-layers');
  const details = $('#hs-tab-details');
  assert.equal(events.getAttribute('aria-selected'), 'true');
  assert.equal(events.tabIndex, 0);
  assert.equal(layers.tabIndex, -1);
  assert.equal($('#hs-panel-layers').style.display, 'none');
  assert.notEqual($('#hs-panel-events').style.display, 'none');
  const key = $('.hs-map-guide');
  assert.equal(key.querySelector('summary').textContent, 'Map key');
  assert.ok(
    key.compareDocumentPosition(eventRow(wahis.key)) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  );
  key.open = true;
  assert.match(key.textContent, /Nothing is on the map yet/);
  assert.equal(key.querySelector('.hs-topic-glyph'), null);

  events.focus();
  events.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }),
  );
  await nextTick();
  assert.equal(document.activeElement, layers);
  assert.equal(layers.getAttribute('aria-selected'), 'true');
  assert.equal($('#hs-panel-events').style.display, 'none');

  layers.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'End', bubbles: true }),
  );
  await nextTick();
  assert.equal(document.activeElement, details);
  assert.match($('#hs-panel-details').textContent, /Nothing is selected yet/);
  details.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }),
  );
  await nextTick();
  assert.equal(document.activeElement, events);
  assert.notEqual($('#hs-panel-events').style.display, 'none');
});

test('clearing event filters preserves source choices, and source totals follow only the historical filter', async (t) => {
  const rendered = [];
  mount(t, {
    async setRecords(records) {
      rendered.push(records.map(({ key }) => key));
      return { byEvent: new Map(), pointEvents: 0, boundaryEvents: 0 };
    },
  });
  await settle();
  await lookAround();
  const sourceTotals = () =>
    mapLayerPanelOutlet.eventSources.map(({ count }) => count);
  assert.match(
    $('.hs-coverage').textContent.replace(/\s+/g, ' '),
    /Source totals in Layers include resolved or ended events only when Include historical is on/,
  );
  assert.deepEqual(sourceTotals(), [2, 1]);
  assert.equal(button('Clear event filters'), undefined);
  // Both sources report when their data was retrieved, not "never".
  assert.deepEqual(
    mapLayerPanelOutlet.eventSources.map(({ lastUpdate }) => lastUpdate),
    [Date.parse('2026-12-04'), Date.parse('2026-12-04')],
  );
  source('GDACS').toggle();
  $('.hs-history-filter input').click();
  await settle();
  await change(0, 'Rabies');
  await change(1, 'Resolved');
  await change(3, 'Canada');
  const search = $('.hs-search input[type="search"]');
  search.value = 'irrelevant';
  search.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
  assert.deepEqual(rendered.at(-1), []);
  assert.match($('.hs-results').textContent, /0 event records/);
  assert.deepEqual(sourceTotals(), [3, 1]);

  const toggle = $('[aria-controls="hs-event-filters"]');
  assert.equal(toggle.textContent.replace(/\s+/g, ' ').trim(), 'Filters (4)');
  const active = () =>
    [...document.querySelectorAll('.hs-active-filters button')].map((node) =>
      node.textContent.replace(/\s+/g, ' ').trim(),
    );
  assert.deepEqual(active(), [
    'Remove filter: Rabies ×',
    'Remove filter: Resolved ×',
    'Remove filter: Canada ×',
    'Remove filter: Historical included ×',
  ]);
  $('.hs-active-filters button').click();
  await settle();
  assert.equal(active().length, 3);
  assert.equal(document.activeElement, toggle);

  const reset = button('Clear event filters');
  reset.focus();
  reset.click();
  await settle();
  assert.equal(document.activeElement, toggle);
  assert.equal(button('Clear event filters'), undefined);
  assert.deepEqual(active(), []);
  assert.equal(search.value, '');
  assert.deepEqual(
    [...document.querySelectorAll('.hs-filters select')].map(
      (field) => field.value,
    ),
    ['', '', '', ''],
  );
  assert.equal($('.hs-history-filter input').checked, false);
  assert.equal(source('GDACS').enabled, false);
  assert.deepEqual(rendered.at(-1), [wahis.key, stable.key]);
  assert.deepEqual(sourceTotals(), [2, 1]);
});

test('State boundary mode changes the map key and keeps the event list and focus references', async (t) => {
  mount(t, {
    async setRecords() {
      return {
        byEvent: new Map([
          [wahis.key, [{ kind: 'point' }]],
          [gdacs.key, [{ kind: 'boundary' }]],
        ]),
        pointEvents: 1,
        boundaryEvents: 2,
      };
    },
  });
  const previous = { ...stateBoundariesState };
  t.after(() => Object.assign(stateBoundariesState, previous));
  await settle();
  assert.match($('.hs-map-guide').textContent, /WAHIS outbreak points/);
  assert.match($('.hs-map-guide').textContent, /GDACS reference boundary/);
  assert.match($('.hs-map-guide').textContent, /reported jurisdictions/);
  assert.equal(
    document.querySelectorAll('.hs-key-topics li').length,
    1,
    'only the symbol on the map is explained',
  );
  assert.doesNotMatch($('.hs-map-guide').textContent, /CDC destination flag/);
  assert.doesNotMatch($('.hs-map-guide').textContent, /State Department/);
  stateBoundariesState.enabled = true;
  await settle();
  const key = $('.hs-map-guide').textContent.replace(/\s+/g, ' ');
  assert.match(key, /International Boundary \(Rank 1\)/);
  assert.match(key, /Other Line of International Separation \(Rank 2\)/);
  assert.match(key, /Special Line \(Rank 3\)/);
  assert.match(key, /World Polygons 11\.4 beta/);
  assert.doesNotMatch(key, /GDACS reference boundary/);
  assert.match(
    $('.healthscope').textContent.replace(/\s+/g, ' '),
    /2 with jurisdiction references/,
  );
  assert.match(
    $('.healthscope').textContent.replace(/\s+/g, ' '),
    /Source points and Focus map remain available/,
  );
  assert.ok(eventRow(wahis.key));
  stateBoundariesState.enabled = false;
  await settle();
  assert.match($('.hs-map-guide').textContent, /GDACS reference boundary/);
});

test('unknown location is selectable and detail access leaves workflow forms absent', async (t) => {
  mount(t);
  await settle();
  assert.match(
    document.querySelectorAll('.hs-filters select')[3].textContent,
    /Unknown location \(1\)/,
  );
  await change(3, 'unknown');
  assert.ok(eventRow(gdacs.key));
  assert.equal(eventRow(wahis.key), null);
  eventRow(gdacs.key).click();
  await settle();
  assert.equal(document.activeElement, $('.hs-details'));
  assert.match($('.hs-details').textContent, /GDACS lifecycle is unconfirmed/);
  assert.equal($('.hs-details a'), null);
  assert.equal($('.hs-workflow'), null);
  button('Clear selection').click();
  await settle();
  assert.equal(document.activeElement, eventRow(gdacs.key));
});

test('a symbol opens its threat, and one that stands for several lists them', async (t) => {
  const choose = {
    ...gdacs,
    key: 'GDACS:EQ:21',
    eventId: '21',
    title: 'Earthquake',
    sourcePoints: [{ longitude: 1, latitude: 2 }],
  };
  let interact;
  const selections = [];
  const { unmount } = mount(
    t,
    {
      async setRecords(records) {
        return {
          byEvent: new Map(
            records.map(({ key }) => [key, [{ kind: 'point' }]]),
          ),
          pointEvents: records.length,
          boundaryEvents: 0,
        };
      },
      subscribeInteractions(listener) {
        interact = listener;
        return () => {
          interact = null;
        };
      },
      setSelection(key) {
        selections.push(key);
      },
    },
    [wahis, gdacs, choose],
  );
  await settle();
  const first = { key: gdacs.key, index: 0 };
  const second = { key: choose.key, index: 0 };
  interact({ type: 'hover', marker: first, x: 100, y: 100 });
  await settle();
  assert.equal($('.hs-marker-preview'), null); // Shared bridge owns the interactive preview.
  // A symbol for two threats lists the two, and nothing else.
  interact({ type: 'activate', choices: [first, second] });
  await settle();
  assert.equal(document.activeElement.id, 'hs-threats-title');
  assert.equal($('#hs-threats-title').textContent, '2 threats here');
  const listed = () => [...document.querySelectorAll('[data-threat]')];
  assert.equal(listed().length, 2);
  $(`[data-threat="${choose.key}"]`).click();
  await settle();
  assert.match($('#hs-answer-title').textContent, /^Earthquake/);
  assert.ok(shown('.hs-answer'));
  $('.hs-answer .hs-back').click();
  await settle();
  assert.equal($('#hs-threats-title').textContent, '2 threats here');
  $('.hs-threats .hs-back').click();
  await settle();
  assert.equal($('#hs-threats-title').textContent, 'World');

  // The full record is one press from the threat, and one back.
  interact({ type: 'activate', choices: [second] });
  await settle();
  assert.match($('#hs-answer-title').textContent, /^Earthquake/);
  button('See the full source record').click();
  await settle();
  assert.ok(document.activeElement.classList.contains('hs-details'));
  assert.match(
    $('.hs-details').textContent,
    /Earthquake.*GDACS uses centroids/s,
  );
  assert.equal(eventRow(choose.key).getAttribute('aria-pressed'), 'true');
  assert.equal(selections.at(-1), choose.key);
  eventRow(gdacs.key).click();
  await settle();
  assert.equal(selections.at(-1), gdacs.key);
  $('#healthscope-dashboard .hs-back').click();
  await settle();
  assert.match($('#hs-answer-title').textContent, /^Earthquake/);

  // A symbol of a source that is off opens nothing.
  $('.hs-answer .hs-back').click();
  await settle();
  source('GDACS').toggle();
  await settle();
  interact({ type: 'activate', choices: [first, second] });
  await settle();
  assert.ok(shown('.hs-threats'));
  assert.equal($('#hs-threats-title').textContent, 'World');
  assert.equal(selections.at(-1), null);
  unmount();
  assert.equal(interact, null);
});

test('CDC, FRA, and linked features each open one answer with its source', async (t) => {
  const feature = { id: '10', properties: { SUBDIV: 'Fixture rail' } };
  const snapshot = {
    sourceUrl: 'https://services.arcgis.com/example',
    features: [feature],
  };
  const notice = {
    id: 'fixture',
    title: 'Fixture CDC notice',
    type: 'Fixture',
    level: 2,
    status: 'Currently listed by CDC',
    destinationLabels: ['Canada'],
    references: [],
    unmapped: [],
    sourceUrl: 'https://wwwnc.cdc.gov/travel/notices/level2/fixture',
  };
  const previousRail = { ...fraRailState };
  const previousTravel = { ...travelNoticesState };
  const previousLinked = { ...linkedFeaturesState };
  t.after(() => {
    Object.assign(fraRailState, previousRail);
    Object.assign(travelNoticesState, previousTravel);
    Object.assign(linkedFeaturesState, previousLinked);
  });
  Object.assign(fraRailState, {
    lines: { enabled: true, status: 'Available', snapshot },
  });
  Object.assign(travelNoticesState, { enabled: true, records: [notice] });
  mount(t);
  await settle();
  fraRailState.selection = {
    kind: 'lines',
    name: 'FRA rail lines',
    feature,
    snapshot,
  };
  await settle();
  const item = () => $('.hs-item');
  assert.ok(document.activeElement.classList.contains('hs-fra-selected'));
  assert.match(item().textContent, /Fixture rail/);
  assert.ok(
    item().querySelector('a[href="https://services.arcgis.com/example"]'),
  );
  // A refresh of the same line leaves the reader where they are.
  document.activeElement.blur();
  const refreshed = { ...snapshot, retrievedAt: '2026-12-08T14:00:00Z' };
  fraRailState.selection = { ...fraRailState.selection, snapshot: refreshed };
  await settle();
  assert.equal(document.activeElement.tagName, 'BODY');

  // A travel flag opens its notice, the highest level first.
  const worse = { ...notice, id: 'worse', title: 'Worse notice', level: 3 };
  travelNoticesState.records = [notice, worse];
  travelNoticesState.selection = {
    destination: 'Canada',
    iso: 'CAN',
    records: [notice, worse],
  };
  await settle();
  assert.equal(item(), null);
  assert.equal(document.activeElement.id, 'hs-answer-title');
  assert.equal($('#hs-answer-title').textContent, 'Worse notice');
  assert.ok($('.hs-answer a[href$="/fixture"]'));
  assert.equal(button('See the full source record'), undefined);

  linkedFeaturesState.selected = {
    title: 'Fixture map feature',
    source: 'Fixture provenance',
  };
  linkedFeaturesState.revision++;
  await settle();
  assert.equal(document.activeElement.id, 'hs-item-title');
  assert.match(item().textContent, /Fixture map feature.*Fixture provenance/s);
  // One step back is the notice it was opened over.
  item().querySelector('.hs-back').click();
  await settle();
  assert.equal(item(), null);
  assert.ok(shown('.hs-answer'));
  assert.equal($('#hs-answer-title').textContent, 'Worse notice');
});

test('travel notices share Events filters and map visibility without using event points', async (t) => {
  const previous = { ...travelNoticesState };
  t.after(() => Object.assign(travelNoticesState, previous));
  const current = {
    id: 'dengue',
    title: 'Dengue in Cuba',
    type: 'Dengue',
    level: 2,
    status: 'Currently listed by CDC',
    destinationLabels: ['Cuba', 'Canada'],
    references: [
      { name: 'Cuba', bounds: { west: -85, south: 19, east: -74, north: 24 } },
      {
        name: 'Canada',
        bounds: { west: -125, south: 49, east: -63, north: 70 },
      },
    ],
  };
  const unlisted = {
    ...current,
    id: 'measles',
    title: 'Global Measles',
    type: 'Measles',
    level: 1,
    status: 'No longer listed by CDC',
    destinationLabels: ['Global / location unspecified'],
    references: [],
  };
  const render = [];
  Object.assign(travelNoticesState, {
    enabled: false,
    records: [current, unlisted],
  });
  mount(t, {
    async setRecords(records) {
      render.push(records.map(({ key }) => key));
      return { byEvent: new Map(), pointEvents: 0, boundaryEvents: 0 };
    },
  });
  await settle();
  await lookAround();
  assert.equal(eventRow('CDC:dengue'), null);
  assert.equal($('#hs-travel-level'), null);
  travelNoticesState.enabled = true;
  await settle();
  assert.ok(eventRow('CDC:dengue'));
  assert.equal(eventRow('CDC:measles'), null);
  assert.match($('.hs-results').textContent, /4 event records/);
  assert.deepEqual(travelNoticesState.eventView.records, [current]);
  assert.deepEqual(render.at(-1), [wahis.key, stable.key, gdacs.key]);

  await change(2, 'weather');
  assert.equal(eventRow('CDC:dengue'), null);
  assert.deepEqual(travelNoticesState.eventView.records, []);
  assert.deepEqual(render.at(-1), [gdacs.key]);
  await change(2, '');
  await change(3, 'Cuba');
  assert.equal(travelNoticesState.eventView.destination, 'Cuba');
  assert.deepEqual(travelNoticesState.eventView.records, [current]);
  await change(4, '4');
  assert.deepEqual(travelNoticesState.eventView.records, []);
  assert.equal(eventRow('CDC:dengue'), null);

  button('Clear event filters').click();
  document.querySelectorAll('.hs-history-filter input')[1].click();
  await settle();
  await change(1, 'No longer listed by CDC');
  assert.deepEqual(travelNoticesState.eventView.records, [unlisted]);
  assert.ok(eventRow('CDC:measles'));
  assert.equal(eventRow('CDC:dengue'), null);
  assert.match($('.hs-results').textContent, /1 event record/);
  assert.match($('.hs-results').textContent, /0 on map · 1 list only/);
  assert.match(
    $('.hs-coverage').textContent,
    /0 with destination flags.*1 list only/s,
  );
});

test('WAHIS detail selects outbreak IDs and uncertain activity maps as unconfirmed', async (t) => {
  const coordinates = { latitude: 21, longitude: 36 };
  const record = {
    ...wahis,
    status: 'Unknown',
    sourcePoints: [
      { outbreakId: '111', activityState: 'historical', ...coordinates },
      {
        outbreakId: '222',
        activityState: 'uncertain',
        approximateLocation: true,
        ...coordinates,
      },
      { outbreakId: '333', activityState: 'active', ...coordinates },
    ],
  };
  let mapped;
  let interact;
  const focus = t.mock.fn(() => true);
  mount(
    t,
    {
      focus,
      subscribeInteractions(listener) {
        interact = listener;
        return () => {};
      },
      async setRecords(records, options) {
        mapped = mapLocations(records, null, null, options);
        return mapped;
      },
    },
    [record],
  );
  await settle();
  assert.equal(mapped.wahisOutbreakPoints, 2);
  const active = mapped.points[1];
  eventRow(wahis.key).click();
  await settle();
  const selector = '.hs-details select';
  assert.equal($(selector).value, '222');
  assert.match($('.hs-details').textContent, /WAHIS event ID/);
  assert.doesNotMatch($(selector).textContent, /111/);
  $(selector).value = '222';
  $(selector).dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  assert.match(
    $('.hs-details').textContent,
    /Approximate location reported by WAHIS/,
  );
  assert.match($('.hs-details').textContent, /does not\s+confirm that it is/);
  assert.ok(button('Focus map'));
  $('.hs-history-filter input').click();
  await settle();
  assert.equal($(selector).value, '222');
  assert.equal(mapped.wahisOutbreakPoints, 3);
  assert.deepEqual(
    mapped.points.map(({ outbreakId }) => outbreakId),
    ['111', '222', '333'],
  );
  assert.equal(mapped.points[2].id, active.id);
  // The outbreak pressed on the map is the one its full record starts with.
  interact({ type: 'activate', choices: [mapped.points[0]] });
  await settle();
  assert.match($('#hs-answer-title').textContent, /^Rabies/);
  button('See the full source record').click();
  await settle();
  assert.equal($(selector).value, '111');
  assert.ok(button('Focus map'));
});

test('WAHIS details display plain-text coverage warnings and date source status evidence', async (t) => {
  const warning =
    '<img src="invalid"> A newer report makes this status uncertain.';
  mount(
    t,
    undefined,
    [
      {
        ...wahis,
        status: 'Unknown',
        sourceCoverage: {
          statusObservedAt: '2026-12-08T19:24:03Z',
          warnings: [null, warning, ' ', warning],
        },
      },
      stable,
      gdacs,
    ],
    { baselineStatusExportDate: '2026-12-04' },
  );
  await settle();
  eventRow(wahis.key).click();
  await settle();
  assert.match(
    $('.hs-details').textContent,
    /Source status as of\s*2026-12-08 19:24:03 UTC/,
  );
  const items = document.querySelectorAll(
    '[aria-label="WAHIS coverage warnings"] li',
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].textContent, warning);
  assert.equal(items[0].querySelector('img'), null);
  eventRow(stable.key).click();
  await settle();
  assert.match(
    $('.hs-details').textContent,
    /Source status as of\s*2026-12-04 \(baseline export\)/,
  );
  assert.equal($('[aria-label="WAHIS coverage warnings"]'), null);
});

test('HealthScope moves the live layer controls and keeps their state across collapse and return to the rail', async (t) => {
  const viewport = new EventTarget();
  viewport.matches = true;
  t.mock.method(window, 'matchMedia', () => viewport);
  const layerHost = document.body.appendChild(document.createElement('div'));
  const layerApp = createApp(LayerPanelsView).use(createPinia());
  layerApp.mount(layerHost);
  const list = $('#data-panel #data-toggles');
  const search = $('#data-panel #layer-finder-search-btn');
  const dataManager = new LayerLifecycle({});
  for (const [id, name, source] of [
    ['flights', 'Live Flights', 'OpenSky'],
    ['earthquakes', 'Earthquakes', 'USGS'],
  ]) {
    dataManager.register({
      id,
      name,
      source,
      init() {},
      enable() {},
      disable() {},
      update() {
        return true;
      },
      getStats() {
        return { count: 1, lastUpdate: Date.now() };
      },
      updateInterval: -1,
    });
  }
  const presentation = new LayerPresentation(dataManager, {
    requestRender() {},
    invalidateDetection() {},
  });
  presentation.mount(list);
  t.after(async () => {
    presentation.destroy();
    await dataManager.destroyAll();
    layerApp.unmount();
    layerHost.remove();
  });

  const { unmount } = mount(t);
  await settle();
  const panel = $('#hs-map-layer-content');
  assert.equal(panel.querySelector('#data-toggles'), list);
  assert.equal($('.hs-map-layer-actions #layer-finder-search-btn'), search);
  assert.equal(document.querySelectorAll('#data-toggles').length, 1);
  assert.deepEqual(
    [...panel.querySelectorAll('.data-layer-group-heading')].map(
      (heading) => heading.dataset.groupLabel,
    ),
    [
      'Outbreaks & disasters',
      'Hazards & other events',
      'Observations & activity',
    ],
  );
  assert.ok(fixturesRow('WAHIS'));
  assert.ok(fixturesRow('GDACS'));
  const nameOf = (id) =>
    fixturesRow(id).querySelector('.data-name').textContent.trim();
  assert.equal(nameOf('WAHIS'), 'Animal disease outbreaks (WAHIS)');
  assert.equal(nameOf('earthquakes'), 'Earthquakes, last 24 hours');
  button('Layers').click();
  await settle();
  const tucked = (id) => fixturesRow(id).classList.contains('is-filtered');
  const observations = panel.querySelectorAll('.data-layer-group-heading')[2];
  const frames = () => new Promise((resolve) => setTimeout(resolve, 40));
  await frames();
  assert.equal(tucked('WAHIS'), false, 'a group with a layer on starts open');
  assert.equal(tucked('earthquakes'), true);
  assert.equal(tucked('flights'), true);
  // A group with nothing on starts folded; its heading counts what is inside.
  const fold = observations.querySelector('button');
  assert.match(fold.textContent, /Observations & activity.*1 layer$/);
  assert.equal(fold.getAttribute('aria-expanded'), 'false');
  fold.click();
  await settle();
  await frames();
  const more = $('.data-layer-group-more');
  assert.equal(more.textContent.trim(), 'Show 1 more');
  more.click();
  await settle();
  await frames();
  assert.equal(tucked('flights'), false);
  assert.equal(more.getAttribute('aria-expanded'), 'true');
  more.click();
  await settle();
  await frames();
  assert.equal(tucked('flights'), true);
  fold.click();
  await settle();
  await frames();
  assert.equal(more.isConnected, false);
  fold.click();
  await settle();
  await frames();
  assert.equal($('#hs-panel-layers').style.display, '');
  button('Events').click();
  await nextTick();
  assert.equal($('#hs-panel-layers').style.display, 'none');
  assert.equal(panel.querySelector('#data-toggles'), list);
  viewport.matches = false;
  viewport.dispatchEvent(
    Object.assign(new Event('change'), { matches: false }),
  );
  await nextTick();
  const disclosure = $('#hs-map-layer-toggle');
  assert.equal($('[role="tablist"]'), null);
  assert.equal(disclosure.getAttribute('aria-expanded'), 'false');
  assert.equal(panel.style.display, 'none');

  disclosure.focus();
  disclosure.click();
  await settle();
  assert.equal(document.activeElement, disclosure);
  assert.equal(disclosure.getAttribute('aria-expanded'), 'true');
  const flight = fixturesRow('flights');
  const earthquake = fixturesRow('earthquakes');
  const flightToggle = flight.querySelector('button.data-toggle-btn');
  assert.match(earthquake.textContent, /USGS/);
  assert.equal(flightToggle.textContent, 'OFF');
  flightToggle.focus();
  flightToggle.click();
  await settle();
  assert.equal(dataManager.isEnabled('flights'), true);
  assert.equal(flightToggle.textContent, 'ON');
  assert.equal(document.activeElement, flightToggle);
  assert.match($('.hs-results').textContent, /3 event records/);
  const keyed = () =>
    [...document.querySelectorAll('.hs-key-layer')].map((node) =>
      [...node.querySelectorAll('h4, li')].map((part) =>
        part.textContent.trim(),
      ),
    );
  assert.deepEqual(keyed(), [
    ['Live flights', 'Aircraft', 'Military aircraft'],
  ]);

  search.click();
  await settle();
  const field = $('#layer-finder-input');
  assert.equal(document.activeElement, field);
  for (const [asked, found, hidden] of [
    ['bird flu', 'WAHIS', 'earthquakes'],
    ['outbreaks', 'WAHIS', 'flights'],
    ['airplanes', null, 'flights'],
    ['planes', 'flights', 'WAHIS'],
    ['seismic', 'earthquakes', 'GDACS'],
  ]) {
    field.value = asked;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    if (found) assert.equal(tucked(found), false, asked);
    assert.equal(tucked(hidden), true, asked);
  }
  field.value = 'Live Flights';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
  assert.equal(earthquake.classList.contains('is-filtered'), true);

  disclosure.focus();
  disclosure.click();
  await settle();
  assert.equal(document.activeElement, disclosure);
  assert.equal(disclosure.getAttribute('aria-expanded'), 'false');
  assert.equal(panel.style.display, 'none');
  assert.equal(dataManager.isEnabled('flights'), true);
  disclosure.click();
  await settle();
  assert.equal($('#layer-finder-input'), field);
  assert.equal(earthquake.classList.contains('is-filtered'), true);
  flightToggle.click();
  await settle();
  assert.equal(dataManager.isEnabled('flights'), false);
  assert.equal(flightToggle.textContent, 'OFF');
  assert.deepEqual(keyed(), []);
  $('#layer-finder-input').value = '';
  $('#layer-finder-input').dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
  assert.equal(tucked('flights'), false, 'a layer that was on stays listed');

  unmount();
  await settle();
  assert.equal($('#data-panel #data-toggles'), list);
  assert.equal($('#data-panel #layer-finder-search-btn'), search);
  assert.equal(fixturesRow('flights'), flight);
  assert.equal(document.querySelectorAll('#data-toggles').length, 1);

  function fixturesRow(id) {
    return list.querySelector(`[data-layer-id="${id}"]`);
  }
});

test('the pilot moves the existing map import into its header and keeps it available when collapsed', async (t) => {
  const pinia = createPinia();
  const layerHost = document.body.appendChild(document.createElement('div'));
  const layerApp = createApp(LayerPanelsView).use(pinia);
  layerApp.mount(layerHost);
  t.after(() => {
    layerApp.unmount();
    layerHost.remove();
  });
  const importButton = $('#utilities-panel #geo-import-button');
  const picker = $('#utilities-panel #geo-import-input');
  assert.ok(importButton && picker);
  assert.equal($('#geo-import-drop-hint'), null);

  mount(t);
  await settle();
  assert.equal($('.hs-map-files #geo-import-button'), importButton);
  assert.equal($('.hs-map-files #geo-import-input'), picker);
  assert.equal(document.querySelectorAll('#geo-import-button').length, 1);
  assert.equal(
    importButton.getAttribute('aria-describedby'),
    'geo-import-drop-hint',
  );
  assert.match(
    $('#geo-import-drop-hint').textContent,
    /drop a GeoJSON file on the map/,
  );
  assert.equal(importButton.disabled, true);

  const display = useDisplayStore(pinia);
  const globe = document.body.appendChild(document.createElement('div'));
  const importer = initGeoFileImport({
    viewer: { container: globe },
    flyToSource: () => {},
    async load(file) {
      parseGeoJsonText(await file.text());
      return {
        name: file.name,
        format: 'geojson',
        entityCount: 1,
        drawing: { destroy() {} },
      };
    },
    publish: (view) => display.publishGeoImport(view),
    connect(actions) {
      const token = display.connect(actions);
      return () => display.detach(token);
    },
  });
  t.after(() => {
    importer.destroy();
    globe.remove();
  });
  await nextTick();
  let pickerOpens = 0;
  picker.click = () => (pickerOpens += 1);
  importButton.click();
  assert.equal(pickerOpens, 1);

  await change(0, 'Rabies');
  const disclosure = button('Hide dashboard');
  disclosure.focus();
  disclosure.click();
  await nextTick();
  assert.equal(disclosure.getAttribute('aria-expanded'), 'false');
  assert.equal($('#healthscope-dashboard').style.display, 'none');
  assert.equal(document.activeElement, disclosure);

  function drop(text, name) {
    const dataTransfer = { types: ['Files'], files: [new File([text], name)] };
    for (const type of ['dragenter', 'drop']) {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, { dataTransfer });
      globe.dispatchEvent(event);
      assert.equal(event.defaultPrevented, true);
      assert.equal(
        document.body.classList.contains('gev-geo-import-drag'),
        type === 'dragenter',
      );
    }
  }

  drop('{"type":"Point","coordinates":[-77,39]}', 'example.geojson');
  await settle();
  assert.equal($('.hs-header #geo-import-hint').textContent, 'Added 1 file.');
  assert.ok($('.hs-header [data-import-id="import-1"] [data-action="remove"]'));

  drop('{"type":', 'invalid.geojson');
  await settle();
  assert.match(
    $('.hs-header #geo-import-hint').textContent,
    /invalid\.geojson.*valid JSON/,
  );
  assert.equal(importer.list().length, 1);

  importButton.click();
  assert.equal(pickerOpens, 2);

  button('Show dashboard').click();
  await nextTick();
  assert.equal(disclosure.getAttribute('aria-expanded'), 'true');
  assert.equal($('.hs-filters select').value, 'Rabies');
});

test('a place search limits events to that place and offers its country and the world', async (t) => {
  t.after(() => showSearchedArea(null));
  const at = (key, name, latitude, longitude) => ({
    ...gdacs,
    key,
    countries: name ? [{ name }] : [],
    countryLabels: name ? [name] : [],
    sourcePoints: [{ latitude, longitude }],
  });
  const sent = [];
  mount(
    t,
    {
      setRecords(rows) {
        sent.push(rows.map(({ key }) => key));
        return { byEvent: new Map() };
      },
    },
    [
      at('GDACS:DR:1', 'United States', 41, -100),
      at('GDACS:DR:2', 'Kenya', 0, 37),
      at('GDACS:DR:3', 'United States', 33.9, -84.3),
    ],
  );
  await settle();
  await settle();
  const keys = () =>
    [...document.querySelectorAll('[data-event-key]')].map(
      (row) => row.dataset.eventKey,
    );
  const choice = (id) => $(`[data-scope="${id}"]`);
  assert.equal(keys().length, 3);
  assert.equal(choice('all'), null);

  const atlanta = {
    lat: 33.75,
    lng: -84.39,
    name: 'Atlanta',
    label: 'Atlanta, Georgia, United States',
  };
  showSearchedArea(atlanta);
  await settle();
  await settle();
  assert.deepEqual(keys(), ['GDACS:DR:3']);
  assert.deepEqual(sent.at(-1), ['GDACS:DR:3']);
  assert.match(choice('area').textContent, /Within 50 km of Atlanta \(1\)/);
  assert.match(choice('country').textContent, /United States \(2\)/);
  assert.match(choice('all').textContent, /Worldwide \(3\)/);
  // The choice of whose events to show belongs to Events.
  $('#hs-tab-layers').click();
  await settle();
  assert.equal(choice('country'), null);
  $('#hs-tab-events').click();
  await settle();
  choice('country').click();
  await settle();
  assert.deepEqual(keys(), ['GDACS:DR:1', 'GDACS:DR:3']);

  // An empty place says so and offers the next wider one that has events.
  showSearchedArea({ ...atlanta, lat: 47.6, lng: -122.3, name: 'Seattle' });
  await settle();
  await settle();
  assert.deepEqual(keys(), []);
  assert.match(
    $('.healthscope').textContent,
    /No events listed for: Within 50 km of Seattle/,
  );
  $('.hs-wider-scope').click();
  await settle();
  assert.equal(keys().length, 2);

  showSearchedArea(null);
  await settle();
  await settle();
  assert.equal(keys().length, 3);
  assert.equal(choice('all'), null);
});

test('Threats by place opens on the world, goes down to a place and back up', async (t) => {
  t.after(() => showSearchedArea(null));
  const at = (key, latitude, longitude) => ({
    ...gdacs,
    key,
    countries: [{ name: 'Kenya' }],
    countryLabels: ['Kenya'],
    sourcePoints: [{ latitude, longitude }],
  });
  const { unmount } = mount(t, undefined, [at('GDACS:DR:2', 0, 37)]);
  await settle();
  assert.equal($('#hs-threats-title').textContent, 'World');
  assert.equal(shown('#healthscope-dashboard'), false);
  assert.equal(document.body.classList.contains('hs-no-search'), false);

  // Every layer stays a press away, and each step back is one press.
  layersButton().click();
  await settle();
  assert.equal(document.activeElement.id, 'hs-infrastructure-title');
  assert.ok(document.body.classList.contains('hs-no-search'));
  button('All map layers').click();
  await settle();
  assert.ok(shown('#healthscope-dashboard'));
  assert.equal(document.activeElement.id, 'hs-tab-layers');
  $('#healthscope-dashboard .hs-back').click();
  await settle();
  $('[aria-labelledby="hs-infrastructure-title"] .hs-back').click();
  await settle();
  assert.equal(document.activeElement.id, 'hs-threats-title');

  showSearchedArea({ lat: 0, lng: 37, name: 'Meru', label: 'Meru, Kenya' });
  await until(() => $('.hs-answer .hs-trail li:nth-child(2)'));
  assert.equal(document.activeElement.id, 'hs-answer-title');
  assert.equal($('#hs-answer-title').textContent, 'Meru');
  assert.ok($('.hs-answer [data-threat="GDACS:DR:2"]'));
  assert.match(
    text('.hs-answer'),
    /None listed: animal disease events \(WAHIS\)/,
  );
  assert.match(text('.hs-answer'), /for a place inside another country/);
  assert.deepEqual(trail(), ['World', 'Kenya']);

  // Another view leaves the place alone, and it is there on the way back.
  await openView('conditions');
  assert.equal($('#hs-threats-title').textContent, 'My conditions');
  await openView('places');
  assert.ok(shown('.hs-answer'));
  assert.equal($('#hs-answer-title').textContent, 'Meru');

  $('.hs-answer .hs-trail li:nth-child(2) button').click();
  await until(() => $('#hs-answer-title').textContent === 'Kenya');
  assert.deepEqual(trail(), ['World']);
  $('.hs-answer .hs-trail button').click();
  await settle();
  assert.ok(shown('.hs-threats'));
  assert.equal($('#hs-threats-title').textContent, 'World');
  unmount();
  assert.equal(document.body.classList.contains('hs-no-search'), false);
});

const abroad = (overrides) => ({
  ...wahis,
  countries: [{ name: overrides.countryLabels[0] }],
  ...overrides,
});
const level = (sourceAlertLevel) => ({
  countryLabels: ['Philippines'],
  countries: [{ name: 'Philippines' }],
  observations: [{ episodeId: '1', sourceAlertLevel }],
});

test('the world leads with the highest levels sources give, and a threat opens with its surroundings', async (t) => {
  t.after(() => showSearchedArea(null));
  const sent = [];
  mount(
    t,
    {
      setRecords(rows) {
        sent.push(rows.map(({ key }) => key));
        return { byEvent: new Map() };
      },
    },
    [
      wahis,
      { ...gdacs, ...level('Orange'), key: 'GDACS:TC:1', title: 'Flood' },
      { ...gdacs, ...level('Red'), key: 'GDACS:TC:2', title: 'Cyclone' },
    ],
  );
  await settle();
  const headings = [...document.querySelectorAll('.hs-threats h2')].map(
    (node) => node.textContent,
  );
  assert.match(headings[0], /highest levels/);
  assert.match(headings[1], /Disaster alerts2/);
  assert.match(headings[2], /Animal disease/);
  assert.match(text('.hs-threats'), /whether CDC is responding/);
  // A source that did not answer is named.
  assert.match(text('.hs-threats'), /Not available just now: severe weather/);
  assert.ok($('[data-threat="GDACS:TC:1"]'));

  // The list can be cut to the US or to everywhere else.
  const listed = () => document.querySelectorAll('[data-threat]').length;
  $('[data-reach="us"]').click();
  await until(() => listed() === 0);
  assert.match(text('.hs-threats'), /severe weather/);
  $('[data-reach="abroad"]').click();
  await until(() => listed() === 3);
  assert.doesNotMatch(text('.hs-threats'), /severe weather/);
  $('[data-reach="all"]').click();
  await settle();

  $('[data-threat="GDACS:TC:2"]').click();
  await until(() => $('.hs-answer [data-threat="GDACS:TC:1"]'));
  await until(() => /No connected source/.test(text('.hs-answer')));
  assert.equal($('#hs-answer-title').textContent, 'Cyclone in Philippines');
  assert.equal(text('.hs-state').trim(), 'GDACS Red alert');
  assert.match(
    text('.hs-answer'),
    /No connected source for Philippines: population/,
  );
  // The threat itself is not counted among the others there.
  assert.match(text('.hs-answer'), /Also in Philippines/);
  assert.equal($('.hs-answer [data-threat="GDACS:TC:2"]'), null);
  assert.deepEqual(sent.at(-1), ['GDACS:TC:1', 'GDACS:TC:2']);

  layersButton().click();
  await settle();
  assert.match(
    text('[aria-labelledby="hs-infrastructure-title"]'),
    /Philippines\. Cyclone stays on the map/,
  );
  assert.deepEqual(sent.at(-1), ['GDACS:TC:1', 'GDACS:TC:2']);
  $('[aria-labelledby="hs-infrastructure-title"] .hs-back').click();
  await settle();
  $('.hs-answer .hs-back').click();
  await settle();
  assert.ok(shown('.hs-threats'));
  assert.deepEqual(sent.at(-1).length, 3);
});

test('My conditions keeps to what is followed, and the browser remembers it and the view', async (t) => {
  const records = [
    abroad({ key: 'WAHIS:30', countryLabels: ['Kenya'] }),
    abroad({
      key: 'WAHIS:31',
      title: 'New World screwworm',
      countryLabels: ['Mexico'],
    }),
  ];
  const first = mount(t, undefined, records);
  await settle();
  await openView('conditions');
  const field = $('.hs-conditions input');
  for (const name of ['screwworm', 'Mpox']) {
    field.value = name;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    $('.hs-conditions form').dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
    await settle();
  }
  const listed = () =>
    [...document.querySelectorAll('[data-threat]')].map(
      (node) => node.dataset.threat,
    );
  assert.deepEqual(listed(), ['WAHIS:New World screwworm:Mexico']);
  assert.match(text('.hs-threats'), /Nothing current for: Mpox/);
  first.unmount();
  t.mock.restoreAll();
  mount(t, undefined, records);
  await settle();
  assert.equal($('#hs-threats-title').textContent, 'My conditions');
  assert.deepEqual(listed(), ['WAHIS:New World screwworm:Mexico']);
  button('screwwormclose').click();
  await settle();
  assert.deepEqual(listed(), []);
});
