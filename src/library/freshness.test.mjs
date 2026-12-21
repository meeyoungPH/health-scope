// How current a Data Library entry's data is: the manifest's `freshness`
// and numeric `colorBy.breaks`, and how a DATA LAYERS row says it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  breakKey,
  latestFeaturesOnly,
  libraryFeatureTime,
  loadLibraryDataset,
  newestFeatureTime,
  presentLibraryProperties,
} from './formats.js';
import { validateLibraryManifest } from './manifest.js';
import { libraryFreshnessStats } from './layers.js';
import { LIBRARY_ENTRIES } from './catalog.js';
import { LayerPanel } from '../ui/layerPanel.js';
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

test('freshness is validated: a known cadence, a field for staleness and latestOnly', () => {
  const ok = validateLibraryManifest(
    manifest({
      freshness: {
        field: 'ValidTime',
        cadence: 'hourly',
        staleAfterHours: 3,
        latestOnly: true,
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
  assert.match(bad({ cadence: 'daily', latestOnly: true }), /latestOnly/);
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

test('latestOnly keeps one reading per monitor: those at the newest time', () => {
  const features = [
    point({ site: 'a', t: 2e12 }),
    point({ site: 'a', t: 1e12 }),
    point({ site: 'b', t: 2e12 }),
    point({ site: 'c' }),
  ];
  assert.deepEqual(
    latestFeaturesOnly(features, 't').map((f) => f.properties.site),
    ['a', 'b'],
  );
  const untimed = [point({ site: 'x' })];
  assert.equal(latestFeaturesOnly(untimed, 't'), untimed);
});

test('a latestOnly dataset loads only the newest hour', async () => {
  const { entry } = validateLibraryManifest(
    manifest(
      { freshness: { field: 't', cadence: 'hourly', latestOnly: true } },
      { format: 'geojson' },
    ),
  );
  const body = JSON.stringify({
    type: 'FeatureCollection',
    features: [point({ t: 2e12 }), point({ t: 1e12 }), point({ t: 2e12 })],
  });
  const result = await loadLibraryDataset(entry, async () => body);
  assert.equal(result.features.length, 2);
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
