import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createGdacsService,
  GDACS_TTL,
  gdacsRecord,
  healthScopeGdacsPlugin,
} from './healthscope-gdacs.js';
import { normalizePilot } from '../../src/healthscope/model.js';

const START = Date.parse('2026-12-22T12:00:00Z');
const feature = (eventid = 1, fields = {}) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [10.5, 20.5] },
  properties: {
    eventtype: 'FL',
    eventid,
    episodeid: 3,
    alertlevel: 'Orange',
    alertscore: 2,
    episodealertlevel: 'Green',
    iscurrent: 'true',
    istemporary: 'false',
    country: 'India, Nepal',
    iso3: 'IND',
    fromdate: '2026-12-19T00:00:00',
    todate: '2026-12-20T00:00:00',
    datemodified: '2026-12-20T01:00:00',
    source: 'GLOFAS',
    sourceid: '',
    affectedcountries: [
      { iso2: 'IN', iso3: 'IND', countryname: 'India' },
      { iso2: 'NP', iso3: 'NPL', countryname: 'Nepal' },
    ],
    Class: 'Point_Centroid',
    polygonlabel: 'Centroid',
    ...fields,
  },
});

/** A GDACS that serves `state.features`, with statistics that can disagree. */
function gdacs(state) {
  const urls = [];
  return {
    urls,
    async fetchImpl(url) {
      urls.push(url);
      if (state.down) throw new Error('offline');
      if (url.includes('/statistic?')) {
        const details = (state.listed ?? state.features).map(
          ({ properties }) => properties,
        );
        return new Response(JSON.stringify({ total: details.length, details }));
      }
      const page = Number(new URL(url).searchParams.get('pageNumber'));
      const features = state.features.slice((page - 1) * 100, page * 100);
      return features.length
        ? new Response(JSON.stringify({ type: 'FeatureCollection', features }))
        : new Response(null, { status: 204 });
    },
  };
}

test('a feature keeps its score, point, countries and official report link', () => {
  const record = gdacsRecord(feature());
  assert.equal(record.key, 'GDACS:FL:1');
  assert.equal(record.title, 'Flood');
  assert.equal(record.sourceEventAlertScore, 2);
  assert.deepEqual(record.countryLabels, ['India', 'Nepal']);
  assert.equal(record.sourcePoints[0].longitude, 10.5);
  assert.equal(
    record.observations[0].sourceLink,
    'https://www.gdacs.org/report.aspx?eventid=1&episodeid=3&eventtype=FL',
  );
  const { records } = normalizePilot({
    scope: 'local-healthscope-pilot',
    schema: 2,
    records: [record],
  });
  assert.equal(records.length, 1);
  assert.equal(records[0].sourcePoints.length, 1);
});

test('missing or odd fields stay unknown, and an event without identity is refused', () => {
  const record = gdacsRecord(
    feature(1, { alertscore: null, iso3: 'Z07', affectedcountries: null }),
  );
  assert.equal(record.sourceEventAlertScore, null);
  assert.deepEqual(record.countryLabels, ['India, Nepal']);
  assert.deepEqual(record.countries, []);
  assert.equal(gdacsRecord(feature('x')), null);
  assert.equal(gdacsRecord(feature(1, { eventtype: 'ZZ' })), null);
  assert.equal(gdacsRecord(null), null);
});

test('events are read again only after 15 minutes, and concurrent readers share a retrieval', async () => {
  let time = START;
  const state = { features: [feature(1)] };
  const { urls, fetchImpl } = gdacs(state);
  const service = createGdacsService({ fetchImpl, now: () => time });
  const [first, second] = await Promise.all([service.get(), service.get()]);
  assert.equal(first, second);
  assert.equal(urls.length, 2);
  assert.match(urls[0], /alertlevel=red;orange&fromDate=2026-11-22&toDate=2026-12-23/);
  state.features = [feature(2)];
  time += GDACS_TTL - 1;
  assert.equal((await service.get()).records[0].key, 'GDACS:FL:1');
  time += 1;
  assert.equal((await service.get()).records[0].key, 'GDACS:FL:2');
});

test('every page is read, and an empty list is a valid answer', async () => {
  const many = Array.from({ length: 150 }, (_, i) => feature(i + 1));
  const full = createGdacsService({
    ...gdacs({ features: many }),
    now: () => START,
  });
  assert.equal((await full.get()).records.length, 150);
  const none = createGdacsService({
    ...gdacs({ features: [] }),
    now: () => START,
  });
  assert.deepEqual((await none.get()).records, []);
});

test('an incomplete or failed retrieval keeps the last events and says so', async () => {
  let time = START;
  const state = { features: [feature(1)] };
  const service = createGdacsService({ ...gdacs(state), now: () => time });
  await service.get();
  time += GDACS_TTL;
  for (const change of [
    { features: [feature(2)], listed: [feature(2), feature(3)] },
    { features: [feature(2), feature(2)], listed: null },
    { down: true },
  ]) {
    Object.assign(state, change);
    const result = await service.get();
    assert.equal(result.stale, true);
    assert.equal(result.records[0].key, 'GDACS:FL:1');
    assert.equal(result.source.retrievedAt, new Date(START).toISOString());
  }
  Object.assign(state, { down: false, features: [feature(4)], listed: null });
  const recovered = await service.get();
  assert.equal(recovered.stale, false);
  assert.equal(recovered.records[0].key, 'GDACS:FL:4');
});

test('the last retrieval survives a restart, and a damaged file is ignored', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'hs-gdacs-'));
  t.after(() => rm(directory, { recursive: true }));
  const cachePath = join(directory, 'cache', 'gdacs-live.json');
  const state = { features: [feature(1)] };
  const options = { ...gdacs(state), cachePath };
  await createGdacsService({ ...options, now: () => START }).get();
  assert.equal(JSON.parse(await readFile(cachePath, 'utf8')).version, 1);
  state.down = true;
  const later = () => START + GDACS_TTL;
  const restarted = await createGdacsService({ ...options, now: later }).get();
  assert.equal(restarted.stale, true);
  assert.equal(restarted.records.length, 1);
  await writeFile(cachePath, '{"version":1}');
  await assert.rejects(createGdacsService({ ...options, now: later }).get());
});

test('the route answers only the local dashboard, and reports a failure as 503', async () => {
  const setup = (enabled, service) => {
    const handlers = [];
    healthScopeGdacsPlugin({ enabled, service }).configureServer({
      middlewares: { use: (handler) => handlers.push(handler) },
    });
    return handlers;
  };
  assert.equal(setup(false).length, 0);
  const local = {
    method: 'GET',
    url: '/api/healthscope/gdacs',
    headers: { host: '127.0.0.1:4174', 'x-healthscope-local-pilot': '1' },
    socket: { localAddress: '127.0.0.1', remoteAddress: '127.0.0.1' },
  };
  const ask = async (service, request = local) => {
    const [handler] = setup(true, service);
    const result = { passed: false };
    await handler(
      request,
      {
        writeHead: (status) => (result.status = status),
        end: (body) => (result.body = JSON.parse(body)),
      },
      () => (result.passed = true),
    );
    return result;
  };
  const working = { get: async () => ({ records: [] }) };
  assert.deepEqual((await ask(working)).body, { records: [] });
  assert.equal((await ask(working, { ...local, method: 'POST' })).passed, true);
  assert.equal(
    (await ask(working, { ...local, headers: { host: 'elsewhere.test' } }))
      .passed,
    true,
  );
  const failing = { get: () => Promise.reject(new Error('secret detail')) };
  const failed = await ask(failing);
  assert.equal(failed.status, 503);
  assert.doesNotMatch(JSON.stringify(failed.body), /secret/);
});
