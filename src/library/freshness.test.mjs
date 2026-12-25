// How current a Data Library entry's data is: the manifest's `freshness`
// and numeric `colorBy.breaks`, and how a DATA LAYERS row says it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  breakKey,
  latestFeaturePerSite,
  libraryFeatureTime,
  loadLibraryDataset,
  newestFeatureTime,
  presentLibraryProperties,
} from './formats.js';
import { validateLibraryManifest } from './manifest.js';
import { libraryFreshnessStats } from './layers.js';
import { LIBRARY_ENTRIES } from './catalog.js';
import { LayerPanel } from '../ui/layerPanel.js';
import { localInfrastructureOverlayCopy } from '../data/localGeojsonCore.js';
import { imagerySpecs } from '../ui/libraryBrowser.js';

function manifest(extra = {}, source = {}, display = {}) {
  return {
    id: 'fixture-entry',
    kind: 'dataset',
    family: 'health',
    title: 'Fixture',
    provider: 'Fixture',
    description: 'Fixture dataset.',
    maintainer: 'test',
    coverage: { global: true },
    source: {
      format: 'geojson',
      fetch: 'proxied',
      url: 'https://data.example.org/x',
      ...source,
    },
    display,
    licence: { name: 'Public domain', url: 'https://example.org/licence' },
    attribution: { text: 'Fixture' },
    status: 'community',
    ...extra,
  };
}

const point = (properties) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [1, 2] },
  properties,
});

test('freshness is validated: a known cadence, a field for staleness and latestPer', () => {
  const ok = validateLibraryManifest(
    manifest({
      freshness: {
        field: 'ValidTime',
        cadence: 'hourly',
        staleAfterHours: 3,
        latestPer: 'site',
      },
    }),
  );
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.entry.freshness.cadence, 'hourly');
  assert.equal(validateLibraryManifest(manifest()).entry.freshness, null);
  const bad = (freshness) =>
    validateLibraryManifest(manifest({ freshness })).errors.join(' | ');
  assert.match(bad({ cadence: 'sometimes' }), /freshness\.cadence/);
  assert.match(
    bad({ cadence: 'daily', staleAfterHours: 2 }),
    /staleAfterHours needs freshness\.field/,
  );
  assert.match(bad({ cadence: 'daily', latestPer: 'site' }), /latestPer/);
  assert.match(
    bad({ cadence: 'daily', field: 't', latestPer: true }),
    /latestPer/,
  );
  assert.match(
    bad({ cadence: 'daily', field: 't', staleAfterHours: 0 }),
    /staleAfterHours must be/,
  );
  assert.match(bad({ cadence: 'daily', extra: 1 }), /freshness\.extra/);
});

test('colorBy breaks need ascending numbers, each colour keyed by a break', () => {
  const display = (colorBy) => ({ colorBy: { field: 'aqi', ...colorBy } });
  const valid = validateLibraryManifest(
    manifest(
      {},
      {},
      display({
        breaks: [0, 51, 101],
        colors: { 0: '#00e400', 51: '#ffff00' },
      }),
    ),
  );
  assert.deepEqual(valid.errors, []);
  for (const colorBy of [
    { breaks: [51, 0], colors: { 0: '#00e400' } },
    { breaks: [0, 51], colors: { 7: '#00e400' } },
    { breaks: [], colors: { 0: '#00e400' } },
  ])
    assert.ok(!validateLibraryManifest(manifest({}, {}, display(colorBy))).ok);
});

test('a numeric value colours by the largest break at or below it', () => {
  const breaks = [0, 51, 101, 151];
  assert.equal(breakKey(0, breaks), '0');
  assert.equal(breakKey(50.9, breaks), '0');
  assert.equal(breakKey('51', breaks), '51');
  assert.equal(breakKey(400, breaks), '151');
  assert.equal(breakKey(-999, breaks), '');
  assert.equal(breakKey(null, breaks), '');
  assert.equal(breakKey('n/a', breaks), '');
  const presented = presentLibraryProperties(
    { aqi: 120 },
    { colorBy: { field: 'aqi', breaks, colors: {} } },
  );
  assert.equal(presented.__gevColorKey, '101');
});

test('feature times read ArcGIS milliseconds, epoch seconds and zoneless UTC strings', () => {
  const at = Date.UTC(2026, 11, 21, 0, 6);
  assert.equal(libraryFeatureTime({ t: at }, 't'), at);
  assert.equal(libraryFeatureTime({ t: at / 1000 }, 't'), at);
  assert.equal(libraryFeatureTime({ t: String(at) }, 't'), at);
  assert.equal(libraryFeatureTime({ t: '2026-12-21 00:06:00' }, 't'), at);
  assert.equal(libraryFeatureTime({ t: '2026-12-21T00:06:00Z' }, 't'), at);
  assert.equal(libraryFeatureTime({ t: '' }, 't'), null);
  assert.equal(libraryFeatureTime({ t: 'soon' }, 't'), null);
  assert.equal(libraryFeatureTime({}, 't'), null);
  assert.equal(
    newestFeatureTime([point({ t: 5e12 }), point({ t: 6e12 }), point({})], 't'),
    6e12,
  );
});

test('latestPer keeps each site at its own newest reading', () => {
  const features = [
    point({ site: 'a', t: 1e12 }),
    point({ site: 'a', t: 2e12 }),
    point({ site: 'late', t: 1e12 }),
    point({ site: 'mixed' }),
    point({ site: 'mixed', t: 1e12 }),
    point({ t: 1e12 }),
    point({}),
  ];
  assert.deepEqual(
    latestFeaturePerSite(features, 't', 'site').map(({ properties }) => [
      properties.site,
      properties.t,
    ]),
    [
      ['a', 2e12],
      ['late', 1e12],
      ['mixed', 1e12],
      [undefined, 1e12],
      [undefined, undefined],
    ],
  );
});

test('a site that missed the newest hour loads with its own time', async () => {
  const { entry } = validateLibraryManifest(
    manifest({
      freshness: { field: 't', cadence: 'hourly', latestPer: 'site' },
    }),
  );
  const hour = Date.UTC(2026, 11, 22, 21);
  const body = JSON.stringify({
    type: 'FeatureCollection',
    features: [
      point({ site: 'a', t: hour }),
      point({ site: 'a', t: hour - 3_600_000 }),
      point({ site: 'b', t: hour - 3_600_000 }),
    ],
  });
  const { features } = await loadLibraryDataset(entry, async () => body);
  assert.deepEqual(
    features.map(({ properties }) => properties.__gevDetails),
    [['Updated 22 Dec 2026, 21:00 UTC'], ['Updated 22 Dec 2026, 20:00 UTC']],
  );
});

test('a card says when its record was updated, or that nobody says', () => {
  const line = (properties, freshness) =>
    presentLibraryProperties(properties, {}, freshness).__gevDetails;
  const dated = { field: 't', cadence: 'live' };
  const at = Date.UTC(2026, 11, 9, 4, 5);
  assert.deepEqual(line({ t: at }, dated), ['Updated 9 Dec 2026, 04:05 UTC']);
  assert.deepEqual(line({ t: '2026/11/26' }, dated), ['Updated 26 Nov 2026']);
  assert.deepEqual(line({ t: null }, dated), ['Update time unknown']);
  assert.deepEqual(line({}, { cadence: 'unknown' }), ['Update time unknown']);
  assert.deepEqual(line({}, { cadence: 'monthly' }), []);
  assert.deepEqual(line({}, null), []);
});

test("the update time follows both of the entry's own card lines", () => {
  const shown = presentLibraryProperties(
    { size: 5, contained: 10, t: Date.UTC(2026, 11, 9) },
    { fields: ['size', 'contained'] },
    { field: 't', cadence: 'live' },
  );
  assert.deepEqual(localInfrastructureOverlayCopy(shown, 'lib-x').details, [
    'size: 5',
    'contained: 10',
    'Updated 9 Dec 2026, 00:00 UTC',
  ]);
});

test('one new record does not vouch for the old ones', () => {
  const { entry } = validateLibraryManifest(
    manifest({
      freshness: { field: 't', cadence: 'live', staleAfterHours: 24 },
    }),
  );
  const now = Date.UTC(2026, 11, 22, 12);
  const ago = (hours) => now - hours * 3_600_000;
  const times = [ago(1), ago(24), ago(25), ago(300), null];
  assert.deepEqual(libraryFreshnessStats(entry, ago(1), now, times), {
    cadence: 'live',
    dataAsOf: ago(1),
    staleRecords: 2,
    recordCount: 5,
    staleAfterHours: 24,
  });
  assert.equal(
    'staleRecords' in libraryFreshnessStats(entry, ago(1), now, [ago(1)]),
    false,
  );
});

test('the wildfire, shelter and air quality entries state their data age', () => {
  const freshness = (id) =>
    LIBRARY_ENTRIES.find((entry) => entry.id === id).freshness;
  assert.equal(
    freshness('wfigs-incident-locations').field,
    'ModifiedOnDateTime_dt',
  );
  assert.equal(freshness('fema-open-shelters').cadence, 'unknown');
  assert.equal(freshness('epa-airnow-aqi').latestPer, 'AQSID');
  // A site id or time the query leaves out would silently merge or undate.
  for (const { id, source, freshness: claim } of LIBRARY_ENTRIES)
    for (const field of [claim?.field, claim?.latestPer].filter(Boolean))
      if (source.query?.outFields && source.query.outFields !== '*')
        assert.ok(
          source.query.outFields.split(',').includes(field),
          `${id} requests ${field}`,
        );
});

test('freshness stats carry the cadence, the data time and STALE past the threshold', () => {
  const { entry } = validateLibraryManifest(
    manifest({
      freshness: { field: 't', cadence: 'hourly', staleAfterHours: 3 },
    }),
  );
  const now = Date.UTC(2026, 11, 21, 12);
  assert.deepEqual(libraryFreshnessStats(entry, now - 3_600_000, now), {
    cadence: 'hourly',
    dataAsOf: now - 3_600_000,
  });
  assert.equal(
    libraryFreshnessStats(entry, now - 4 * 3_600_000, now).stale,
    true,
  );
  assert.deepEqual(libraryFreshnessStats(entry, null, now), {
    cadence: 'hourly',
  });
  assert.deepEqual(
    libraryFreshnessStats(validateLibraryManifest(manifest()).entry, now, now),
    {},
  );
});

test('a row says when the provider measured and how often it publishes', () => {
  const panel = LayerPanel.prototype;
  const now = Date.now();
  const row = (stats) =>
    panel._buildMetaText({
      id: 'library:fixture',
      enabled: true,
      stats: { count: 3, source: 'EPA AirNow', lastUpdate: now, ...stats },
    });
  assert.equal(
    row({ dataAsOf: now - 50 * 60_000, cadence: 'hourly' }),
    'EPA AirNow · just now · data 50m ago · updates hourly',
  );
  assert.equal(
    row({ cadence: 'weekly' }),
    'EPA AirNow · just now · updates weekly',
  );
  assert.equal(
    row({ dataAsOf: now - 4 * 86_400_000, cadence: 'live', stale: true }),
    'STALE · EPA AirNow · data 4d ago',
  );
  assert.equal(row({}), 'EPA AirNow · just now');
  assert.equal(
    row({
      dataAsOf: now - 3 * 60_000,
      cadence: 'live',
      staleRecords: 91,
      recordCount: 113,
      staleAfterHours: 24,
    }),
    'EPA AirNow · just now · data 3m ago · 91 of 113 not updated in 24h · updates live',
  );
  assert.equal(
    row({ cadence: 'unknown' }),
    'EPA AirNow · checked just now · update time unknown',
  );
});

test('an entry card lists how often its provider publishes', () => {
  const card = (freshness) =>
    imagerySpecs(validateLibraryManifest(manifest({ freshness })).entry);
  assert.deepEqual(card({ cadence: 'weekly' }), [
    { label: 'Updates', value: 'Weekly' },
  ]);
  assert.deepEqual(card(undefined), []);
});

test('every health entry says how current its data is', () => {
  const health = LIBRARY_ENTRIES.filter((entry) => entry.family === 'health');
  assert.ok(health.length >= 5);
  for (const entry of health)
    assert.ok(entry.freshness?.cadence, `${entry.id} has a cadence`);
});

test('freshness.current is validated: an age, an end time or both', () => {
  const errors = (current) =>
    validateLibraryManifest(
      manifest({ freshness: { cadence: 'live', current } }),
    ).errors.join(' | ');
  assert.equal(errors({ field: 't', withinHours: 6 }), '');
  assert.equal(errors({ until: 'ends' }), '');
  assert.equal(errors({ field: 't', withinHours: 6, until: 'ends' }), '');
  for (const current of [
    null,
    {},
    { field: 't' },
    { withinHours: 6 },
    { until: 'ends', withinHours: 6 },
    { field: 't', withinHours: 0 },
    { until: true },
    { until: 'ends', extra: 1 },
  ])
    assert.match(errors(current), /freshness\.current/);
});

test('out-of-date records are left out and counted; undated ones stay', async () => {
  const { entry } = validateLibraryManifest(
    manifest({
      freshness: {
        field: 't',
        cadence: 'live',
        current: { field: 't', withinHours: 6, until: 'ends' },
      },
    }),
  );
  const now = Date.UTC(2026, 11, 24, 4);
  const ago = (hours) => now - hours * 3_600_000;
  const body = JSON.stringify({
    type: 'FeatureCollection',
    features: [
      point({ id: 'new', t: ago(1) }),
      point({ id: 'limit', t: ago(6) }),
      point({ id: 'old', t: ago(6.1) }),
      point({ id: 'over', t: ago(1), ends: ago(0.1) }),
      point({ id: 'under way', t: ago(1), ends: ago(-1) }),
      point({ id: 'undated' }),
    ],
  });
  const result = await loadLibraryDataset(entry, async () => body, { now });
  assert.deepEqual(
    result.features.map(({ properties }) => properties.id),
    ['new', 'limit', 'under way', 'undated'],
  );
  assert.equal(result.outdated, 2);
});

test('a row counts the out-of-date records it leaves out', () => {
  const now = Date.now();
  assert.equal(
    LayerPanel.prototype._buildMetaText({
      id: 'library:fixture',
      enabled: true,
      stats: {
        count: 0,
        source: 'NIFC',
        lastUpdate: now,
        cadence: 'live',
        outdatedRecords: 32,
      },
    }),
    'NIFC · just now · 32 out of date, not shown · updates live',
  );
});

test('event and reading entries leave out-of-date records out', () => {
  const byId = new Map(LIBRARY_ENTRIES.map((entry) => [entry.id, entry]));
  for (const id of [
    'cbp-border-waits',
    'cdc-hospital-beds-state',
    'cdc-respiratory-ed-visits',
    'epa-airnow-aqi',
    'faa-airport-status',
    'fema-recovery-centers',
    'gdacs-disaster-alerts',
    'imf-portwatch-disruptions',
    'nasa-eonet-events',
    'noaa-storm-reports',
    'noaa-wildfire-smoke',
    'nws-active-alerts',
    'nws-river-flood-gauges',
    'nws-severe-alerts',
    'nrc-reactor-status',
    'uscg-bridge-closures',
    'usdm-drought',
    'usdot-work-zones',
    'wfigs-incident-locations',
  ])
    assert.ok(byId.get(id).freshness.current, id);
  // A date the query leaves out would keep every record.
  for (const { id, source, freshness } of LIBRARY_ENTRIES)
    for (const field of [
      freshness?.current?.field,
      freshness?.current?.until,
    ].filter(Boolean))
      if (source.format === 'arcgis' && source.query?.outFields)
        assert.ok(source.query.outFields.split(',').includes(field), id);
});
