import assert from 'node:assert/strict';
import test from 'node:test';
import { mapLocations, matchCountry } from './countryContext.js';
import { eventGlyph, eventTopic } from './topics.js';
import {
  CDC_REMOVED,
  SOURCE_STATUSES,
  filterEvents,
  gdacsPointFacts,
  gdacsScoreLabel,
  locationNames,
  locationUnknown,
  normalizePilot,
  officialUrl,
  travelEventRecords,
  UNCONFIRMED_STATUS,
  UNKNOWN_LOCATION,
  utcTime,
  sourceUpdatedAt,
  wahisNotice,
  withNewSnapshot,
  wahisRecentlyUpdated,
  gdacsRecentlyUpdated,
} from './model.js';

test('explicit CDC removals are distinct, hidden by default, and searchable when unlisted records are included', () => {
  const records = travelEventRecords([
    {
      id: 'removed',
      title: 'Removed test notice',
      level: 2,
      status: CDC_REMOVED,
      destinationLabels: [],
    },
  ]);
  assert.ok(SOURCE_STATUSES.includes(CDC_REMOVED));
  assert.equal(records[0].status, 'Removed by CDC');
  assert.equal(filterEvents(records, { layers: ['CDC'] }).length, 0);
  assert.equal(
    filterEvents(records, {
      layers: ['CDC'],
      includeUnlisted: true,
      query: 'removed',
    }).length,
    1,
  );
  assert.equal(
    filterEvents(records, {
      layers: ['CDC'],
      includeUnlisted: true,
      sourceStatus: CDC_REMOVED,
    }).length,
    1,
  );
});

test('topic glyphs preserve hazard meaning within the shared family colors', () => {
  const drought = eventGlyph({ title: 'Drought' });
  const flood = eventGlyph({ title: 'Flood' });
  assert.equal(drought.id, 'weather');
  assert.equal(drought.color, flood.color);
  assert.notEqual(drought.path, flood.path);
  assert.equal(
    eventGlyph({ source: 'CDC', type: 'Hantavirus on a cruise ship' }).id,
    'infections',
  );
  assert.equal(
    eventTopic({ source: 'CDC', title: 'Radiation advisory' }).id,
    'other',
  );
});

test('travel record projection rejects missing and repeated IDs while retaining valid notice provenance', () => {
  const notice = {
    id: 'test',
    title: 'Measles',
    level: 2,
    destinationLabels: null,
  };
  const [row, ...duplicates] = travelEventRecords([
    null,
    { level: 2 },
    notice,
    notice,
  ]);
  assert.equal(row.key, 'CDC:test');
  assert.equal(row.notice, notice);
  assert.equal(locationUnknown(row), true);
  assert.deepEqual(duplicates, []);
});

const country = (name) => ({ name });
const fixture = {
  schema: 2,
  scope: 'local-healthscope-pilot',
  records: [
    {
      key: 'WAHIS:1',
      source: 'WAHIS',
      status: 'On-going',
      title: 'Rabies',
      countryLabels: ['Canada'],
    },
    {
      key: 'WAHIS:2',
      source: 'WAHIS',
      status: 'Stable',
      title: 'Screwworm infestation',
    },
    {
      key: 'WAHIS:3',
      source: 'WAHIS',
      status: 'Resolved',
      historical: true,
      title: 'Rabies',
    },
    {
      key: 'GDACS:EQ:1',
      source: 'GDACS',
      status: 'Resolved',
      title: 'Earthquake',
      historical: true,
      countryLabels: ['Brazil'],
      sourcePoints: [{ longitude: -52.123456, latitude: 0 }],
    },
    {
      key: 'GDACS:TC:2',
      source: 'GDACS',
      status: null,
      title: 'Tropical cyclone',
      countryLabels: [null, ' '],
      sourcePoints: [{ longitude: null, latitude: 0 }],
    },
  ],
};
const keys = (rows) => rows.map(({ key }) => key);

test('the GDACS event score cutoff preserves unknown, invalid, and other-source records', () => {
  const scores = [
    0,
    0.5,
    1,
    1.0001,
    null,
    undefined,
    NaN,
    Infinity,
    -1,
    true,
    '1',
  ];
  const sourceRecords = scores.map((score, index) => ({
    ...fixture.records[3],
    key: `GDACS:EQ:${index}`,
    sourceEventAlertScore: score,
    observations: [{ sourceEpisodeAlertScore: 0 }],
  }));
  const otherRecord = { ...fixture.records[0], sourceEventAlertScore: 1 };
  const { records } = normalizePilot({
    ...fixture,
    records: [...sourceRecords, otherRecord],
  });
  assert.equal(records.length, sourceRecords.length + 1);
  assert.deepEqual(keys(filterEvents(records)), [
    ...keys(sourceRecords.slice(3)),
    otherRecord.key,
  ]);
  assert.equal(gdacsScoreLabel(records[3]), 'Score 1.0001');
  assert.ok(
    records
      .slice(4, -1)
      .every((row) => gdacsScoreLabel(row) === 'Score unknown'),
  );
});

test('GDACS point facts use the exact observation and keep source dates separate', () => {
  const point = {
    episodeId: '5',
    modifiedDateRaw: '2026-12-04T04:30:00',
    latitude: 0,
    longitude: -9.25,
  };
  const record = {
    sourceEventAlertScore: 1.99,
    countryLabels: ['Example region'],
    observations: [
      {
        ...point,
        modifiedDateRaw: '2026-12-03T04:30:00',
        city: 'Other revision',
      },
      {
        ...point,
        city: 'Example city',
        state: 'Example state',
        countryLabelRaw: 'Example country',
        fromDateRaw: '2026-12-01T00:00:00',
        toDateRaw: '2026-12-03T09:00:00',
        sourceAlertLevel: 'Orange',
        sourceEpisodeAlertLevel: 'Green',
      },
    ],
  };
  assert.deepEqual(
    Object.fromEntries(
      gdacsPointFacts(record, point).map(({ label, value }) => [label, value]),
    ),
    {
      Location: 'Example city, Example state, Example country',
      'Representative point': 'Lat 0, lon -9.25',
      'Event dates': '2026-12-01 00:00:00 to 2026-12-03 09:00:00',
      'Source modified': '2026-12-04 04:30:00',
      'Source time zone': 'Unspecified',
      'Event alert level': 'Orange',
      'Event alert score': 1.99,
    },
  );
  record.observations[1].fromDateRaw = '2026-02-30';
  record.observations[1].toDateRaw = '2026-12-01T12:00garbage';
  assert.equal(
    gdacsPointFacts(record, point).find(({ label }) => label === 'Event date')
      .value,
    'Unknown',
  );
});

test('combined source layers include Stable and On-going by default and hide resolved history', () => {
  const { records } = normalizePilot(fixture);
  assert.deepEqual(keys(filterEvents(records)), [
    'WAHIS:1',
    'WAHIS:2',
    'GDACS:EQ:1',
    'GDACS:TC:2',
  ]);
  assert.equal(records[3].status, UNCONFIRMED_STATUS);
  assert.equal(records[3].historical, false);
  assert.deepEqual(keys(filterEvents(records, { layers: [] })), []);
  assert.deepEqual(
    keys(
      filterEvents(records, {
        includeHistorical: true,
        sourceStatus: 'Resolved',
      }),
    ),
    ['WAHIS:3'],
  );
  assert.deepEqual(
    keys(
      filterEvents(records, {
        layers: ['WAHIS'],
        eventType: 'Rabies',
        geography: 'Canada',
        sourceStatus: 'On-going',
      }),
    ),
    ['WAHIS:1'],
  );
});

test('only explicit confirmed GDACS closures can be historical', () => {
  const { records } = normalizePilot({
    ...fixture,
    records: [
      {
        ...fixture.records[3],
        resolutionConfirmed: true,
        statusEvidence: 'Explicit source event closure',
      },
    ],
  });
  assert.equal(records[0].historical, true);
  assert.equal(records[0].status, 'Resolved');
  assert.equal(filterEvents(records).length, 0);
  assert.equal(filterEvents(records, { includeHistorical: true }).length, 1);
});

test('null fields, invalid coordinates and geography filters preserve unknowns', () => {
  const { records } = normalizePilot({
    ...fixture,
    records: [
      ...fixture.records,
      null,
      { source: 'WAHIS', key: 'bad' },
      fixture.records[0],
    ],
  });
  assert.equal(records.length, 5);
  assert.equal(locationUnknown(records[3]), false);
  assert.equal(locationUnknown(records[4]), true);
  assert.equal(locationNames(records[4]), 'Location unknown');
  assert.deepEqual(
    keys(filterEvents(records, { geography: UNKNOWN_LOCATION })),
    ['WAHIS:2', 'GDACS:TC:2'],
  );
  assert.deepEqual(keys(filterEvents(records, { query: 'GDACS BRAZIL' })), [
    'GDACS:EQ:1',
  ]);
});

const polygon = [[[0, 0, 1, 0, 0, 1]]];
const canada = { name: 'Canada', iso: 'CAN', iso2: 'CA', polygons: polygon };
const ontario = {
  name: 'Ontario',
  iso2: 'CA',
  iso: 'CA-ON',
  polygons: polygon,
};
const quebec = { name: 'Quebec', iso2: 'CA', iso: 'CA-QC', polygons: polygon };
const pack = (...features) => ({ meta: { decimals: 0 }, features });

test('source coordinates retain precision; jurisdiction fallbacks share the finest available outline', () => {
  const records = normalizePilot({
    ...fixture,
    records: [
      { ...fixture.records[0], countries: [country('Canada')] },
      {
        ...fixture.records[4],
        key: 'GDACS:TC:3',
        countries: [country('Canada')],
      },
      { ...fixture.records[3], countries: [country('Canada')] },
      {
        ...fixture.records[4],
        countries: [country('Canada')],
        subdivisions: [{ name: 'Ontario', countryIso2: 'CA' }],
      },
      { ...fixture.records[2], countries: [country('Missing')] },
    ],
  }).records;
  const mapped = mapLocations(records, pack(canada), pack(ontario, quebec));
  assert.equal(mapped.pointEvents, 1);
  assert.equal(mapped.boundaryEvents, 2);
  assert.equal(mapped.boundaries.size, 2);
  assert.deepEqual(mapped.points[0].pos, { lon: -52.123456, lat: 0 });
  assert.equal(mapped.byEvent.get('GDACS:EQ:1').length, 1);
  assert.equal(mapped.byEvent.get('GDACS:TC:2')[0].name, 'Ontario');
  assert.equal(mapped.byEvent.has('WAHIS:3'), false);
  assert.equal(mapped.byEvent.has('WAHIS:1'), false);
  assert.equal(mapped.byEvent.get('GDACS:TC:3')[0].name, 'Canada');
});

test('WAHIS events count as recent for 30 days after their latest report', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  const updated = (submissionRaw) =>
    wahisRecentlyUpdated({ submissionRaw }, now);
  assert.equal(updated('2026-12-15'), true);
  assert.equal(updated('2026-11-23'), true);
  assert.equal(updated('2026-11-21'), false);
  assert.equal(updated(null), false);
  assert.equal(updated('not a date'), false);
});

test('GDACS events leave 30 days after their latest date, even from a saved copy', () => {
  const now = Date.parse('2026-12-24T12:00:00Z');
  const recent = (...dates) =>
    gdacsRecentlyUpdated(
      { observations: dates.map((toDateRaw) => ({ toDateRaw })) },
      now,
    );
  assert.equal(recent('2026-12-20T09:00:00'), true);
  assert.equal(recent('2026-10-01T09:00:00', '2026-12-01T09:00:00'), true);
  assert.equal(recent('2026-11-20T09:00:00'), false);
  assert.equal(recent(null), true, 'an undated event stays');
});

test('WAHIS list and map retain outbreak activity independent of parent status', () => {
  const coordinates = { longitude: -52.123456, latitude: 0 };
  const source = [
    { outbreakId: '4444', activityState: 'uncertain', ...coordinates },
    {
      outbreakId: '5',
      activityState: 'active',
      outbreakEndDate: '2026-06-02',
      ...coordinates,
    },
    { outbreakId: '6', activityState: 'active', ...coordinates },
    { outbreakId: '7', ...coordinates },
    { outbreakId: '8', activityState: 'active', longitude: null },
    { activityState: 'active', ...coordinates },
    {
      outbreakId: '9',
      activityState: 'active',
      observedInLatestExport: false,
      ...coordinates,
    },
    {
      outbreakId: '10',
      activityState: 'historical',
      outbreakEndDate: '2011-01-02',
      eligibilityState: 'excluded',
      ...coordinates,
    },
  ];
  const { records } = normalizePilot({
    ...fixture,
    records: [
      {
        ...fixture.records[0],
        status: 'Unknown',
        sourcePoints: source,
        sourceCoverage: { eligibilityCutoff: '2026-01-01' },
      },
      { ...fixture.records[1], sourcePoints: [source[1]] },
      { ...fixture.records[2], historical: false, sourcePoints: [source[2]] },
      {
        ...fixture.records[1],
        key: 'WAHIS:13',
        sourcePoints: [source[1]],
        sourceCoverage: { eligibilityHoldCount: 1 },
      },
      {
        ...fixture.records[1],
        key: 'WAHIS:14',
        sourcePoints: [source[1]],
        activityState: 'uncertain',
      },
      {
        ...fixture.records[1],
        key: 'WAHIS:15',
        activityState: 'historical',
        sourceCoverage: { heldPointCount: 1 },
      },
    ],
  });
  assert.equal(records[0].status, 'Unknown');
  assert.deepEqual(keys(filterEvents(records)), [
    'WAHIS:1',
    'WAHIS:13',
    'WAHIS:14',
  ]);
  assert.deepEqual(keys(filterEvents(records, { query: '4444' })), ['WAHIS:1']);
  assert.deepEqual(keys(filterEvents(records, { query: '5' })), []);
  assert.equal(
    records[0].sourcePoints.find(({ outbreakId }) => outbreakId === '9')
      .activityState,
    'uncertain',
  );
  assert.equal(
    records[0].sourcePoints.some(({ outbreakId }) => outbreakId === '10'),
    false,
  );
  const current = mapLocations(records);
  assert.equal(current.wahisOutbreakPoints, 4);
  assert.deepEqual(
    current.points.map(({ outbreakId, activityState }) => [
      outbreakId,
      activityState,
    ]),
    [
      ['4444', 'uncertain'],
      ['6', 'active'],
      ['7', 'uncertain'],
      ['9', 'uncertain'],
    ],
  );
  const history = mapLocations(records, null, null, {
    includeHistorical: true,
  });
  assert.deepEqual(
    history.points.map(({ key, outbreakId, activityState }) => [
      key,
      outbreakId,
      activityState,
    ]),
    [
      ['WAHIS:1', '4444', 'uncertain'],
      ['WAHIS:1', '5', 'historical'],
      ['WAHIS:1', '6', 'active'],
      ['WAHIS:1', '7', 'uncertain'],
      ['WAHIS:1', '9', 'uncertain'],
      ['WAHIS:2', '5', 'historical'],
      ['WAHIS:3', '6', 'historical'],
      ['WAHIS:13', '5', 'historical'],
      ['WAHIS:14', '5', 'historical'],
    ],
  );
  assert.equal(history.points[2].id, current.points[1].id);
  assert.deepEqual(history.points[2].pos, { lon: -52.123456, lat: 0 });
});

test('country matching respects exact source labels and leaves ambiguous labels unresolved', () => {
  const southSudan = { name: 'South Sudan', iso: 'SDS', iso2: 'SS' };
  const taiwan = { name: 'Taiwan', iso: 'TWN', iso2: 'TW' };
  const features = [southSudan, taiwan];
  assert.equal(
    matchCountry(features, { name: 'South Sudan', iso3: 'SSD' }),
    southSudan,
  );
  assert.equal(
    matchCountry(features, { name: 'Chinese Taipei' }, 'WAHIS'),
    taiwan,
  );
  assert.equal(
    matchCountry(features, { name: 'Off the coast of Taiwan' }),
    null,
  );
  assert.equal(matchCountry([taiwan, { ...taiwan }], { name: 'Taiwan' }), null);
  assert.equal(
    matchCountry(features, { name: 'South Sudan', iso3: 'INVALID' }),
    null,
  );
});

test('source links enforce official HTTPS hosts and dates preserve missing timezones', () => {
  assert.equal(
    officialUrl('https://www.gdacs.org/report.aspx?eventid=1'),
    'https://www.gdacs.org/report.aspx?eventid=1',
  );
  for (const url of [
    null,
    'javascript:alert(1)',
    'http://www.gdacs.org',
    'https://www.gdacs.org.example',
    'https://a@www.gdacs.org',
    'https://www.gdacs.org:4141',
  ])
    assert.equal(officialUrl(url), null);
  assert.equal(utcTime('2026-12-04T13:20:14-05:00'), '2026-12-04 18:20:14 UTC');
  assert.equal(utcTime('2026-12-04T13:20:14'), 'Unknown');
  assert.equal(utcTime(null), 'Unknown');
});

test('a pilot source reports its own retrieval time, else the snapshot date', () => {
  const snapshot = {
    snapshotDate: '2026-12-04',
    sources: { WAHIS: { retrievedAt: '2026-12-08T13:00:00Z' }, GDACS: {} },
  };
  assert.equal(
    sourceUpdatedAt(snapshot, 'WAHIS'),
    Date.parse('2026-12-08T13:00:00Z'),
  );
  assert.equal(sourceUpdatedAt(snapshot, 'GDACS'), Date.parse('2026-12-04'));
  assert.equal(sourceUpdatedAt({ sources: {} }, 'GDACS'), null);
  assert.equal(sourceUpdatedAt(null, 'GDACS'), null);
});

test('a newer WAHIS snapshot keeps the live GDACS events', () => {
  const live = { source: 'GDACS', key: 'GDACS:FL:2' };
  const merged = withNewSnapshot(
    {
      sources: { WAHIS: { exportDate: '2026-12-15' }, GDACS: { live: true } },
      records: [{ source: 'WAHIS', key: 'WAHIS:1' }, live],
    },
    {
      sources: { WAHIS: { exportDate: '2026-12-17' }, GDACS: {} },
      records: [
        { source: 'WAHIS', key: 'WAHIS:2' },
        { source: 'GDACS', key: 'GDACS:FL:1' },
      ],
    },
  );
  assert.deepEqual(
    merged.records.map(({ key }) => key),
    ['WAHIS:2', 'GDACS:FL:2'],
  );
  assert.equal(merged.sources.WAHIS.exportDate, '2026-12-17');
  assert.equal(merged.sources.GDACS.live, true);
});

test('WAHIS says when its newest file was held, unreadable or late', () => {
  const now = Date.parse('2026-12-23T12:00:00Z');
  assert.equal(wahisNotice({ state: 'current' }, '2026-12-17', now), null);
  assert.equal(wahisNotice(null, '2026-12-17', now), null);
  assert.equal(wahisNotice(null, undefined, now), null);
  assert.match(
    wahisNotice(
      {
        state: 'held',
        heldFile: 'infur_20261222.xlsx',
        reason: 'Too few rows',
      },
      '2026-12-17',
      now,
    ),
    /infur_20261222\.xlsx\) did not pass .*: Too few rows\. Showing WAHIS data from 2026-12-17/,
  );
  assert.match(
    wahisNotice({ state: 'unavailable' }, '2026-12-17', now),
    /could not check/,
  );
  assert.match(
    wahisNotice({ state: 'current' }, '2026-12-01', now),
    /over 14 days/,
  );
});
