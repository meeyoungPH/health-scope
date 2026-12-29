import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  CDC_NOTICES_URL,
  createTravelNoticesService,
  parseNoticesIndex,
  parseNoticeDetail,
  sourceDate,
} from './healthscope-travel-notices.js';

const row = {
  id: 'global-test',
  level: 2,
  title: 'Global Test',
  summary: 'Current official summary',
  sourceUrl: `${CDC_NOTICES_URL}/level2/global-test`,
};
const index = (ids = ['global-test']) =>
  `<div id="noticeList">${[1, 2, 3, 4].map((level) => `<div id="level${level}"><ul>${level === 2 ? ids.map((id) => `<li><a href="#"><div style="display:none">Country List: Wrongland</div></a><a href="/travel/notices/level2/${id}">Global Test</a><span class="date">December 02, 2026</span><span class="summary">Current official summary</span></li>`).join('') : ''}</ul></div>`).join('')}</div>`;
const detail = `<html><h3>Global Test</h3><h2>Key points&nbsp;</h2><ul><li>Official protective advice for travelers.</li></ul><h3>What is the current situation?</h3><p>The following destinations have increased cases.</p><ul><li>Kenya</li><li>Wallis and Futuna</li></ul><h2>Traveler Information</h2><a>Wrongland</a><p>Page last reviewed: December 02, 2026</p></html>`;
const response = (body) => ({ ok: true, text: async () => body });
test('extracts official index notice, source date and level, never search tags', () => {
  const rows = parseNoticesIndex(index());
  assert.equal(rows.length, 1);
  assert.equal(rows[0].level, 2);
  assert.equal(rows[0].id, 'global-test');
  assert.equal(rows[0].summary, 'Current official summary');
  assert.equal(rows[0].sourceDate, '2026-12-02');
  assert.equal(JSON.stringify(rows).includes('Wrongland'), false);
  assert.equal(sourceDate(null), null);
  assert.equal(sourceDate('unknown'), null);
});
test('details use current-situation list including unlinked destination, not navigation', () => {
  const record = parseNoticeDetail(detail, row);
  assert.deepEqual(record.destinationNames, ['Kenya', 'Wallis and Futuna']);
  assert.equal(record.advice.length, 1);
  assert.equal(record.reviewDate, '2026-12-02');
});
test('nested key-points geography supported while advice lists excluded', () => {
  const html =
    '<html><h3>Global Test</h3><h3>Key points</h3><ul><li>Outbreaks in the following countries:<ul><li>Chad</li><li>Mali</li></ul></li><li>Protect yourself:<ul><li>Wash hands</li></ul></li></ul><h3>More</h3></html>';
  assert.deepEqual(parseNoticeDetail(html, row).destinationNames, [
    'Chad',
    'Mali',
  ]);
});
test('key points keep CDC’s words, and advice a sentence introduces stays apart', () => {
  const html =
    '<html><h3>Global Test</h3><h3>Key points</h3><div><ul><li>Protect yourself by <a href="#">preventing mosquito bites</a>, including using repellent.</li><li>Outbreaks in these countries:<ul><li>Chad</li><li>Mali</li></ul></li><li>If you are pregnant, reconsider travel.<ul><li>Defer vaccination until after delivery.</li></ul></li></ul><p><strong>If you must travel to&nbsp;</strong><strong>Ituri, you should:</strong></p><ul><li>Avoid healthcare facilities.</li></ul><p>For help, email help@example.gov.</p><div class="card mb-2"><p>What is it?</p></div></div><h3>For Clinicians</h3><ul><li>Test patients.</li></ul><h3>What can travelers do to prevent polio?</h3><p>Check your records.</p><ul><li>Get vaccinated.</li></ul><p>Adults may get a booster if they:</p><ul><li>have had the vaccine; and</li><li>have had no booster.</li></ul></html>';
  const record = parseNoticeDetail(html, row);
  assert.deepEqual(record.keyPoints, [
    'Protect yourself by preventing mosquito bites, including using repellent.',
    'Outbreaks in these countries: Chad, Mali',
    'If you are pregnant, reconsider travel. Defer vaccination until after delivery.',
    // A paragraph after the bullets is CDC's too.
    'For help, email help@example.gov.',
  ]);
  assert.deepEqual(record.travelerAdvice, [
    'Avoid healthcare facilities.',
    'Check your records.',
    'Get vaccinated.',
    'Adults may get a booster if they: have had the vaccine; and have had no booster.',
  ]);
});
test('a phone number stays with the office it is for', () => {
  const html =
    '<html><h3>Global Test</h3><h3>Key points</h3><ul><li>Call the Department of State:<ul><li>From the U.S.: +1-888-555-0100</li><li>Elsewhere: +1-202-555-0100</li></ul><p>For a travel restriction, email <a href="#">help@example.gov</a>.</p></li><li>It spreads through:<ul><li>Food that has been rinsed in contaminated water in any country</li><li>Food that was touched by a sick person *</li></ul></li></ul></html>';
  assert.deepEqual(parseNoticeDetail(html, row).keyPoints, [
    'Call the Department of State: From the U.S.: +1-888-555-0100, Elsewhere: +1-202-555-0100. For a travel restriction, email help@example.gov.',
    'It spreads through: Food that has been rinsed in contaminated water in any country; Food that was touched by a sick person',
  ]);
});
test('incomplete detail/index fail rather than replacing previous coverage', () => {
  assert.throws(() =>
    parseNoticesIndex(index().replace('id="level4"', 'id="unknown"')),
  );
  assert.throws(() => parseNoticesIndex(index(['global-test', 'global-test'])));
  assert.throws(() => parseNoticeDetail('<html>Key points</html>', row));
  assert.throws(() => parseNoticeDetail(detail.replace('</html>', ''), row));
  assert.throws(() =>
    parseNoticeDetail(
      detail.replace('<li>Kenya</li><li>Wallis and Futuna</li>', ''),
      row,
    ),
  );
  assert.throws(() =>
    parseNoticesIndex(
      index(['global-test', 'bad']).replace('/level2/bad', '/level2/bad/'),
    ),
  );
  assert.throws(() =>
    parseNoticeDetail(
      detail.replace(
        /<h3>What is the current situation\?<\/h3>[\s\S]*?<h2>Traveler Information/,
        '<h2>Traveler Information',
      ),
      { ...row, id: 'dengue-global' },
    ),
  );
});
test('one cached acquisition; outage preserves complete records and retrieval timestamp', async () => {
  let clock = 1_800_000_000_000,
    fail = false,
    calls = [];
  const service = createTravelNoticesService({
    now: () => clock,
    fetchImpl: async (url, options) => {
      calls.push(url);
      assert.equal(options.redirect, 'error');
      if (fail && url !== CDC_NOTICES_URL) throw new Error('outage');
      return response(url === CDC_NOTICES_URL ? index() : detail);
    },
  });
  const [first, same] = await Promise.all([service.get(), service.get()]);
  assert.deepEqual(first, same);
  assert.equal(calls.length, 2);
  clock += 3_600_001;
  fail = true;
  const stale = await service.get();
  assert.equal(stale.stale, true);
  assert.equal(stale.retrievedAt, first.retrievedAt);
  assert.deepEqual(stale.records, first.records);
  clock += 7 * 24 * 3_600_000;
  await assert.rejects(service.get(), 'a copy over a week old is not shown');
});
test('complete absence retains prior notice as unlisted, never resolved; identity survives level change', async () => {
  let clock = 1_800_000_000_000,
    ids = ['global-test'];
  const service = createTravelNoticesService({
    now: () => clock,
    fetchImpl: async (url) =>
      response(url === CDC_NOTICES_URL ? index(ids) : detail),
  });
  await service.get();
  ids = ['replacement'];
  clock += 3_600_001;
  const result = await service.get();
  assert.equal(
    result.records.find((r) => r.id === 'global-test').status,
    'No longer listed by CDC',
  );
  assert.equal(
    parseNoticesIndex(index().replaceAll('/level2/', '/level3/'))[0].id,
    'global-test',
  );
});
test('untrusted markup is parsed as text, not compiled or executed', () => {
  const record = parseNoticeDetail(
    detail.replace('Kenya', 'Kenya<script>throw new Error("execute")</script>'),
    row,
  );
  assert.deepEqual(record.destinationNames, ['Kenya', 'Wallis and Futuna']);
});
test('failed worker keeps acquisition pending until other workers finish', async () => {
  const releases = [];
  let requests = 0;
  const service = createTravelNoticesService({
    fetchImpl: async (url) => {
      requests++;
      if (url === CDC_NOTICES_URL)
        return response(index(['failed', 'held', 'held-two']));
      if (url.endsWith('/failed')) throw Error('failed');
      return new Promise((resolve) =>
        releases.push(() => resolve(response(detail))),
      );
    },
  });
  const first = service.get().catch(() => null);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  const again = service.get().catch(() => null);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal(requests, 4);
  assert.equal(releases.length, 2);
  releases.forEach((resolve) => resolve());
  await Promise.all([first, again]);
});

const fixtureFetch = async (url) =>
  response(url === CDC_NOTICES_URL ? index() : detail);
async function temporaryCache(t) {
  const directory = await mkdtemp(join(tmpdir(), 'healthscope-travel-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return join(directory, 'snapshot.json');
}

test('one explicit removal does not block valid active notices in the same complete collection', async () => {
  const calls = [];
  const service = createTravelNoticesService({
    fetchImpl: async (url) => {
      calls.push(url);
      return response(
        url === CDC_NOTICES_URL
          ? index(['removed', 'active']).replace(
              'Current official summary</span>',
              'This notice has been removed.</span>',
            )
          : detail,
      );
    },
  });
  const result = await service.get();
  assert.equal(result.complete, true);
  assert.deepEqual(
    result.records.map((r) => [r.id, r.status]),
    [
      ['removed', 'Removed by CDC'],
      ['active', 'Currently listed by CDC'],
    ],
  );
  assert.equal(
    calls.some((url) => url.endsWith('/removed')),
    false,
  );
  assert.equal(
    calls.some((url) => url.endsWith('/active')),
    true,
  );
});

test('explicitly removed index notices need no active detail, and can return as current under the same ID', async () => {
  let clock = 1_800_000_000_000,
    removed = true,
    detailCalls = 0;
  const service = createTravelNoticesService({
    now: () => clock,
    fetchImpl: async (url) => {
      if (url === CDC_NOTICES_URL)
        return response(
          removed
            ? index().replace(
                'Current official summary</span>',
                'This notice has been removed.</span>',
              )
            : index(),
        );
      detailCalls++;
      return response(detail);
    },
  });
  const first = await service.get();
  assert.equal(detailCalls, 0);
  assert.equal(first.records[0].status, 'Removed by CDC');
  assert.deepEqual(first.records[0].destinationNames, []);
  assert.equal(first.records[0].titleScope, null);
  removed = false;
  clock += 3_600_001;
  const restored = await service.get();
  assert.equal(restored.records.length, 1);
  assert.equal(restored.records[0].id, first.records[0].id);
  assert.equal(restored.records[0].status, 'Currently listed by CDC');
  assert.deepEqual(restored.records[0].destinationNames, [
    'Kenya',
    'Wallis and Futuna',
  ]);
  removed = true;
  clock += 3_600_001;
  assert.equal((await service.get()).records[0].status, 'Removed by CDC');
});

test('missing active key points still fail and cannot become an explicit removal', async () => {
  const service = createTravelNoticesService({
    fetchImpl: async (url) =>
      response(
        url === CDC_NOTICES_URL
          ? index()
          : '<html><h3>Global Test</h3><p>Not available</p></html>',
      ),
  });
  await assert.rejects(service.get(), /detail retrieval incomplete/);
});

test('complete snapshots survive restart; an outage preserves saved records, date and bytes', async (t) => {
  const cachePath = await temporaryCache(t);
  const clock = 1_800_000_000_000;
  const first = await createTravelNoticesService({
    cachePath,
    now: () => clock,
    fetchImpl: fixtureFetch,
  }).get();
  const bytes = await readFile(cachePath);
  const restarted = createTravelNoticesService({
    cachePath,
    now: () => clock + 3_600_001,
    fetchImpl: async () => {
      throw new Error('outage');
    },
  });
  const stale = await restarted.get();
  assert.equal(stale.stale, true);
  assert.equal(stale.retrievedAt, first.retrievedAt);
  assert.deepEqual(stale.records, first.records);
  assert.deepEqual(await readFile(cachePath), bytes);
  assert.match(stale.warning, /last complete retrieval/);
});

test('fresh restart uses the saved complete snapshot without refetching', async (t) => {
  const cachePath = await temporaryCache(t);
  const clock = 1_800_000_000_000;
  const first = await createTravelNoticesService({
    cachePath,
    now: () => clock,
    fetchImpl: fixtureFetch,
  }).get();
  let calls = 0;
  const result = await createTravelNoticesService({
    cachePath,
    now: () => clock + 1000,
    fetchImpl: async () => {
      calls++;
      throw new Error('not expected');
    },
  }).get();
  assert.equal(calls, 0);
  assert.deepEqual(result, first);
});

test('corrupt, incomplete, future-dated, duplicate and wrong-origin disk snapshots are rejected', async (t) => {
  const cachePath = await temporaryCache(t);
  const clock = 1_800_000_000_000;
  await createTravelNoticesService({
    cachePath,
    now: () => clock,
    fetchImpl: fixtureFetch,
  }).get();
  const saved = JSON.parse(await readFile(cachePath, 'utf8'));
  const invalid = ['{broken', 'null'];
  for (const change of [
    (v) => {
      v.snapshot.complete = false;
    },
    (v) => {
      v.snapshot.retrievedAt = new Date(clock + 1000).toISOString();
    },
    (v) => {
      v.snapshot.records.push(v.snapshot.records[0]);
    },
    (v) => {
      v.snapshot.records[0].sourceUrl =
        'https://example.com/travel/notices/level2/global-test';
    },
    (v) => {
      v.snapshot.records[0].destinationNames = null;
    },
    (v) => {
      v.snapshot.records[0].sourceDate = '2026-02-30';
    },
  ]) {
    const copy = structuredClone(saved);
    change(copy);
    invalid.push(JSON.stringify(copy));
  }
  for (const bytes of invalid) {
    await writeFile(cachePath, bytes);
    await assert.rejects(
      createTravelNoticesService({
        cachePath,
        now: () => clock,
        fetchImpl: async () => {
          throw new Error('offline');
        },
      }).get(),
      /offline/,
    );
  }
  const recovered = await createTravelNoticesService({
    cachePath,
    now: () => clock,
    fetchImpl: fixtureFetch,
  }).get();
  assert.equal(recovered.complete, true);
});

test('partial refresh cannot replace a disk snapshot, and a later complete retrieval replaces it', async (t) => {
  const cachePath = await temporaryCache(t);
  let clock = 1_800_000_000_000,
    partial = false;
  const service = createTravelNoticesService({
    cachePath,
    now: () => clock,
    fetchImpl: async (url) =>
      response(
        url === CDC_NOTICES_URL
          ? index()
          : partial
            ? '<html>partial</html>'
            : detail,
      ),
  });
  await service.get();
  const bytes = await readFile(cachePath);
  clock += 3_600_001;
  partial = true;
  assert.equal((await service.get()).stale, true);
  assert.deepEqual(await readFile(cachePath), bytes);
  partial = false;
  const result = await service.get();
  assert.equal(result.stale, false);
  assert.equal(
    JSON.parse(await readFile(cachePath, 'utf8')).snapshot.retrievedAt,
    new Date(clock).toISOString(),
  );
});

test('persistence failures are not reported as successful durable retrievals', async (t) => {
  const cachePath = await temporaryCache(t);
  // A regular file cannot serve as the cache parent directory.
  await writeFile(cachePath, 'occupied');
  await assert.rejects(
    createTravelNoticesService({
      cachePath: join(cachePath, 'child.json'),
      fetchImpl: fixtureFetch,
    }).get(),
    /persistence failed/,
  );
});

test('a failed save retains the previous snapshot with an explicit persistence warning', async (t) => {
  const cachePath = await temporaryCache(t);
  let clock = 1_800_000_000_000;
  const service = createTravelNoticesService({
    cachePath,
    now: () => clock,
    fetchImpl: fixtureFetch,
  });
  const first = await service.get();
  await rm(cachePath);
  await mkdir(cachePath);
  clock += 3_600_001;
  const result = await service.get();
  assert.equal(result.stale, true);
  assert.equal(result.retrievedAt, first.retrievedAt);
  assert.match(result.warning, /could not be saved/);
});

test('disappearance after restart stays unlisted and a returned ID replaces it without duplication', async (t) => {
  const cachePath = await temporaryCache(t);
  let clock = 1_800_000_000_000,
    ids = ['global-test'];
  await createTravelNoticesService({
    cachePath,
    now: () => clock,
    fetchImpl: fixtureFetch,
  }).get();
  clock += 3_600_001;
  const service = createTravelNoticesService({
    cachePath,
    now: () => clock,
    fetchImpl: async (url) =>
      response(url === CDC_NOTICES_URL ? index(ids) : detail),
  });
  ids = ['replacement'];
  assert.equal(
    (await service.get()).records.find((r) => r.id === 'global-test').status,
    'No longer listed by CDC',
  );
  clock += 3_600_001;
  ids = ['global-test'];
  const returned = await service.get();
  assert.equal(
    returned.records.filter((r) => r.id === 'global-test').length,
    1,
  );
  assert.equal(
    returned.records.find((r) => r.id === 'global-test').status,
    'Currently listed by CDC',
  );
});
