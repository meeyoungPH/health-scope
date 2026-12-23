import assert from 'node:assert/strict';
import test from 'node:test';
import { eventScopes } from './eventScope.js';
import { createHealthScopePlaceSearch } from './placeSearch.js';

const search = createHealthScopePlaceSearch({
  fetchImpl: async () => {
    assert.fail('bundled places need no online provider');
  },
});
const find = async (query) =>
  eventScopes((await search.geocode(query)).place);
const event = (name, latitude, longitude, extra = {}) => ({
  source: 'GDACS',
  countries: name ? [{ name }] : [],
  countryLabels: name ? [name] : [],
  sourcePoints: Number.isFinite(latitude) ? [{ latitude, longitude }] : [],
  ...extra,
});
const notice = (label) =>
  event(null, undefined, undefined, { source: 'CDC', countryLabels: [label] });

test('a county keeps only events with a point inside its outline', async () => {
  const [county, country, ...rest] = await find('Fulton County, Georgia');
  assert.deepEqual(rest, []);
  assert.equal(county.label, 'Fulton County');
  assert.equal(country.label, 'United States');
  const inside = event('United States', 33.79, -84.47);
  const beside = event('United States', 33.77, -84.2);
  assert.equal(county.has(inside), true);
  assert.equal(county.has(beside), false);
  assert.equal(country.has(beside), true);
  // A point at sea still belongs to the country its source names.
  assert.equal(country.has(event('United States', 28, -90)), true);
  assert.equal(country.has(event(null, 39, -98)), true);
  assert.equal(country.has(event('Canada', 56, -106)), false);
});

test('a state also keeps events whose source names it without a point', async () => {
  const [state] = await find('Georgia, US');
  const named = (iso) =>
    event('United States', undefined, undefined, { subdivisions: [{ iso }] });
  assert.equal(state.has(named('US-GA')), true);
  assert.equal(state.has(named('US-AL')), false);
});

test('a country is one choice and covers its notices and unmapped reports', async () => {
  const scopes = await find('Canada');
  assert.deepEqual(
    scopes.map(({ id, label }) => [id, label]),
    [['country', 'Canada']],
  );
  const [canada] = scopes;
  assert.equal(canada.has(notice('Canada')), true);
  assert.equal(canada.has(notice('Manitoba, Canada')), true);
  assert.equal(canada.has(notice('Global / location unspecified')), false);
  assert.equal(
    canada.has(event('Canada', undefined, undefined, { source: 'WAHIS' })),
    true,
  );
});

test('a city counts events within 50 km and finds its country', async () => {
  const [near, country] = await find('Tucker, GA');
  assert.equal(near.label, 'Within 50 km of Tucker');
  assert.equal(near.has(event('United States', 33.75, -84.39)), true);
  assert.equal(near.has(event('United States', 32.84, -83.63)), false);
  assert.equal(country.label, 'United States');
  // A bare coordinate names no country, so its position decides.
  const [, kenya] = await eventScopes({ lat: 0.2, lng: 37, label: '0.2, 37' });
  assert.equal(kenya.label, 'Kenya');
});

test('no search and places too large to be near limit nothing', async () => {
  assert.deepEqual(await eventScopes(null), []);
  assert.deepEqual(
    await eventScopes({
      lat: 0,
      lng: -30,
      label: 'Atlantic Ocean',
      viewport: {
        southwest: { lat: -60, lng: -80 },
        northeast: { lat: 60, lng: 20 },
      },
    }),
    [],
  );
});
