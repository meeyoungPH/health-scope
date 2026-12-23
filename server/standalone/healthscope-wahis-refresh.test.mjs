import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { createProjectionReader } from './healthscope-local.js';
import {
  createWahisRefresh,
  healthScopeWahisRefreshPlugin,
  wahisStatus,
} from './healthscope-wahis-refresh.js';

const line = (value) => `Reading workbook\n${JSON.stringify(value)}\n`;

test('the import result is bounded and anything else is refused', () => {
  assert.deepEqual(
    wahisStatus(
      line({
        state: 'held',
        exportDate: '2026-12-15',
        heldFile: 'infur_20261217.xlsx',
        reason: 'x'.repeat(400),
        unknownDiseases: ['New disease', 4, ''],
        path: 'C:/somewhere/private',
      }),
    ),
    {
      state: 'held',
      exportDate: '2026-12-15',
      heldFile: 'infur_20261217.xlsx',
      reason: 'x'.repeat(300),
      unknownDiseases: ['New disease'],
    },
  );
  assert.throws(() => wahisStatus('Traceback'));
  assert.throws(() => wahisStatus(line({ state: 'other' })));
});

test('checks share one run, and a failed one keeps the last known date', async (t) => {
  t.mock.method(console, 'warn', () => {});
  let runs = 0;
  let output = line({ state: 'updated', exportDate: '2026-12-17' });
  const service = createWahisRefresh({
    run: async () => {
      runs++;
      if (!output) throw new Error('py is missing');
      return output;
    },
    now: () => Date.parse('2026-12-23T00:00:00Z'),
  });
  await Promise.all([service.check(), service.check()]);
  assert.equal(runs, 1);
  assert.equal(service.status().state, 'updated');
  output = null;
  const failed = await service.check();
  assert.equal(failed.state, 'unavailable');
  assert.equal(failed.exportDate, '2026-12-17');
  assert.equal(failed.checkedAt, '2026-12-23T00:00:00.000Z');
});

test('the check runs only for an enabled loopback server with the script', () => {
  const setup = (options, host = '127.0.0.1') => {
    let checks = 0;
    const handlers = [];
    healthScopeWahisRefreshPlugin({
      service: { check: () => checks++, status: () => ({ state: 'current' }) },
      ...options,
    }).configureServer({
      config: { server: { host } },
      middlewares: { use: (handler) => handlers.push(handler) },
    });
    return { checks, handlers };
  };
  assert.equal(setup({ installed: true }).checks, 0);
  assert.equal(setup({ enabled: true, installed: false }).checks, 0);
  assert.equal(setup({ enabled: true, installed: true }, '0.0.0.0').checks, 0);
  const { checks, handlers } = setup({ enabled: true, installed: true });
  assert.equal(checks, 1);
  const local = {
    method: 'GET',
    url: '/api/healthscope/wahis-status',
    headers: { host: '127.0.0.1:4174', 'x-healthscope-local-pilot': '1' },
    socket: { localAddress: '127.0.0.1', remoteAddress: '127.0.0.1' },
  };
  let body;
  const res = { writeHead() {}, end: (value) => (body = JSON.parse(value)) };
  handlers[0](local, res, assert.fail);
  assert.deepEqual(body, { state: 'current' });
  let passed = false;
  handlers[0]({ ...local, headers: { host: 'elsewhere.test' } }, res, () => {
    passed = true;
  });
  assert.equal(passed, true);
});

test('a projection is served only when its hash is approved', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'wahis-'));
  t.after(() => rm(folder, { recursive: true }));
  const file = (name) => pathToFileURL(join(folder, name));
  const hash = (value) => createHash('sha256').update(value).digest('hex');
  const options = {
    projection: file('projection.json'),
    automaticApproval: file('approval.json'),
    reviewedDigest: hash('reviewed'),
  };
  const read = createProjectionReader(options);
  await writeFile(options.projection, 'tampered');
  await assert.rejects(read());
  await writeFile(options.projection, 'reviewed');
  assert.equal(String(await read()), 'reviewed');
  await writeFile(options.projection, 'automatic');
  // Between the two writes of an import, the verified bytes stay in use.
  assert.equal(String(await read()), 'reviewed');
  await assert.rejects(createProjectionReader(options)());
  await writeFile(
    options.automaticApproval,
    JSON.stringify({ projection_sha256: hash('automatic') }),
  );
  assert.equal(String(await read()), 'automatic');
});
