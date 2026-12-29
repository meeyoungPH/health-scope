import assert from 'node:assert/strict';
import test from 'node:test';
import { aboutEntity, aboutFeature, alertsAt } from './itemAnswer.js';
import { bundledPlaceFor } from './placeSearch.js';
import { placeTrail } from './placeTrail.js';

const fact = (field, value, label = field) => ({ field, label, value });

test('a delayed airport leads with its status and the delay, once each', () => {
  const about = aboutEntity({
    layerId: 'lib-faa-airport-status',
    title: 'SAN FRANCISCO INTL (SFO)',
    facts: [
      fact('status', 'Ground delay'),
      fact('detail', 'Average 1 hour, longest 3 hours'),
      fact('reason', 'Wind'),
      fact('code', 'SFO'),
      fact('city', 'SAN FRANCISCO'),
    ],
  });
  assert.equal(about.title, 'San Francisco International (SFO)');
  assert.equal(about.state, 'Ground delay');
  assert.deepEqual(
    about.figures.map(({ number }) => number),
    ['1 hour', '3 hours'],
  );
  assert.deepEqual(
    about.facts.map(({ value }) => value),
    ['Wind'],
  );
});

test('a feature keeps only web links, and an unknown value says so', () => {
  const about = aboutFeature({
    title: 'A',
    url: 'javascript:alert(1)',
    facts: [{ label: 'Beds', value: null }],
  });
  assert.equal(about.url, '');
  assert.equal(about.facts[0].value, 'Unknown');
});

test('an alert is said to be in force only inside its own area', () => {
  const ring = [
    [0, 0],
    [2, 0],
    [2, 2],
    [0, 2],
    [0, 0],
  ];
  const alerts = [
    {
      geometry: { type: 'Polygon', coordinates: [ring] },
      properties: { Event: 'Flood Warning' },
    },
  ];
  assert.deepEqual(alertsAt(alerts, 1, 1), ['Flood Warning']);
  assert.deepEqual(alertsAt(alerts, 5, 5), []);
});

test('the way back up names every larger place, and each is found again', async () => {
  const lee = await bundledPlaceFor('Lee County, Florida');
  const steps = await placeTrail(lee);
  assert.deepEqual(
    steps.map(({ label }) => label),
    ['United States', 'Florida'],
  );
  for (const { query } of steps) assert.ok(await bundledPlaceFor(query), query);
  assert.deepEqual(
    (await placeTrail({ lat: 0, lng: 37 })).map(({ label }) => label),
    ['Kenya'],
  );
  assert.deepEqual(await placeTrail(null), []);
});
