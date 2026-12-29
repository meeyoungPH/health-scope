import assert from 'node:assert/strict';
import test from 'node:test';
import { LIFELINE_FACTS, NATIONAL_FACTS } from './lifelines.js';
import { PILOT_LIBRARY_ENTRIES } from './layerGroups.js';
import {
  ageText,
  coveredShare,
  createPlaceFacts,
  factsArea,
  NATION,
  requestBoxes,
  sourceText,
} from './placeFacts.js';

const box = (west, south, east, north) => [
  [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
  ],
];
const shape = (...sides) => ({ type: 'Polygon', coordinates: box(...sides) });
const COUNTY = {
  kind: 'county',
  code: '12071',
  name: 'Lee County',
  polygons: [box(-82, 26, -81, 27)],
};
const NOW = Date.parse('2026-12-24T12:00:00Z');
const HOUR = 3_600_000;

const point = (lon, lat, properties = {}) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [lon, lat] },
  properties,
});
const answer = (features) =>
  JSON.stringify({ type: 'FeatureCollection', features });

/** Sources by a piece of their address; the rest answer with nothing. */
function sources(answers, requests = []) {
  return async (url) => {
    requests.push(new URL(url, 'http://localhost'));
    const [, body] =
      Object.entries(answers).find(([part]) => url.includes(part)) ?? [];
    if (body === 'down') return new Response('', { status: 503 });
    return new Response(
      body ?? (url.includes('data.cdc.gov') ? '[]' : answer([])),
    );
  };
}

async function read(fetchImpl, area = COUNTY, ids = null) {
  const shapes = async () =>
    new Map([
      ['12071', { area: 'Lee County, FL', geometry: shape(-82, 26, -81, 27) }],
      ['FL', { area: 'Florida', geometry: shape(-88, 24, -80, 31) }],
    ]);
  let last;
  await createPlaceFacts({ fetchImpl, shapes, now: () => NOW }).read(area, {
    publish: (next) => (last = next),
    ids,
  });
  return last;
}
const texts = (items) => items.map(({ text }) => text);
const lineOf = (facts, id) => facts.lines.find((line) => line.id === id);

test('only what lies inside the outline is counted, asked for by its box', async () => {
  const requests = [];
  const facts = await read(
    sources(
      {
        'HealthCareFacilities/MapServer/1/': answer([
          point(-81.5, 26.5, { FACILITY_NM: 'In' }),
          point(-81.2, 26.1, { FACILITY_NM: 'In too' }),
          point(-80.99, 26.5, { FACILITY_NM: 'Next county' }),
        ]),
      },
      requests,
    ),
  );
  assert.equal(lineOf(facts, 'hospitals').title, '2 hospitals');
  assert.equal(lineOf(facts, 'hospitals').layer, 'lib-hrsa-cms-hospitals');
  const asked = requests.find(({ href }) => href.includes('MapServer/1/'));
  assert.equal(
    asked.searchParams.get('geometry'),
    '-82.000000,26.000000,-81.000000,27.000000',
  );
  assert.ok(texts(facts.none).includes('open shelters'));
});

test('warnings that only touch the border are left out, and small ones are kept', async () => {
  const warning = (Event, geometry, hours = 6) => ({
    type: 'Feature',
    geometry,
    properties: {
      Event,
      Severity: 'Severe',
      Updated: NOW - HOUR,
      End_: NOW + hours * HOUR,
    },
  });
  const url = 'NWS_Watches_Warnings';
  const whole = await read(
    sources({
      [url]: answer([
        warning('Hurricane Warning', shape(-83, 25, -80, 28)),
        warning('Gale Watch', shape(-81.0005, 26, -80, 27)),
      ]),
    }),
  );
  assert.equal(
    lineOf(whole, 'warnings').title,
    'Hurricane Warning, whole county',
  );
  const small = await read(
    sources({
      [url]: answer([
        warning('Tornado Warning', shape(-81.52, 26.5, -81.5, 26.52)),
      ]),
    }),
  );
  assert.equal(
    lineOf(small, 'warnings').title,
    'Tornado Warning, part of the county',
  );
  const ended = await read(
    sources({
      [url]: answer([warning('Flood Warning', shape(-83, 25, -80, 28), -1)]),
    }),
  );
  assert.equal(lineOf(ended, 'warnings'), undefined);
  assert.ok(texts(ended.none).includes('severe weather alerts'));
});

test('a source that fails is named as unread, never as nothing there', async () => {
  const facts = await read(sources({ FEMA_NSS: 'down' }));
  assert.deepEqual(texts(facts.failed), ['open shelters']);
  assert.ok(!texts(facts.none).includes('open shelters'));
  assert.equal(facts.waiting, 0);
});

test('figures keep to the areas their source reports for, and say so', async () => {
  const county = await read(
    sources({
      'rdmq-nq56': JSON.stringify([
        {
          fips: '12071',
          week_end: '2026-12-19T00:00:00.000',
          flu_pct: '1.9',
          covid_pct: '0.55',
          rsv_pct: null,
          hsa_counties: 'Collier, Lee',
        },
      ]),
    }),
  );
  const visits = lineOf(county, 'respiratory');
  assert.equal(visits.title, 'Flu 1.9%, COVID-19 0.6% of emergency visits');
  assert.match(
    sourceText(visits, NOW),
    /^Covers nearby counties too\. Week ending Dec 19\. CDC, /,
  );
  const missing = ({ missing }, reach) =>
    missing.filter((item) => item.reach === reach).map(({ what }) => what);
  assert.ok(missing(county, 'state').some((what) => /beds/i.test(what)));
  assert.ok(
    texts(county.gaps).some((gap) =>
      /no vehicle: Census Bureau has no/.test(gap),
    ),
  );

  const state = await read(
    sources({
      'mpgq-jmmr': JSON.stringify([
        {
          jurisdiction: 'FL',
          weekendingdate: '2026-12-19T00:00:00.000',
          beds_pct: '80',
          reporting_pct: '96',
        },
      ]),
    }),
    {
      kind: 'state',
      code: 'FL',
      name: 'Florida',
      polygons: [box(-88, 24, -80, 31)],
    },
  );
  assert.equal(lineOf(state, 'beds').title, '80% of hospital beds in use');
  assert.ok(missing(state, 'county').length);
});

test('an answer is kept as long as its layer keeps it', async () => {
  let time = NOW;
  const requests = [];
  const facts = createPlaceFacts({
    fetchImpl: sources({}, requests),
    shapes: async () => new Map(),
    now: () => time,
  });
  const publish = () => {};
  await facts.read(COUNTY, { publish });
  const first = requests.length;
  await facts.read(COUNTY, { publish });
  assert.equal(requests.length, first);
  time += 11 * 60_000;
  await facts.read(COUNTY, { publish });
  const again = requests.slice(first).map(({ href }) => href);
  assert.ok(again.some((href) => href.includes('FEMA_NSS')));
  assert.ok(!again.some((href) => href.includes('HealthCareFacilities')));
});

test('a city is read for the county that contains it, and another country as a whole', async () => {
  const atlanta = await factsArea({ lat: 33.75, lng: -84.39, name: 'Atlanta' });
  assert.deepEqual(
    [atlanta.code, atlanta.name, atlanta.around],
    ['13121', 'Fulton County', true],
  );
  assert.equal(await factsArea({ lat: 0, lng: 37, name: 'Meru' }), null);
  const country = (id, name) => ({
    area: { kind: 'country', id, name, country: name, polygons: [] },
  });
  assert.equal((await factsArea(country('KEN', 'Kenya'))).kind, 'country');
  // The United States is read whole where a source allows; not a territory.
  assert.equal(
    (await factsArea(country('USA', 'United States of America'))).kind,
    'nation',
  );
  assert.equal(await factsArea(country('PRI', 'Puerto Rico')), null);
});

test('an area across the 180th meridian is asked for on both sides', () => {
  assert.deepEqual(
    requestBoxes([box(-179, 51, -170, 53), box(172, 52, 179, 53)]),
    [
      [-179, 51, -170, 53],
      [172, 52, 179, 53],
    ],
  );
  assert.equal(
    coveredShare([box(0, 0, 1, 1)], shape(0.5, 0, 1.5, 1)).toFixed(1),
    '0.5',
  );
});

test('ages read plainly, and every line has its layer in the dashboard', async () => {
  assert.equal(ageText(NOW - 20_000, NOW), 'just now');
  assert.equal(ageText(NOW - 6 * 60_000, NOW), '6 min ago');
  assert.equal(ageText(NOW - HOUR, NOW), '1 hour ago');
  assert.equal(ageText(NOW - 72 * HOUR, NOW), '3 days ago');
  const facts = await read(
    sources({
      FEMA_NSS: answer([point(-81.5, 26.5, { shelter_name: 'A' })]),
      riv_gauges: answer([
        point(-81.5, 26.5, { status: 'minor', obstime: NOW - HOUR }),
        point(-81.4, 26.5, { status: 'action', obstime: NOW - HOUR }),
      ]),
    }),
  );
  assert.equal(
    lineOf(facts, 'gauges').title,
    '1 river gauge at flood stage, 1 at action stage',
  );
  for (const { layer } of facts.lines)
    assert.ok(PILOT_LIBRARY_ENTRIES.includes(layer.replace(/^lib-/, '')));
});

test('the environment, people and infrastructure of a county are read as their sources give them', async () => {
  const whole = shape(-83, 25, -80, 28);
  const facts = await read(
    sources({
      Air_Now_Monitor: answer([
        point(-81.5, 26.5, { OZONEPM_AQI: 42, ValidTime: NOW - HOUR }),
        point(-81.4, 26.5, { OZONEPM_AQI: 105, ValidTime: NOW - HOUR }),
      ]),
      Drought_Current: answer([
        {
          type: 'Feature',
          geometry: whole,
          properties: { dm: 0, update_dat: NOW },
        },
        {
          type: 'Feature',
          geometry: whole,
          properties: { dm: 2, update_dat: NOW },
        },
      ]),
      NTAD_Aviation: answer([
        point(-81.5, 26.5, { SITE_TYPE_CODE: 'A' }),
        point(-81.5, 26.6, { SITE_TYPE_CODE: 'H' }),
      ]),
    }),
  );
  assert.equal(
    lineOf(facts, 'air').title,
    'Air quality index up to 105, unhealthy for sensitive groups',
  );
  assert.equal(lineOf(facts, 'drought').title, 'Severe drought, whole county');
  assert.equal(
    lineOf(facts, 'airports').title,
    '1 public-use airport, 1 medical heliport',
  );
});

test('another country says what no source covers, and offers the one worldwide list', async () => {
  const facts = await read(sources({}), {
    kind: 'country',
    code: 'KEN',
    name: 'Kenya',
    polygons: [box(34, -4, 41, 4)],
  });
  assert.deepEqual(
    facts.lines.map(({ layer }) => layer),
    ['lib-wri-global-power-plants'],
  );
  assert.deepEqual(
    facts.missing.map(({ what }) => what),
    [
      'population',
      'drought',
      'airports',
      'water systems',
      'hospitals',
      'shelters',
    ],
  );
});

// Answers through the server are aged by this computer's own clock.
const TODAY = Date.now();
const reported = new Date(TODAY).toISOString().slice(0, 10);
const status = (features) => JSON.stringify({ features, truncated: false });
const airport = (lon, properties) =>
  point(lon, 26.5, {
    updated: new Date(TODAY - HOUR / 4).toISOString(),
    reason: '',
    detail: '',
    ...properties,
  });

test('status is said as its source gives it, for a county and for the country', async () => {
  const requests = [];
  const feeds = {
    'faa-airport-status': status([
      airport(-81.5, {
        airport: 'PAGE FIELD (FMY)',
        code: 'FMY',
        status: 'Closed',
        reason: '!FMY 12/037 FMY AD AP CLSD EXC HEL 2612251442-2612251700',
      }),
      airport(-93, {
        airport: 'ST PAUL (MSP)',
        code: 'MSP',
        status: 'Ground delay',
        detail: 'Average 2 hours',
      }),
    ]),
    'cbp-border-waits': status([
      point(-97, 26, {
        port: 'Brownsville, Texas',
        status: 'Open, wait under 30 minutes',
        car_wait: '20 minutes',
        updated: new Date(TODAY - 2 * HOUR).toISOString(),
      }),
      point(-98, 26, { port: 'Roma, Texas', status: 'Closed', car_wait: '' }),
    ]),
    'nrc-reactor-status': status([
      point(-81.4, 26.4, { power: 0, reported }),
      point(-90, 30, { power: 60, reported }),
    ]),
    'uscg-bridge-closures': status([point(-81.6, 26.6)]),
    'FEMA/DRC': answer([
      point(-81.5, 26.5, { last_report_date: NOW - HOUR, notes: 'Closed' }),
    ]),
  };
  const fetchImpl = async (url) => {
    requests.push(url);
    const [, body] =
      Object.entries(feeds).find(([part]) => url.includes(part)) ?? [];
    return new Response(
      body ?? (url.includes('data.cdc.gov') ? '[]' : answer([])),
    );
  };
  const county = await read(fetchImpl);
  assert.equal(
    lineOf(county, 'airports-now').title,
    'Page Field (FMY): closed, with exceptions',
  );
  assert.equal(
    lineOf(county, 'reactors').title,
    '1 nuclear reactor, at 0% power',
  );
  assert.match(
    sourceText(lineOf(county, 'reactors'), NOW),
    /does not mean an emergency\. Report for [A-Z]/,
  );
  // "In operation" is not "open today".
  assert.match(lineOf(county, 'recovery').title, /in operation$/);
  assert.match(lineOf(county, 'recovery').detail[0], /May be closed today/);
  // A county away from the border is not told so.
  assert.equal(
    county.none.some(({ id }) => id === 'border'),
    false,
  );
  assert.ok(requests.includes('/api/library/data/faa-airport-status'));

  const inside = await read(fetchImpl, COUNTY, LIFELINE_FACTS);
  assert.ok(inside.none.some(({ id }) => id === 'border'));
  assert.deepEqual(lineOf(inside, 'bridges').detail, [
    'The road over it may be open',
  ]);

  const nation = await read(fetchImpl, NATION, NATIONAL_FACTS);
  assert.equal(
    lineOf(nation, 'airports-now').title,
    '2 airports closed or delayed',
  );
  assert.deepEqual(lineOf(nation, 'airports-now').detail, [
    'Page Field (FMY): closed, with exceptions; St Paul (MSP): ground delay, average 2 hours',
  ]);
  assert.equal(
    lineOf(nation, 'border').title,
    '2 border crossing ports, 1 closed',
  );
  assert.deepEqual(lineOf(nation, 'border').detail, [
    'Longest car wait 20 minutes, at Brownsville, Texas',
  ]);
  assert.equal(
    lineOf(nation, 'reactors').title,
    '2 nuclear reactors, 1 at 0% power, 1 at reduced power',
  );
});

test('a status feed that does not answer is not read as nothing wrong', async () => {
  const facts = await read(async (url) =>
    url.includes('/api/library')
      ? new Response('', { status: 502 })
      : new Response(url.includes('data.cdc.gov') ? '[]' : answer([])),
  );
  assert.ok(facts.failed.some(({ id }) => id === 'airports-now'));
  assert.equal(
    facts.none.some(({ id }) => id === 'airports-now'),
    false,
  );
});
