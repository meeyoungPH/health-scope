import assert from 'node:assert/strict';
import test from 'node:test';
import { eventScopes } from './eventScope.js';
import { PILOT_LIBRARY_ENTRIES } from './layerGroups.js';
import { LIFELINE_FACTS, LIFELINES } from './lifelines.js';
import { bundledPlaceFor, countryQuery } from './placeSearch.js';
import {
  isAbroad,
  isInUs,
  loadCountryPack,
  plainDiseaseName,
  areaOfPoint,
  threatAreas,
  threatHeading,
  threatsFrom,
  threatText,
  worldSections,
} from './threats.js';

const pack = await loadCountryPack();
const wahis = (key, title, countryLabels, submissionRaw, points = []) => ({
  key,
  source: 'WAHIS',
  title,
  countryLabels,
  submissionRaw,
  sourcePoints: points.map(([latitude, longitude], index) => ({
    outbreakId: `${key}${index}`,
    latitude,
    longitude,
  })),
});
const gdacs = (key, sourceAlertLevel, countryLabels, extra = {}) => ({
  key,
  source: 'GDACS',
  title: 'Flood',
  countryLabels,
  sourcePoints: [],
  observations: [{ sourceAlertLevel, modifiedDateRaw: '2026-12-23T00:00:00' }],
  ...extra,
});
const notice = (id, level, countryLabels) => ({
  key: `CDC:${id}`,
  source: 'CDC',
  title: id,
  type: id,
  countryLabels,
  sourcePoints: [],
  publicationUpdateTime: '2026-12-01T00:00:00Z',
  notice: { level },
});
const alert = (Event, Severity, box) => ({
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [box[0], box[1]],
        [box[2], box[1]],
        [box[2], box[3]],
        [box[0], box[3]],
      ],
    ],
  },
  properties: { Event, Severity, Updated: 1 },
  states: ['Florida'],
});

test('only a source’s own level puts a threat first', () => {
  const sections = worldSections(
    threatsFrom(
      [
        notice('Ebola', 3, ['Uganda']),
        notice('Dengue', 1, ['Kenya']),
        gdacs('GDACS:1', 'Red', ['Fiji']),
        gdacs('GDACS:2', 'Orange', ['Peru']),
        gdacs('GDACS:3', undefined, ['Chile']),
        wahis('WAHIS:1', 'Rabies', ['Kenya'], '2026-12-20'),
        wahis('WAHIS:2', 'Rabies', ['Brazil'], '2026-12-22'),
      ],
      {
        alerts: [
          alert('Hurricane Warning', 'Extreme', [-82, 26, -81, 27]),
          alert('Flood Watch', 'Severe', [-82, 26, -81, 27]),
        ],
      },
    ),
  );
  const ids = Object.fromEntries(
    sections.map(({ id, threats }) => [id, threats.map((row) => row.id)]),
  );
  assert.deepEqual(
    new Set(ids.top),
    new Set(['CDC:Ebola', 'GDACS:1', 'NWS:Extreme:Hurricane Warning']),
  );
  // The rest are under their own source, and none is listed twice.
  assert.deepEqual(ids.notices, ['CDC:Dengue']);
  assert.deepEqual(ids.disasters, ['GDACS:2', 'GDACS:3']);
  assert.deepEqual(ids.weather, ['NWS:Severe:Flood Watch']);
  const { threats, all } = sections.find(({ id }) => id === 'animals');
  assert.equal(all.length, 1);
  assert.equal(threatHeading(threats[0]), 'Rabies in Brazil and Kenya');
  assert.equal(
    threatText(threats[0]),
    'Brazil and Kenya. 2 events in animals. WAHIS, reported Dec 22',
  );
});

test('outside the US leaves out US states and territories, and nothing shared with another country', () => {
  assert.equal(isAbroad(gdacs('1', 'Red', ['United States']), pack), false);
  assert.equal(isAbroad(gdacs('1', 'Red', ['Puerto Rico']), pack), false);
  assert.equal(
    isAbroad(gdacs('1', 'Red', ['United States', 'Mexico']), pack),
    true,
  );
  assert.equal(isAbroad(notice('Measles', 1, []), pack), true);
  assert.equal(isInUs(gdacs('1', 'Red', ['Puerto Rico']), pack), true);
  assert.equal(isInUs(notice('Measles', 1, []), pack), false);
  const [notices] = worldSections(
    threatsFrom([notice('A', 1, ['Haiti']), notice('B', 3, ['Uganda'])]),
    { highest: false },
  );
  assert.deepEqual(
    notices.threats.map(({ level }) => level),
    ['Level 3', 'Level 1'],
  );
});

test('a threat is looked at in the counties and countries its source gives', async () => {
  const [flu] = threatsFrom([
    wahis('1', 'Flu', ['United States of America'], '2026-12-20', [
      [33.75, -84.39],
    ]),
    wahis('2', 'Flu', ['France'], '2026-12-21'),
  ]);
  assert.deepEqual(
    (await threatAreas(flu, pack)).map(({ label }) => label),
    ['Fulton County, GA', 'France'],
  );
  // Opened from a symbol, it starts with the area that symbol is in.
  const areas = await threatAreas(flu, pack);
  const from = async (country, lon, lat) => {
    const record = flu.records.find(({ countryLabels }) =>
      countryLabels.includes(country),
    );
    return (await areaOfPoint(areas, record, { lon, lat }, pack))?.label;
  };
  assert.equal(await from('France', 2, 47), 'France');
  assert.equal(
    await from('United States of America', -84.39, 33.75),
    'Fulton County, GA',
  );
  const [storm] = threatsFrom([], {
    alerts: [alert('Hurricane Warning', 'Extreme', [-82, 26.4, -81.6, 26.75])],
  });
  const [first] = await threatAreas(storm, pack);
  assert.equal(first.label, 'Lee County, FL');
  assert.equal((await bundledPlaceFor(first.query)).area.id, '12071');

  // A drought's centre point does not name the county it is in.
  const [drought] = threatsFrom([
    gdacs('3', 'Orange', ['United States'], {
      locationPrecision: 'Country/region',
      sourcePoints: [{ latitude: 41, longitude: -100 }],
    }),
  ]);
  assert.deepEqual(
    (await threatAreas(drought, pack)).map(({ id }) => id),
    ['country:USA'],
  );
  const [region] = threatsFrom([notice('Polio', 2, ['Global'])]);
  assert.deepEqual(await threatAreas(region, pack), []);
});

test('a notice for some provinces opens in their country, and says it is the whole of it', async () => {
  const scope =
    'Ituri and Nord-Kivu Provinces of the Democratic Republic of the Congo';
  const record = notice('Ebola', 4, [scope]);
  assert.deepEqual(await threatAreas(threatsFrom([record])[0], pack), [
    {
      id: 'country:COD',
      label: 'Democratic Republic of the Congo (whole country)',
      query: 'Country of Democratic Republic of the Congo',
      time: 0,
    },
  ]);
  assert.equal(isAbroad(record, pack), true);
  const congo = await bundledPlaceFor('Democratic Republic of the Congo');
  const [country] = await eventScopes(congo);
  assert.equal(country.has(record), true, 'a search for the country lists it');
  // A province the notice names lists it too; one it does not name does not.
  for (const [name, listed] of [
    ['Nord-Kivu', true],
    ['Maniema', false],
  ]) {
    record.notice.title = `Ebola in ${scope}`;
    const [province] = await eventScopes(await bundledPlaceFor(name));
    assert.equal(province.has(record), listed, name);
  }
});

test('disease names lose the marks of the WOAH catalog', () => {
  for (const [name, plain] of [
    [
      'Mycobacterium tuberculosis complex (Inf. with)(2019-)',
      'Mycobacterium tuberculosis complex',
    ],
    [
      'Influenza A viruses of high pathogenicity (Inf. with) (non-poultry including wild birds) (2017-)',
      'Influenza A viruses of high pathogenicity (non-poultry including wild birds)',
    ],
    ['Anthrax', 'Anthrax'],
  ])
    assert.equal(plainDiseaseName(name), plain);
});

test('every country a threat can name is found again by its wording', async () => {
  const missing = [];
  for (const { iso, name } of pack.features) {
    const place = await bundledPlaceFor(countryQuery(name));
    if (place?.area?.id !== iso) missing.push(name);
  }
  assert.deepEqual(missing, []);
});

test('every lifeline has a status sentence, and its library layers are in the dashboard', () => {
  assert.equal(LIFELINES.length, 8);
  for (const { status, rows } of LIFELINES) {
    assert.match(status.text, /^Status/);
    for (const { layer } of rows)
      if (layer?.startsWith('lib-'))
        assert.ok(PILOT_LIBRARY_ENTRIES.includes(layer.slice(4)), layer);
  }
  assert.equal(new Set(LIFELINE_FACTS).size, LIFELINE_FACTS.length);
});
