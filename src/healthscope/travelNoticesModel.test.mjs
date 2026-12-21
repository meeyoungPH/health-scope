import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import {
  mapTravelNotices,
  filterTravelNotices,
  travelNoticeExtent,
} from './travelNoticesModel.js';
const pack = JSON.parse(
  await readFile(
    new URL('../data/local_data/natural_earth/countries.json', import.meta.url),
    'utf8',
  ),
);
const base = {
  id: 'example',
  title: 'Test in Kenya',
  titleScope: 'Kenya',
  summary: 'Notice',
  geographicScope: 'Notice',
  level: 2,
  status: 'Currently listed by CDC',
};
test('country references are explicitly approximate and aliases match exactly', () => {
  const [record] = mapTravelNotices(
    [
      {
        ...base,
        destinationNames: [
          'Côte d’Ivoire',
          'Republic of South Sudan',
          'Wallis and Futuna',
          'Unknown place',
        ],
      },
    ],
    pack,
  );
  assert.deepEqual(
    record.references.map((r) => r.iso),
    ['CIV', 'SDS', 'WLF'],
  );
  assert.deepEqual(record.unmapped, ['Unknown place']);
  assert.match(record.mappingNote, /Not an outbreak/);
});
test('subnational and global unspecified notices remain list-only, no whole-country severity inference', () => {
  const records = mapTravelNotices(
    [
      {
        ...base,
        title:
          'Ebola in Ituri Province of the Democratic Republic of the Congo',
        geographicScope: 'Ituri Province',
      },
      { ...base, title: 'Global Measles', titleScope: null, global: true },
    ],
    pack,
  );
  assert.ok(records.every((r) => r.references.length === 0));
  assert.match(records[0].mappingNote, /subnational/);
  assert.match(records[1].mappingNote, /global/);
});
test('country lists use current destinations, not list geography fallbacks', () => {
  const records = mapTravelNotices(
    [
      {
        ...base,
        title: 'Global Dengue',
        titleScope: null,
        global: true,
        destinationNames: ['Kenya', 'Wallis and Futuna'],
      },
    ],
    pack,
  );
  assert.equal(records[0].references.length, 2);
});
test('explicit country list does not override a subnational geographic qualification', () => {
  const [record] = mapTravelNotices(
    [
      {
        ...base,
        destinationNames: ['Kenya'],
        geographicScope: 'Cases in Nairobi.',
      },
    ],
    pack,
  );
  assert.equal(record.references.length, 0);
  assert.match(record.mappingNote, /subnational/);
});
test('filters keep list-only records and unlisted hidden until chosen', () => {
  const records = mapTravelNotices(
    [base, { ...base, id: 'old', status: 'No longer listed by CDC' }],
    pack,
  );
  assert.equal(filterTravelNotices(records, {}).length, 1);
  assert.equal(
    filterTravelNotices(records, { includeUnlisted: true }).length,
    2,
  );
  assert.equal(filterTravelNotices(records, { level: '4' }).length, 0);
  assert.equal(
    filterTravelNotices(records, { destination: 'Kenya', type: 'Test' }).length,
    1,
  );
});
test('multi-country title provides separate destination filters without splitting a known country name', () => {
  const records = mapTravelNotices(
    [
      {
        ...base,
        title: 'Test in Kenya and Uganda',
        titleScope: 'Kenya and Uganda',
      },
      {
        ...base,
        id: 'islands',
        title: 'Test in Wallis and Futuna',
        titleScope: 'Wallis and Futuna',
      },
    ],
    pack,
  );
  assert.deepEqual(records[0].destinationLabels, ['Kenya', 'Uganda']);
  assert.equal(
    filterTravelNotices(records, { destination: 'Uganda' }).length,
    1,
  );
  assert.deepEqual(records[1].destinationLabels, ['Wallis and Futuna']);
  assert.equal(records[1].references.length, 1);
});

test('map focus frames mapped country references and respects an active destination filter', () => {
  const [notice] = mapTravelNotices(
    [{ ...base, destinationNames: ['Kenya', 'Cuba', 'Unmatched'] }],
    pack,
  );
  const [kenya, cuba] = notice.references;
  assert.deepEqual(travelNoticeExtent(notice, 'Kenya'), kenya.bounds);
  assert.deepEqual(travelNoticeExtent(notice, 'Cuba'), cuba.bounds);
  assert.equal(travelNoticeExtent(notice, 'Unmatched'), null);
  const extent = travelNoticeExtent(notice, '');
  assert.equal(extent.west, cuba.bounds.west);
  assert.equal(extent.east, kenya.bounds.east);
  assert.deepEqual(notice.destinationLabels, ['Kenya', 'Cuba', 'Unmatched']);
});

test('map focus combines references across the antimeridian by the shorter span', () => {
  const notice = {
    references: [
      { bounds: { west: 175, east: 179, south: -20, north: -18 } },
      { bounds: { west: -179, east: -175, south: -19, north: -17 } },
    ],
  };
  assert.deepEqual(travelNoticeExtent(notice, ''), {
    west: 175,
    east: 185,
    south: -20,
    north: -17,
  });
});
