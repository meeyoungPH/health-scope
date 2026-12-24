import test from 'node:test';
import assert from 'node:assert/strict';
import { libraryEntry } from './catalog.js';
import { loadLibraryDataset } from './formats.js';
import { validateLibraryManifest } from './manifest.js';
import { createLibraryHandler } from './proxy.js';
import { wzdxCandidates, wzdxFeedUrls } from './wzdx.js';

const now = Date.UTC(2026, 11, 24);
const zone = (properties = {}, core = {}) => ({
  type: 'Feature',
  geometry: {
    type: 'LineString',
    coordinates: [
      [-93, 42],
      [-93.1, 42.1, 0],
      [-93.2, 42.2],
    ],
  },
  properties: {
    core_details: {
      event_type: 'work-zone',
      road_names: ['I-35'],
      direction: 'northbound',
      ...core,
    },
    vehicle_impact: 'all-lanes-closed',
    start_date: '2026-12-01T00:00:00Z',
    end_date: '2026-12-31T00:00:00Z',
    ...properties,
  },
});
const feed = (features, update_date = '2026-12-23T23:59:00Z') => ({
  feed_info: { update_date },
  features,
});
const read = (features) =>
  wzdxCandidates(feed(features), { area: 'Iowa', now }).map(
    ({ properties }) => properties.impact,
  );

test('a feed address comes from the registry but stays on the named host', () => {
  const feeds = [{ name: 'idot', host: 'iowa.example.gov', area: 'Iowa' }];
  const url = 'https://iowa.example.gov/wzdx?token=public';
  const address = (row) =>
    wzdxFeedUrls([{ feedname: 'idot', active: true, ...row }], feeds)[0].url;
  assert.equal(address({ url: { url } }), url);
  assert.equal(address({ url: { url: 'https://evil.example/wzdx' } }), null);
  assert.equal(address({ url: { url: 'http://iowa.example.gov/' } }), null);
  assert.equal(address({ url: { url }, needapikey: true }), null);
  assert.equal(address({ url: { url }, active: false }), null);
  assert.equal(wzdxFeedUrls([], feeds)[0].url, null);
});

test('only work under way that may slow traffic is kept', () => {
  assert.deepEqual(
    read([
      zone(),
      zone({ vehicle_impact: 'some-lanes-closed-merge-left' }),
      zone({ vehicle_impact: 'flagging' }),
      zone({ vehicle_impact: 'unknown' }),
      zone({ end_date: undefined }),
      zone({ vehicle_impact: 'all-lanes-open' }),
      zone({ start_date: '2027-01-02T00:00:00Z' }),
      zone({ end_date: '2026-12-20T00:00:00Z' }),
      zone({ event_status: 'cancelled' }),
      zone({}, { event_type: 'detour' }),
    ]),
    ['closed', 'reduced', 'reduced', 'unstated', 'closed'],
  );
  const [{ geometry, properties }] = wzdxCandidates(feed([zone()]), {
    area: 'Iowa',
    now,
  });
  assert.deepEqual(geometry, { type: 'Point', coordinates: [-93.1, 42.1] });
  assert.equal(properties.road, 'I-35');
  assert.equal(properties.updated, '2026-12-23T23:59:00Z');
  // Closures from a feed nobody updates any more are not current closures.
  assert.throws(
    () =>
      wzdxCandidates(feed([zone()], '2026-12-08T00:00:00Z'), {
        area: 'Iowa',
        now,
      }),
    /out of date/,
  );
});

const entry = {
  id: 'zones',
  kind: 'dataset',
  source: {
    format: 'wzdx',
    url: 'https://registry.example.gov/feeds.json',
    feeds: [
      { name: 'a', host: 'a.example.gov', area: 'A' },
      { name: 'b', host: 'b.example.gov', area: 'B' },
    ],
    fetch: 'proxied',
    cacheSeconds: 600,
    maxBytes: 100_000,
    maxFeatures: 10,
  },
  display: { label: 'road' },
  licence: {},
};
const registry = ['a', 'b'].map((name) => ({
  feedname: name,
  active: true,
  url: { url: `https://${name}.example.gov/wzdx` },
}));

test('a feed that fails leaves the others, marked partial', async () => {
  const load = (down) =>
    loadLibraryDataset(
      entry,
      async (url) => {
        const { hostname } = new URL(url);
        if (hostname.startsWith('registry')) return JSON.stringify(registry);
        if (down.includes(hostname[0])) throw new Error('down');
        return JSON.stringify(feed([zone()]));
      },
      { now },
    );
  const whole = await load([]);
  assert.equal(whole.features.length, 2);
  assert.equal(whole.truncated, false);
  const partial = await load(['b']);
  assert.deepEqual(
    partial.features.map(({ properties }) => properties.reporter),
    ['A'],
  );
  assert.equal(partial.truncated, true);
  await assert.rejects(load(['a', 'b']), /no work zone feed answered/);
});

test('the server reaches the feeds an entry names', async () => {
  const asked = [];
  const current = feed(
    [zone({ start_date: '2020-01-01T00:00:00Z', end_date: undefined })],
    new Date().toISOString(),
  );
  const handler = createLibraryHandler({
    entries: [entry],
    fetchImpl: async (url) => {
      asked.push(new URL(url).host);
      return new Response(
        JSON.stringify(url.includes('registry') ? registry : current),
      );
    },
  });
  const response = await handler(
    new Request('https://app.example/api/library/data/zones'),
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).features.length, 2);
  assert.deepEqual(asked.sort(), [
    'a.example.gov',
    'b.example.gov',
    'registry.example.gov',
  ]);
});

test('feeds need a host each and a server to fetch them', () => {
  const real = libraryEntry('usdot-work-zones');
  const errors = (source) =>
    validateLibraryManifest({
      ...structuredClone(real),
      source: { ...structuredClone(real.source), ...source },
    }).errors;
  assert.deepEqual(errors({}), []);
  assert.match(errors({ fetch: 'browser-direct' }).join(), /source\.feeds/);
  assert.match(errors({ feeds: undefined }).join(), /source\.feeds/);
  assert.match(
    errors({ feeds: [{ name: 'a', host: 'a.gov/x', area: 'A' }] }).join(),
    /source\.feeds/,
  );
});
