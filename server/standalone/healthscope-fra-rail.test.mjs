import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createFraRailService,
  normalizeFraFeature,
  validateFraBounds,
  healthScopeFraRailPlugin,
} from './healthscope-fra-rail.js';

const raw = (id) => ({
  attributes: {
    OBJECTID: id,
    FRAARCID: 100 + id,
    COUNTRY: 'US',
    STCNTYFIPS: '13121',
    YARDNAME: null,
  },
  geometry: {
    paths: [
      [
        [-84.4, 33.7],
        [-84.3, 33.8],
      ],
    ],
  },
});
function mockSource({
  ids = [1, 2, 3],
  page = (features) => features,
  index = {},
  clock = () => 1796680000000,
} = {}) {
  const calls = [];
  let fail = false;
  const service = createFraRailService({
    now: clock,
    pageSize: 2,
    fetchImpl: async (input) => {
      calls.push(input);
      if (fail) throw Error('offline');
      const u = new URL(input);
      let body;
      if (!u.pathname.endsWith('/query'))
        body = {
          geometryType: 'esriGeometryPolyline',
          description: 'updated on October 19, 2026 from FRA',
          editingInfo: { dataLastEditDate: 1792540079731 },
        };
      else if (u.searchParams.has('returnIdsOnly'))
        body = { objectIds: ids, ...index };
      else
        body = {
          spatialReference: { wkid: 4326 },
          features: page(
            u.searchParams.get('objectIds').split(',').map(Number).map(raw),
          ),
        };
      return new Response(JSON.stringify(body));
    },
  });
  return {
    service,
    calls,
    fail: () => {
      fail = true;
    },
  };
}
test('bounded US-only ID paging returns full geometry and separate timestamps, then caches', async () => {
  const x = mockSource();
  const first = await x.service.get('lines', '-84.5,33.6,-84.2,33.9');
  assert.equal(first.features.length, 3);
  assert.equal(first.complete, true);
  assert.equal(first.sourceDate, '2026-10-19');
  assert.notEqual(first.serviceEditedAt, first.retrievedAt);
  assert.equal(first.features[0].properties.YARDNAME, null);
  assert.equal(new URL(x.calls[1]).searchParams.get('where'), "COUNTRY='US'");
  assert.equal(x.calls.length, 4);
  assert.equal(await x.service.get('lines', '-84.5,33.6,-84.2,33.9'), first);
  assert.equal(x.calls.length, 4);
});
test('missing, duplicate, truncated or foreign records never become a complete snapshot', async () => {
  for (const options of [
    { page: (rows) => rows.slice(0, 1) },
    { page: (rows) => [rows[0], rows[0]] },
    { index: { exceededTransferLimit: true } },
    {
      page: (rows) =>
        rows.map((r) => ({
          ...r,
          attributes: { ...r.attributes, COUNTRY: 'CA' },
        })),
    },
  ]) {
    await assert.rejects(
      mockSource(options).service.get('lines', '-84.5,33.6,-84.2,33.9'),
    );
  }
});
test('empty complete index is explicit; absent index and oversized index fail', async () => {
  assert.deepEqual(
    (
      await mockSource({ ids: [] }).service.get(
        'yards',
        '-84.5,33.6,-84.2,33.9',
      )
    ).features,
    [],
  );
  await assert.rejects(
    mockSource({ ids: null }).service.get('lines', '-84.5,33.6,-84.2,33.9'),
  );
  await assert.rejects(
    mockSource({ ids: Array.from({ length: 4001 }, (_, i) => i) }).service.get(
      'lines',
      '-84.5,33.6,-84.2,33.9',
    ),
    /zoom in/,
  );
});
test('outage retains only the same bounded previous complete result and labels it stale', async () => {
  let now = 1796680000000;
  const x = mockSource({ clock: () => now });
  const previous = await x.service.get('yards', '-84.5,33.6,-84.2,33.9');
  now += 11 * 60_000;
  x.fail();
  const stale = await x.service.get('yards', '-84.5,33.6,-84.2,33.9');
  assert.equal(stale.stale, true);
  assert.equal(stale.retrievedAt, previous.retrievedAt);
  await assert.rejects(x.service.get('yards', '-85,33,-84,34'));
  now += 25 * 60 * 60_000;
  await assert.rejects(x.service.get('yards', '-84.5,33.6,-84.2,33.9'));
});
test('untrusted bounds, IDs and malformed geometry are rejected', async () => {
  for (const value of [
    null,
    '',
    ',,,',
    '-181,0,0,1',
    '0,0,4,1',
    '1,0,0,1',
    'NaN,0,1,1',
  ])
    assert.throws(() => validateFraBounds(value));
  assert.throws(() =>
    normalizeFraFeature({ ...raw(1), geometry: null }, 'lines'),
  );
  assert.throws(() =>
    normalizeFraFeature(
      { ...raw(1), attributes: { OBJECTID: 1, STCNTYFIPS: null } },
      'yards',
    ),
  );
  await assert.rejects(
    mockSource().service.get('https://evil.example', '0,0,1,1'),
  );
});
test('plugin performs no work when disabled', () => {
  let registered = false;
  healthScopeFraRailPlugin().configureServer({
    middlewares: {
      use() {
        registered = true;
      },
    },
  });
  assert.equal(registered, false);
});
