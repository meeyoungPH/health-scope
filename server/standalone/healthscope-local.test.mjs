import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { healthScopeLocalPilotPlugin } from './healthscope-local.js';
import { apiNotFoundPlugin } from './api-not-found.js';

const path = '/api/healthscope/local-pilot';

// The pinned projection is built locally into .gev-cache and never committed,
// so a fresh checkout has nothing for this route to serve.
const projectionCached = existsSync(
  new URL('../../.gev-cache/healthscope/wahis-2026-pilot.json', import.meta.url),
);

test('local route serves the pinned 2026 WAHIS collection with independent activity states', {
  skip: !projectionCached && 'no local WAHIS projection in .gev-cache',
}, async () => {
  const [handler] = setup({ enabled: true, bind: '127.0.0.1' });
  let status;
  let headers;
  let payload;
  await handler(
    {
      method: 'GET', url: path,
      headers: { host: '127.0.0.1:4174', 'x-healthscope-local-pilot': '1' },
      socket: { localAddress: '127.0.0.1', remoteAddress: '127.0.0.1' },
    },
    {
      writeHead(code, values) { status = code; headers = values; },
      end(bytes) { payload = JSON.parse(bytes); },
    },
    () => assert.fail('Authorized local request should reach the projection'),
  );
  assert.equal(status, 200);
  assert.equal(headers['Cache-Control'], 'no-store');
  assert.equal(payload.schema, 2);
  assert.equal(new Set(payload.records.map((row) => row.key)).size, payload.records.length);
  const wahis = payload.records.filter((row) => row.source === 'WAHIS');
  assert.ok(wahis.length > 0);
  for (const event of wahis) {
    assert.equal(event.sourceCoverage.eligibilityCutoff, '2026-01-01');
    assert.ok(['active', 'historical', 'uncertain'].includes(event.activityState));
    const ids = event.sourcePoints.map((point) => point.outbreakId);
    assert.equal(new Set(ids).size, ids.length);
    for (const point of event.sourcePoints) {
      assert.ok(['active', 'historical', 'uncertain'].includes(point.activityState));
      if (point.outbreakEndDate || event.status === 'Resolved')
        assert.equal(point.activityState, 'historical');
    }
  }
});

function setup({ enabled, bind, workflowEnabled }) {
  const middleware = [];
  const plugin = healthScopeLocalPilotPlugin({ enabled, workflowEnabled });
  plugin.configureServer({
    config: { server: { host: bind } },
    middlewares: { use: (handler) => middleware.push(handler) },
  });
  return middleware;
}

test('pilot endpoint is disabled by default and requires a loopback dev bind', () => {
  assert.equal(setup({ bind: 'localhost' }).length, 0);
  assert.equal(setup({ enabled: true, bind: true }).length, 0);
  assert.equal(setup({ enabled: true, bind: '0.0.0.0' }).length, 0);
  assert.equal(setup({ enabled: true, bind: '127.0.0.1' }).length, 1);
  assert.equal(setup({ enabled: true, bind: '::1' }).length, 1);
  assert.equal(setup({ workflowEnabled: true, bind: '127.0.0.1' }).length, 0);
  assert.equal(
    setup({ enabled: true, workflowEnabled: true, bind: true }).length,
    0,
  );
  assert.equal(healthScopeLocalPilotPlugin().configurePreviewServer, undefined);
});

test('obsolete workflow flag does not expose session, snapshot, or notes routes', async () => {
  const [handler] = setup({
    enabled: true,
    workflowEnabled: true,
    bind: '127.0.0.1',
  });
  const request = {
    method: 'GET',
    headers: { host: '127.0.0.1:4174', 'x-healthscope-local-pilot': '1' },
    socket: { localAddress: '127.0.0.1', remoteAddress: '127.0.0.1' },
  };
  let fallback;
  apiNotFoundPlugin().configureServer({
    middlewares: {
      use(prefix, middleware) {
        assert.equal(prefix, '/api');
        fallback = middleware;
      },
    },
  });
  for (const [method, suffix] of [
    ['GET', 'session'],
    ['GET', 'snapshot'],
    ['GET', 'events/WAHIS%3A10'],
    ['POST', 'events/WAHIS%3A10/notes'],
    ['PUT', 'events/WAHIS%3A10/decision'],
    ['PUT', 'events/WAHIS%3A10/notes/test'],
  ]) {
    const req = {
      ...request,
      method,
      url: `/api/healthscope/local-workflow/${suffix}`,
    };
    let status;
    let body;
    const res = {
      writeHead: (value) => {
        status = value;
      },
      end: (value) => {
        body = JSON.parse(value);
      },
    };
    await handler(req, res, () => fallback(req, res));
    assert.equal(status, 404, suffix);
    assert.deepEqual(body, { error: 'Unknown API route' });
  }
});

test('usable route is read-only and refuses nonlocal targets and browser origins', async () => {
  const [handler] = setup({ enabled: true, bind: '127.0.0.1' });
  const local = {
    method: 'GET',
    url: path,
    headers: { host: '127.0.0.1:4174', 'x-healthscope-local-pilot': '1' },
    socket: { localAddress: '127.0.0.1', remoteAddress: '127.0.0.1' },
  };
  for (const override of [
    { method: 'POST' },
    { url: `${path}?raw` },
    { headers: { host: '127.0.0.1:4174' } },
    { headers: { ...local.headers, host: 'elsewhere.test' } },
    { headers: { ...local.headers, origin: 'http://localhost:4174' } },
    { headers: { ...local.headers, 'sec-fetch-site': 'cross-site' } },
    { socket: { ...local.socket, remoteAddress: '192.0.2.1' } },
    { socket: { ...local.socket, localAddress: '192.0.2.2' } },
  ]) {
    let passed = false;
    await handler({ ...local, ...override }, {}, () => {
      passed = true;
    });
    assert.equal(passed, true, JSON.stringify(override));
  }
});
