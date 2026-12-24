import test from 'node:test';
import assert from 'node:assert/strict';
import { libraryEntry } from './catalog.js';
import { loadLibraryDataset } from './formats.js';
import {
  PLACED_READERS,
  STATUS_READERS,
  validateLibraryManifest,
} from './manifest.js';
import { createLibraryHandler } from './proxy.js';
import { airportClosure, readersAndPlaces, waitMeasuredAt } from './status.js';

const NOW = Date.parse('2026-12-24T05:42:00Z');
const collection = (features) => JSON.stringify({ features });
const at = (coordinates, properties) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates },
  properties,
});
/** Load an entry from texts by host. */
const load = (id, texts, now = NOW) =>
  loadLibraryDataset(
    libraryEntry(id),
    async (url) => {
      const text = texts[new URL(url).host];
      return typeof text === 'function' ? text(new URL(url)) : text;
    },
    { now },
  );
const shown = ({ features }) => features.map(({ properties }) => properties);

test('the manifest knows every reader and which need positions', () => {
  assert.deepEqual(
    readersAndPlaces(),
    STATUS_READERS.map((name) => [name, PLACED_READERS.includes(name)]),
  );
  const errors = (id, source) =>
    validateLibraryManifest({
      ...structuredClone(libraryEntry(id)),
      source: { ...structuredClone(libraryEntry(id).source), ...source },
    }).errors.join();
  assert.equal(errors('faa-airport-status', {}), '');
  assert.match(errors('faa-airport-status', { places: undefined }), /places/);
  assert.match(errors('faa-airport-status', { reader: 'other' }), /reader/);
  assert.match(
    errors('faa-airport-status', { fetch: 'browser-direct' }),
    /proxied/,
  );
  assert.match(
    errors('cbp-border-waits', { places: 'https://a.gov/0' }),
    /reader/,
  );
  assert.match(errors('usdm-drought', { reader: 'cbp-border' }), /reader/);
});

const FAA = (body, updated = 'Thu Dec 24 05:35:36 2026 GMT') =>
  `<?xml version="1.0"?><AIRPORT_STATUS_INFORMATION><Update_Time>${updated}</Update_Time>${body}</AIRPORT_STATUS_INFORMATION>`;
const closed = (code, reason) =>
  `<Delay_type><Name>Airport Closures</Name><Airport_Closure_List><Airport><ARPT>${code}</ARPT><Reason>${reason}</Reason><Start>May 27 at 18:26 UTC.</Start><Reopen>May 28 at 16:00 UTC.</Reopen></Airport></Airport_Closure_List></Delay_type>`;
const DELAY =
  '<Delay_type><Name>Ground Delay Programs</Name><Ground_Delay_List><Ground_Delay><ARPT>MSP</ARPT><Reason>snow &amp; ice</Reason><Avg>2 hours and 14 minutes</Avg><Max>4 hours and 17 minutes</Max></Ground_Delay></Ground_Delay_List></Delay_type>';
const SNA = '!SNA 12/050 SNA AD AP CLSD DLY 0700-1415 2612220700-2612241415';

test('a closure counts only while the whole airport is shut', () => {
  const night = Date.parse('2026-12-24T08:00:00Z');
  // Closed each night: open now, shut at 08:00 UTC, over after the last night.
  assert.equal(airportClosure(SNA, NOW), null);
  assert.deepEqual(airportClosure(SNA, night), {
    until: '2026-12-24T14:15:00.000Z',
  });
  assert.equal(airportClosure(SNA, Date.parse('2026-12-25T08:00:00Z')), null);
  // Limits on some aircraft are not a closure.
  for (const reason of [
    '!HNL 11/427 HNL AD AP CLSD TO V-22 VTOL 2611261248-2712291800',
    '!LAX 05/277 LAX AD AP CLSD TO NON SKED TRANSIENT GA ACFT EXC 24HR PPR CTC ATLANTIC AVIATION 310-258-9884 2605271826-2705281600',
  ])
    assert.equal(airportClosure(reason, NOW), null);
  assert.deepEqual(
    airportClosure('!ABC 12/001 ABC AD AP CLSD 2612240000-2612250000EST', NOW),
    { until: '2026-12-25T00:00:00.000Z' },
  );
  assert.deepEqual(
    airportClosure('!ABC 12/001 ABC AD AP CLSD 2612240000-PERM', NOW),
    { until: '' },
  );
  // Shut to all but those with permission is shut.
  assert.ok(
    airportClosure(
      '!ABC 12/001 ABC AD AP CLSD EXC PPR 2612240000-2612260000',
      NOW,
    ),
  );
  // Not begun yet, or with no dates to read.
  assert.equal(
    airportClosure('!ABC 12/001 ABC AD AP CLSD 2612250000-2612260000', NOW),
    null,
  );
  assert.equal(airportClosure('ABC AD AP CLSD', NOW), null);
});

test('airports show their most serious event at their own position', async () => {
  let asked;
  const result = await load('faa-airport-status', {
    'nasstatus.faa.gov': FAA(
      DELAY +
        '<Delay_type><Ground_Stop_List><Program><ARPT>MSP</ARPT><Reason>snow</Reason><End_Time>1:30 am EST</End_Time></Program></Ground_Stop_List></Delay_type>' +
        '<Delay_type><Arrival_Departure_Delay_List><Delay><ARPT>BOS</ARPT><Reason>wind</Reason><Arrival_Departure Type="Departure"><Min>16 minutes</Min><Max>30 minutes</Max><Trend>Increasing</Trend></Arrival_Departure></Delay></Arrival_Departure_Delay_List></Delay_type>' +
        closed('SNA', SNA),
    ),
    'services.arcgis.com': (url) => {
      asked = url.searchParams.get('where');
      return collection([
        at([-93.2, 44.9], { ARPT_ID: 'MSP', ARPT_NAME: 'MINNEAPOLIS' }),
        at([-71, 42.4], { ARPT_ID: 'BOS', ARPT_NAME: 'BOSTON' }),
      ]);
    },
  });
  assert.match(asked, /'MSP','BOS'\)$/);
  const [msp, bos] = shown(result);
  assert.equal(result.truncated, false);
  assert.equal(msp.name, 'MINNEAPOLIS (MSP)');
  assert.equal(msp.status, 'Ground stop');
  assert.equal(msp.detail, 'Until 1:30 am EST');
  assert.match(msp.also, /^Ground delay \(Average 2 hours/);
  assert.equal(msp.updated, '2026-12-24T05:35:36.000Z');
  assert.equal(bos.detail, 'Departure: 16 minutes to 30 minutes');
});

test('a quiet FAA feed is empty; an old or foreign one fails', async () => {
  const faa = (text) =>
    load('faa-airport-status', { 'nasstatus.faa.gov': text });
  assert.deepEqual((await faa(FAA(''))).features, []);
  await assert.rejects(
    faa(FAA(DELAY, 'Wed Dec 23 05:35:36 2026 GMT')),
    /out of date/,
  );
  await assert.rejects(faa('<html></html>'), { code: 'malformed' });
});

test('an airport without a position leaves the layer partial', async () => {
  const result = await load('faa-airport-status', {
    'nasstatus.faa.gov': FAA(DELAY + DELAY.replace('MSP', 'ZZZ')),
    'services.arcgis.com': collection([at([-93.2, 44.9], { ARPT_ID: 'MSP' })]),
  });
  assert.equal(result.features.length, 1);
  assert.equal(result.truncated, true);
});

test('a wait time is the last moment that clock read so', () => {
  const read = (text) => {
    const time = waitMeasuredAt(text, NOW);
    return time === null ? null : new Date(time).toISOString();
  };
  assert.equal(read('At 9:00 pm PST'), '2026-12-24T05:00:00.000Z');
  assert.equal(read('At 0:37 am EST'), '2026-12-24T05:37:00.000Z');
  assert.equal(read('At Midnight EST'), '2026-12-24T05:00:00.000Z');
  assert.equal(read('At Noon CST'), '2026-12-23T18:00:00.000Z');
  assert.equal(read('At 8:00 am EST'), '2026-12-23T13:00:00.000Z');
  assert.equal(read('At 10:00 pm PDT'), '2026-12-24T05:00:00.000Z');
  assert.equal(read(''), null);
});

const crossing = (
  port_number,
  crossing_name,
  status,
  wait,
  time,
  extra = {},
) => ({
  port_number,
  border: 'Mexican Border',
  port_name: 'Port',
  crossing_name,
  port_status: status,
  passenger_vehicle_lanes: {
    standard_lanes: { delay_minutes: wait, update_time: time },
  },
  ...extra,
});
const border = (rows, now) =>
  load('cbp-border-waits', { 'bwt.cbp.gov': JSON.stringify(rows) }, now);

test('a port shows its longest current wait and its closed crossings', async () => {
  const result = await border([
    crossing('230301', 'Bridge I', 'Closed', '15', 'At 11:00 pm CST'),
    crossing('230302', 'Bridge II', 'Open', '210', 'At 11:00 pm CST', {
      commercial_vehicle_lanes: {
        standard_lanes: { delay_minutes: '20', update_time: 'At 10:30 pm CST' },
      },
    }),
    crossing('020901', 'I-91', 'Open', '0', 'At 8:00 am EST'),
    crossing('260201', '', 'Closed', '0', 'At 9:00 pm MST'),
  ]);
  const [eagle, derby, lukeville] = shown(result);
  assert.equal(result.truncated, false);
  assert.equal(eagle.name, 'Eagle Pass, Texas');
  assert.equal(eagle.status, 'Open, wait of 60 minutes or more');
  assert.equal(eagle.car_wait, '210 minutes');
  assert.equal(eagle.truck_wait, '20 minutes');
  assert.equal(eagle.closed_crossings, 'Bridge I');
  assert.equal(eagle.crossings, 'Bridge II: 210 minutes');
  assert.equal(eagle.updated, '2026-12-24T04:30:00.000Z');
  // Measured 16 hours ago: the port is open, the wait is not known.
  assert.equal(derby.status, 'Open, no current wait time');
  assert.equal(derby.car_wait, '');
  assert.equal(derby.updated, undefined);
  assert.equal(lukeville.status, 'Closed');
});

test('a crossing with no known place leaves the layer partial', async () => {
  const result = await border([
    crossing('230302', 'Bridge II', 'Open', '5', 'At 11:00 pm CST'),
    crossing('999901', 'New bridge', 'Open', '5', 'At 11:00 pm CST'),
  ]);
  assert.equal(result.features.length, 1);
  assert.equal(result.truncated, true);
  await assert.rejects(border([]), { code: 'malformed' });
});

const REACTORS = collection(
  ['Byron 1', 'Salem 1', 'Waterford 3'].map((reactor_name, index) =>
    at([-80 - index, 40], { reactor_name, county: 'Ogle' }),
  ),
);
const nrc = (day) =>
  [
    'ReportDt|Unit|Power',
    `${day} 12:00:00 AM|Byron 1|100`,
    `${day} 12:00:00 AM|Salem 1|0`,
    `${day} 12:00:00 AM|Waterford 3|18`,
    '12/1/2026 12:00:00 AM|Byron 1|50',
  ].join('\r\n');

test('reactors show the latest daily report only', async () => {
  const read = (day) =>
    load('nrc-reactor-status', {
      'www.nrc.gov': nrc(day),
      'gis.fema.gov': REACTORS,
    });
  const result = await read('12/23/2026');
  assert.deepEqual(
    shown(result).map(({ reactor, power, __gevColorKey }) => [
      reactor,
      power,
      __gevColorKey,
    ]),
    [
      ['Byron 1', 100, '90'],
      ['Salem 1', 0, '0'],
      ['Waterford 3', 18, '1'],
    ],
  );
  assert.equal(shown(result)[0].reported, '2026-12-23');
  // A report that stopped coming is not today's power.
  const old = await read('12/10/2026');
  assert.equal(old.features.length, 0);
  assert.equal(old.outdated, 3);
});

test('only bridge closures in effect now are shown', async () => {
  const day = (text) => Date.parse(text);
  const notice = (properties) =>
    at([-81.3, 28.8], {
      TYPE: 'Closure (Scheduled Or Emergency)',
      STATUS: 'Approved',
      BEGIN_DATE: day('2026-12-15'),
      END_DATE: day('2027-01-31'),
      MODIFIED_DATE: day('2026-12-15T14:00Z'),
      WATERWAY_NAME: 'St Johns River',
      DESCRIPTION:
        'Location: 28.8, -81.3\nBridge Name: Railroad Bridge\nRemains down.',
      ...properties,
    });
  const result = await load('uscg-bridge-closures', {
    'navcen.uscg.gov': collection([
      notice(),
      notice({
        DESCRIPTION:
          'The bridge cannot open. Contact the Coast Guard Bridge Office.',
        END_DATE: null,
      }),
      notice({
        DESCRIPTION:
          'Bridge Closure --- From: 2026-12-08 To: 2027-01-21 --- The LA 75 Bayou Sorrel Bridge across the GIWW',
      }),
      notice({ TYPE: 'Maintenance' }),
      notice({ BEGIN_DATE: day('2026-12-26') }),
      notice({ END_DATE: day('2026-12-20') }),
      // The notice's own dates are narrower than its record.
      notice({
        DESCRIPTION: 'Closure --- From: 2026-11-10 To: 2026-11-12 ---',
      }),
      notice({
        DESCRIPTION: 'Closure --- From: 2027-01-04 To: 2027-10-18 ---',
      }),
      notice({
        DESCRIPTION: 'From: 2026-11-16 To: Until Further Notice --- X',
      }),
      notice({ DESCRIPTION: 'From: 2026-12-01 To: 2026-12-23' }),
    ]),
  });
  assert.deepEqual(
    shown(result).map(({ name }) => name),
    [
      'Railroad Bridge',
      'Bridge on St Johns River',
      'LA 75 Bayou Sorrel Bridge',
      'Bridge on St Johns River',
      // Its last day has not ended in Hawaii.
      'Bridge on St Johns River',
    ],
  );
  assert.equal(shown(result)[0].waterway, 'St Johns River');
});

test('the server reads a status feed and its positions, and no other host', async () => {
  const hosts = [];
  const handler = createLibraryHandler({
    now: () => NOW,
    fetchImpl: async (url) => {
      const { host } = new URL(url);
      hosts.push(host);
      return new Response(
        host === 'www.nrc.gov' ? nrc('12/23/2026') : REACTORS,
      );
    },
  });
  const response = await handler(
    new Request('https://app.example/api/library/data/nrc-reactor-status'),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(hosts, ['www.nrc.gov', 'gis.fema.gov']);
});
