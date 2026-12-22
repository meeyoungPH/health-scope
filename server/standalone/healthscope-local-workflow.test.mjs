import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { isLocalHealthScopeRequest } from './healthscope-local.js';
import { createLocalWorkflow } from './healthscope-local-workflow.js';

const prefix = '/api/healthscope/local-workflow';
const eligible = 'WAHIS:1';
const stable = 'WAHIS:2';
const hazard = 'GDACS:FL:3';
const unrelated = 'WAHIS:4';
const event = (key) => `/events/${encodeURIComponent(key)}`;

function initialProjection() {
  return {
    schema: 1,
    scope: 'synthetic-workflow-fixture',
    batch: 'test-batch',
    sources: {
      WAHIS: { attribution: 'Test WAHIS' },
      GDACS: { attribution: 'Test GDACS' },
    },
    records: [
      {
        key: eligible,
        source: 'WAHIS',
        status: 'On-going',
        screening: 'Not reviewed',
        relevance: {
          relatedEventKeys: [stable],
          relationshipBasis: 'Test relation',
        },
      },
      { key: stable, source: 'WAHIS', status: 'Stable', relevance: {} },
      {
        key: hazard,
        source: 'GDACS',
        status: 'Current status unconfirmed',
        relevance: null,
      },
      { key: unrelated, source: 'WAHIS', status: 'On-going', relevance: null },
    ],
  };
}

async function service(databasePath, projection) {
  const workflow = createLocalWorkflow({
    databasePath,
    isLocalRequest: isLocalHealthScopeRequest,
    loadProjection: async () => structuredClone(projection),
  });
  const server = createServer((req, res) => {
    void workflow.handle(req, res, () => {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end('{"error":"Unknown API route"}');
    });
  });
  server.once('close', workflow.close);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;

  async function send(
    path,
    { session, method = 'GET', body, headers, stream } = {},
  ) {
    const res = await fetch(`${origin}${prefix}${path}`, {
      method,
      headers: {
        'X-HealthScope-Local-Pilot': '1',
        ...(session && {
          Cookie: session.cookie,
          'X-HealthScope-CSRF': session.csrf,
        }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...headers,
      },
      ...(stream
        ? { body: stream, duplex: 'half' }
        : { body: JSON.stringify(body) }),
    });
    return { status: res.status, headers: res.headers, data: await res.json() };
  }

  async function signIn(accountId, session) {
    const response = await send('/session', {
      method: 'POST',
      body: { accountId },
      session,
    });
    assert.equal(response.status, 200);
    assert.equal(response.data.session.account.id, accountId);
    const setCookie = response.headers.get('set-cookie');
    assert.match(
      setCookie,
      /Path=\/api\/healthscope\/local-workflow; Max-Age=28800; HttpOnly; SameSite=Strict$/,
    );
    return {
      cookie: setCookie.split(';')[0],
      csrf: response.data.session.csrfToken,
    };
  }

  function close() {
    return new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
  return { send, signIn, close };
}

async function testStore(t) {
  const directory = await mkdtemp(join(tmpdir(), 'healthscope-workflow-'));
  const database = join(directory, 'local-workflow.sqlite');
  t.after(async () => {
    for (const suffix of ['', '-journal', '-wal', '-shm'])
      await rm(`${database}${suffix}`, { force: true });
    await rmdir(directory);
  });
  return database;
}

test('loopback sessions restrict sources, leadership eligibility, writes and request origin', async (t) => {
  const path = await testStore(t);
  const { send, signIn, close } = await service(path, initialProjection());
  try {
    const discovery = await send('/session');
    assert.equal(discovery.data.mode, 'local-test');
    assert.equal(discovery.data.cdcSignInConnected, false);
    assert.equal(discovery.data.session, null);
    assert.match(discovery.headers.get('cache-control'), /no-store/);
    assert.equal((await send('/snapshot')).status, 401);
    const analyst = await signIn('analyst-a');
    const leader = await signIn('leadership');
    const restricted = await signIn('restricted-analyst');

    assert.equal(
      (
        await send('/snapshot', {
          session: { ...analyst, csrf: 'x'.repeat(43) },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await send('/snapshot', {
          session: { ...analyst, cookie: 'healthscope_local_test=fake' },
        })
      ).status,
      401,
    );
    assert.equal(
      (await send('/session', { headers: { Origin: 'http://localhost:5000' } }))
        .status,
      404,
    );
    assert.equal(
      (await send('/session', { headers: { 'Sec-Fetch-Site': 'cross-site' } }))
        .status,
      404,
    );
    assert.equal(
      (
        await send('/session', {
          headers: { 'X-Forwarded-Host': 'external.invalid' },
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await send('/session', {
          headers: { 'X-HealthScope-Local-Pilot': '0' },
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await send('/session', {
          method: 'POST',
          body: { accountId: 'external-user' },
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await send('/session', {
          method: 'POST',
          body: { accountId: 'leadership', role: 'analyst' },
        })
      ).status,
      400,
    );
    const unrestricted = await send('/snapshot', { session: analyst });
    assert.equal(unrestricted.data.records.length, 4);
    const restrictedSnapshot = await send('/snapshot', { session: restricted });
    assert.deepEqual(Object.keys(restrictedSnapshot.data.sources), ['WAHIS']);
    assert.equal(
      restrictedSnapshot.data.records.some((row) => row.source === 'GDACS'),
      false,
    );
    assert.equal(
      (await send(event(hazard), { session: restricted })).status,
      404,
    );
    assert.equal(
      (
        await send(`${event(hazard)}/notes`, {
          session: restricted,
          method: 'POST',
          body: { text: 'Test' },
        })
      ).status,
      404,
    );
    assert.equal(
      (await send(event('WAHIS:999999'), { session: analyst })).status,
      404,
    );
    assert.equal((await send('/events/%zz', { session: analyst })).status, 404);
    assert.equal(
      (await send('/events/%2fetc', { session: analyst })).status,
      404,
    );

    const leadershipSnapshot = await send('/snapshot', { session: leader });
    assert.deepEqual(
      leadershipSnapshot.data.records.map(({ key }) => key),
      [eligible],
    );
    assert.deepEqual(
      leadershipSnapshot.data.records[0].relevance.relatedEventKeys,
      [],
    );
    assert.equal(
      (await send(event(unrelated), { session: leader })).status,
      404,
    );
    assert.equal((await send(event(stable), { session: leader })).status, 404);
    assert.equal(
      (
        await send(`${event(eligible)}/notes`, {
          session: leader,
          method: 'POST',
          body: { text: 'Test', role: 'analyst' },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await send(`${event(eligible)}/decision`, {
          session: leader,
          method: 'PUT',
          body: { status: 'Monitor', rationale: 'Test', revision: 0 },
        })
      ).status,
      403,
    );
    assert.deepEqual(
      (await send(event(eligible), { session: analyst })).data.history,
      [],
    );

    const replacement = await signIn('analyst-b', analyst);
    assert.equal((await send('/snapshot', { session: analyst })).status, 401);
    assert.equal(
      (
        await send('/snapshot', {
          session: { ...replacement, csrf: analyst.csrf },
        })
      ).status,
      403,
    );
    assert.equal(
      (await send('/session', { method: 'DELETE', session: replacement }))
        .status,
      200,
    );
    assert.equal(
      (await send('/snapshot', { session: replacement })).status,
      401,
    );
  } finally {
    await close();
  }
});

test('annotations retain actor, author-only revisions and separate source state through restart', async (t) => {
  const path = await testStore(t);
  const projection = initialProjection();
  let app = await service(path, projection);
  try {
    const analystA = await app.signIn('analyst-a');
    const analystB = await app.signIn('analyst-b');
    const leader = await app.signIn('leadership');
    const decision = (status, rationale, revision, session) =>
      app.send(`${event(eligible)}/decision`, {
        method: 'PUT',
        session,
        body: { status, rationale, revision },
      });
    const notes = `${event(eligible)}/notes`;
    assert.equal((await decision('Monitor', '   ', 0, analystA)).status, 400);
    assert.equal((await decision('Other', 'Test', 0, analystA)).status, 400);
    assert.equal(
      (await decision('Monitor', 'x'.repeat(1001), 0, analystA)).status,
      400,
    );
    assert.equal(
      (
        await app.send(notes, {
          method: 'POST',
          session: analystA,
          body: { text: null },
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await app.send(notes, {
          method: 'POST',
          session: analystA,
          body: { text: 'test', author: { id: 'analyst-b' } },
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await app.send(notes, {
          method: 'POST',
          session: analystA,
          body: { text: 'x'.repeat(18000) },
        })
      ).status,
      413,
    );
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('{"text":"'));
        controller.enqueue(encoder.encode('x'.repeat(17000)));
        controller.enqueue(encoder.encode('"}'));
        controller.close();
      },
    });
    assert.equal(
      (
        await app.send(notes, {
          method: 'POST',
          session: analystA,
          stream,
          headers: { 'Content-Type': 'application/json' },
        })
      ).status,
      413,
    );
    assert.deepEqual(
      (await app.send(event(eligible), { session: analystA })).data.history,
      [],
    );

    const first = await decision(
      'Pending review',
      'Test rationale',
      0,
      analystA,
    );
    assert.equal(first.data.decision.author.id, 'analyst-a');
    assert.match(first.data.decision.recordedAt, /^\d{4}-\d\d-\d\dT.*Z$/);
    const simultaneous = await Promise.all([
      decision('Monitor', 'Test analyst A', 1, analystA),
      decision('Escalate', 'Test analyst B', 1, analystB),
    ]);
    assert.deepEqual(
      simultaneous.map(({ status }) => status).sort(),
      [200, 409],
    );
    assert.equal(
      (await decision('Escalate', 'Shared decision edit', 2, analystB)).data
        .decision.author.id,
      'analyst-b',
    );
    assert.equal(
      (await app.send(event(hazard), { session: leader })).status,
      404,
    );

    const noteText = '<img src=x onerror="alert(1)"> Test text';
    const created = await app.send(notes, {
      method: 'POST',
      session: analystA,
      body: { text: noteText },
    });
    assert.equal(created.data.notes[0].text, noteText);
    const noteId = created.data.notes[0].id;
    const edit = (session, revision) => ({
      method: 'PUT',
      session,
      body: { text: 'Synthetic edited note', revision },
    });
    assert.equal(
      (await app.send(`${notes}/${noteId}`, edit(analystB, 1))).status,
      403,
    );
    assert.equal(
      (await app.send(`${notes}/${noteId}`, edit(leader, 1))).status,
      403,
    );
    assert.equal(
      (await app.send(`${event(hazard)}/notes/${noteId}`, edit(analystA, 1)))
        .status,
      404,
    );
    assert.equal(
      (await app.send(`${notes}/${noteId}`, edit(analystA, 1))).data.notes[0]
        .revision,
      2,
    );
    assert.equal(
      (await app.send(`${notes}/${noteId}`, edit(analystA, 1))).status,
      409,
    );
    assert.equal(
      (
        await app.send(notes, {
          method: 'POST',
          session: analystB,
          body: { text: 'Another synthetic note' },
        })
      ).data.notes.length,
      2,
    );
    const leaderDetails = await app.send(event(eligible), { session: leader });
    assert.equal(leaderDetails.data.decision.status, 'Escalate');
    assert.equal(leaderDetails.data.notes.length, 2);
    assert.equal(leaderDetails.data.history.length, 6);
    assert.equal(leaderDetails.data.history[0].author.id, 'analyst-a');

    const dismissed = await decision('Dismiss', 'Test dismissal', 3, analystB);
    assert.equal(dismissed.data.decision.status, 'Dismiss');
    assert.equal(
      (await app.send(event(eligible), { session: leader })).status,
      404,
    );
    const leadershipAfterDismiss = await app.send('/snapshot', {
      session: leader,
    });
    assert.deepEqual(leadershipAfterDismiss.data.records, []);
    assert.deepEqual(leadershipAfterDismiss.data.workflow, {});
    const analystAfterDismiss = await app.send('/snapshot', {
      session: analystA,
    });
    assert.equal(
      analystAfterDismiss.data.workflow[eligible].decision.status,
      'Dismiss',
    );
    assert.equal(analystAfterDismiss.data.records[0].screening, 'Not reviewed');

    await app.close();
    projection.records[0].status = 'Resolved';
    projection.batch = 'refreshed-fixture';
    app = await service(path, projection);
    assert.equal(
      (await app.send('/snapshot', { session: analystA })).status,
      401,
    );
    const afterRestart = await app.signIn('analyst-a');
    const reopened = await app.send(event(eligible), { session: afterRestart });
    assert.equal(reopened.data.decision.status, 'Dismiss');
    assert.equal(reopened.data.notes[0].author.id, 'analyst-a');
    assert.equal(reopened.data.notes[0].revision, 2);
    assert.equal(reopened.data.history.length, 7);
    assert.equal(
      reopened.data.history.find((item) => item.kind === 'note').text,
      noteText,
    );
    const snapshot = await app.send('/snapshot', { session: afterRestart });
    assert.equal(snapshot.data.records[0].status, 'Resolved');
    assert.equal(snapshot.data.records[0].screening, 'Not reviewed');
    assert.equal(snapshot.data.workflow[eligible].decision.status, 'Dismiss');
    assert.equal(
      (
        await decision(
          'Escalate',
          'Test survives independent source status',
          4,
          afterRestart,
        )
      ).status,
      200,
    );
    const refreshedLeader = await app.signIn('leadership');
    assert.equal(
      (await app.send(event(eligible), { session: refreshedLeader })).status,
      404,
    );
    projection.records[0].status = 'On-going';
    assert.equal(
      (await app.send(event(eligible), { session: refreshedLeader })).data.notes
        .length,
      2,
    );
  } finally {
    await app.close();
  }
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const db = new DatabaseSync(path);
  try {
    assert.throws(
      () => db.exec('UPDATE workflow_log SET body = body'),
      /append only/,
    );
    assert.throws(() => db.exec('DELETE FROM workflow_log'), /append only/);
    assert.equal(
      db.prepare('SELECT COUNT(*) AS entries FROM workflow_log').get().entries,
      8,
    );
  } finally {
    db.close();
  }
});

test('workflow refuses an unrelated SQLite database without changing its schema', async (t) => {
  const path = await testStore(t);
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const unrelatedDb = new DatabaseSync(path);
  unrelatedDb.exec(
    "CREATE TABLE other_data (value TEXT); INSERT INTO other_data VALUES ('unchanged');",
  );
  unrelatedDb.close();
  const { send, signIn, close } = await service(path, initialProjection());
  try {
    const analyst = await signIn('analyst-a');
    assert.equal((await send('/snapshot', { session: analyst })).status, 503);
  } finally {
    await close();
  }
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(
      db.prepare('SELECT value FROM other_data').get().value,
      'unchanged',
    );
    assert.deepEqual(
      db
        .prepare('SELECT name FROM sqlite_schema')
        .all()
        .map(({ name }) => name),
      ['other_data'],
    );
  } finally {
    db.close();
  }
});
