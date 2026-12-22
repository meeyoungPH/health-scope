import test from 'node:test';
import assert from 'node:assert/strict';
import { frameInOpenMap } from './visibleFrame.js';

const open = { width: 1440, height: 900, left: 430, bottom: 800 };

test('an area lands right of the dashboard and above the search field', () => {
  for (const bbox of [
    [-84.85, 33.5, -84.1, 34.19],
    [-106.6, 25.8, -93.5, 36.5],
    [0, 0, 4, 1],
  ]) {
    const [west, south, east, north] = frameInOpenMap(bbox, open);
    const x = (lon) => ((lon - west) / (east - west)) * open.width;
    const y = (lat) => ((north - lat) / (north - south)) * open.height;
    assert.ok(x(bbox[0]) >= open.left - 1e-6 && x(bbox[2]) <= 1440 + 1e-6);
    assert.ok(y(bbox[3]) >= -1e-6 && y(bbox[1]) <= open.bottom + 1e-6);
  }
});

test('a country-sized area, or a map nothing covers, keeps its own box', () => {
  const alaska = [-187.5, 51.6, -130, 71.4];
  assert.equal(frameInOpenMap(alaska, open), alaska);
  const county = [-84.85, 33.5, -84.1, 34.19];
  assert.equal(frameInOpenMap(county, null), county);
});
