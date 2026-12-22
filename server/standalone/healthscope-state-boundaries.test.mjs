import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import {
  createStateBoundaryService,
  healthScopeStateBoundaryPlugin,
  parseStateBoundaryRequest,
} from './healthscope-state-boundaries.js';

const endpoint = '/api/healthscope/state-boundaries';
const world = { detail: 'world', bounds: [-180, -90, 180, 90] };
const parse = (query) => parseStateBoundaryRequest(new URLSearchParams(query));

test('validates detail, antimeridian and bounds before source access', () => {
  assert.deepEqual(parse(''), world);
  assert.deepEqual(parse('detail=local&bounds=177,-20,-179,-14'), {
    detail: 'local',
    bounds: [177, -20, -179, -14],
  });
  for (const query of [
    'path=secret',
    'detail=%2E%2E',
    'detail=local',
    'detail=world&detail=local',
    'bounds=-181,-1,1,1',
    'bounds=0,0,0,1',
    'bounds=180,0,-180,1',
    'bounds=-1,-1,1,91',
    'bounds=0x01,-1,2,1',
    'bounds=NaN,-1,2,1',
    'bounds=0,-1,2,1&bounds=0,-1,2,1',
  ])
    assert.throws(() => parse(query), { status: 400 }, query);
  assert.throws(() => parse('detail=local&bounds=0,0,8.1,8'), {
    status: 413,
    fallbackDetail: 'regional',
  });
  assert.throws(() => parse('detail=regional&bounds=0,0,39,31'), {
    status: 413,
    fallbackDetail: 'world',
  });
});

test('coalesces matching windows, cancels abandoned work and retries failures', async () => {
  const firstClient = new AbortController();
  const secondClient = new AbortController();
  const expected = Buffer.from('complete');
  let count = 0;
  let workerSignal;
  let resolveQuery;
  let fail = false;
  const service = createStateBoundaryService({
    query: (_, signal) => {
      count += 1;
      workerSignal = signal;
      if (fail) throw new Error('unavailable');
      return new Promise((resolve, reject) => {
        resolveQuery = resolve;
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        });
      });
    },
  });
  const a = service.get(world, firstClient.signal);
  const b = service.get(world, secondClient.signal);
  await Promise.resolve();
  firstClient.abort();
  await assert.rejects(a, { name: 'AbortError' });
  assert.equal(workerSignal.aborted, false);
  resolveQuery(expected);
  assert.equal(await b, expected);
  assert.equal(await service.get(world), expected);
  assert.equal(count, 1);

  const local = parse('detail=local&bounds=0,0,3,3');
  const abandonedClient = new AbortController();
  const abandoned = service.get(local, abandonedClient.signal);
  await Promise.resolve();
  abandonedClient.abort();
  await assert.rejects(abandoned, { name: 'AbortError' });
  assert.equal(workerSignal.aborted, true);
  fail = true;
  await assert.rejects(service.get(local), /unavailable/);
  fail = false;
  const retried = service.get(local);
  await Promise.resolve();
  resolveQuery(expected);
  assert.equal(await retried, expected);
  assert.equal(count, 4);
});

test('limits concurrent workers and expires cached responses', async () => {
  let time = 0;
  const started = [];
  const release = [];
  const service = createStateBoundaryService({
    now: () => time,
    query: (request) => {
      started.push(request);
      return new Promise((resolve) => release.push(resolve));
    },
  });
  const expected = Buffer.from('complete');
  const a = service.get(world);
  const b = service.get(parse('detail=local&bounds=0,0,3,3'));
  const regional = parse('detail=regional&bounds=0,0,20,20');
  await assert.rejects(service.get(regional), { status: 503 });
  assert.equal(started.length, 2);
  release[0](expected);
  release[1](expected);
  await Promise.all([a, b]);
  assert.equal(await service.get(world), expected);
  assert.equal(started.length, 2);
  time = 60_001;
  const expired = service.get(world);
  await Promise.resolve();
  assert.equal(started.length, 3);
  release[2](expected);
  await expired;
});

function handler(plugin, host = '127.0.0.1') {
  let middleware;
  plugin.configureServer({
    config: { server: { host } },
    middlewares: {
      use: (route) => {
        middleware = route;
      },
    },
  });
  return middleware;
}

function response() {
  const res = new EventEmitter();
  res.writeHead = (status, headers) => Object.assign(res, { status, headers });
  res.end = (body) => {
    res.body = body;
  };
  return res;
}

const localRequest = (headers = {}, other = {}) => ({
  method: 'GET',
  url: endpoint,
  headers: {
    host: '127.0.0.1:4174',
    'x-healthscope-local-pilot': '1',
    ...headers,
  },
  socket: { remoteAddress: '127.0.0.1', localAddress: '127.0.0.1' },
  ...other,
});

test('route is opt-in, loopback-only, same-site and returns complete gzip or JSON', async () => {
  let accesses = 0;
  const json = '{"complete":true}';
  const compressed = gzipSync(json);
  const plugin = healthScopeStateBoundaryPlugin({
    enabled: true,
    service: {
      get: (query) => {
        assert.deepEqual(query, world);
        accesses += 1;
        return compressed;
      },
    },
  });
  assert.equal(handler(plugin, '0.0.0.0'), undefined);
  assert.equal(handler(healthScopeStateBoundaryPlugin()), undefined);
  const route = handler(plugin);
  const unexpected = () => assert.fail('Unexpected fallthrough');
  for (const req of [
    localRequest({ 'x-healthscope-local-pilot': undefined }),
    localRequest({ origin: 'http://example.com' }),
    localRequest({ 'sec-fetch-site': 'cross-site' }),
    localRequest({}, { method: 'POST' }),
    localRequest(
      {},
      { socket: { remoteAddress: '10.0.0.1', localAddress: '127.0.0.1' } },
    ),
  ]) {
    const res = response();
    await route(req, res, unexpected);
    assert.equal(res.status, 403);
  }
  const bad = response();
  await route(
    localRequest({}, { url: `${endpoint}?bounds=0,0,0,0` }),
    bad,
    unexpected,
  );
  assert.equal(bad.status, 400);
  const tooWide = response();
  await route(
    localRequest({}, { url: `${endpoint}?detail=local&bounds=0,0,20,20` }),
    tooWide,
    unexpected,
  );
  assert.equal(tooWide.status, 413);
  assert.equal(JSON.parse(tooWide.body).fallbackDetail, 'regional');
  assert.equal(accesses, 0);
  const gz = response();
  await route(
    localRequest({ 'accept-encoding': 'gzip, deflate, br' }),
    gz,
    unexpected,
  );
  assert.equal(gz.status, 200);
  assert.equal(gz.body, compressed);
  assert.equal(gz.headers['Content-Encoding'], 'gzip');
  assert.equal(gz.headers['Cache-Control'], 'no-store');
  const raw = response();
  await route(localRequest({ 'accept-encoding': 'gzip;q=0' }), raw, unexpected);
  assert.equal(raw.status, 200);
  assert.equal(raw.body.toString(), json);
  assert.equal(raw.headers['Content-Encoding'], undefined);
});

test('route gives a generic unavailable status when the verified source is missing', async () => {
  const route = handler(
    healthScopeStateBoundaryPlugin({
      enabled: true,
      service: {
        get: () => {
          throw new Error('private source path');
        },
      },
    }),
  );
  const res = response();
  await route(localRequest(), res, () => assert.fail('Unexpected fallthrough'));
  assert.equal(res.status, 503);
  assert.match(res.body, /Verified State boundary data is unavailable/);
  assert.doesNotMatch(res.body, /private source path/);
});
