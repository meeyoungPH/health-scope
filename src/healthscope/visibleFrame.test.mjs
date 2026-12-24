import test from 'node:test';
import assert from 'node:assert/strict';
import { findAdminCandidates } from '../data/adminBoundaries.js';
import { frameInOpenMap, mainBox } from './visibleFrame.js';

const open = { width: 1440, height: 900, left: 430, top: 64, bottom: 800 };

test('an area lands right of the dashboard and below the bar of views', () => {
  for (const bbox of [
    [-84.85, 33.5, -84.1, 34.19],
    [-106.6, 25.8, -93.5, 36.5],
    [0, 0, 4, 1],
  ]) {
    const [west, south, east, north] = frameInOpenMap(bbox, open);
    const x = (lon) => ((lon - west) / (east - west)) * open.width;
    const y = (lat) => ((north - lat) / (north - south)) * open.height;
    assert.ok(x(bbox[0]) >= open.left - 1e-6 && x(bbox[2]) <= 1440 + 1e-6);
    assert.ok(
      y(bbox[3]) >= open.top - 1e-6 && y(bbox[1]) <= open.bottom + 1e-6,
    );
  }
});

test('a country-sized area, or a map nothing covers, keeps its own box', () => {
  const alaska = [-187.5, 51.6, -130, 71.4];
  assert.equal(frameInOpenMap(alaska, open), alaska);
  const county = [-84.85, 33.5, -84.1, 34.19];
  assert.equal(frameInOpenMap(county, null), county);
});

test('a country is framed around its main land, without far territories', async () => {
  const boxes = {};
  for (const name of [
    'France',
    'Netherlands',
    'Norway',
    'United States of America',
    'Portugal',
    'New Zealand',
  ]) {
    const area = (await findAdminCandidates(name)).find(
      ({ kind }) => kind === 'country',
    );
    boxes[name] = [mainBox(area.polygons), area.bbox];
  }
  const [france] = boxes.France;
  assert.ok(france[0] > -6 && france[1] > 41 && france[2] < 10);
  const [netherlands] = boxes.Netherlands;
  assert.ok(netherlands[0] > 3 && netherlands[1] > 50);
  // Svalbard is near enough; Bouvet Island, off Antarctica, is not.
  const [norway] = boxes.Norway;
  assert.ok(norway[1] > 57 && norway[3] > 80);
  // Alaska, Hawaii, the Azores and the Chatham Islands stay in the frame.
  for (const name of ['United States of America', 'Portugal', 'New Zealand'])
    assert.deepEqual(...boxes[name]);
});
