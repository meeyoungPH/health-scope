import assert from 'node:assert/strict';
import test from 'node:test';
import { fromDegrees } from '../geo/ellipsoid.js';
import { clusterEventPoints, eventMarkerIcon } from './eventClusters.js';
import { EVENT_TOPICS } from './topics.js';

const [geology, weather, infections] = EVENT_TOPICS;

function point(id, key, lon, lat, topic = weather) {
  return {
    id,
    key,
    topic,
    kind: 'point',
    pos: { lon, lat },
    position: fromDegrees(lon, lat),
  };
}

const viewport = {
  width: 900,
  height: 500,
  project: ({ y, z }) => ({ x: 450 + y * 0.001, y: 250 - z * 0.001 }),
  isOccluded: ({ x }) => x > 0,
};

test('groups the visible side of the date line at a real source point and splits when zoomed in', () => {
  const across = point('a', 'GDACS:1', 179.9, 0);
  const beside = point('b', 'GDACS:2', -179.9, 0);
  const behindGlobe = point('c', 'GDACS:3', 0.1, 0);
  const offscreen = point('d', 'GDACS:4', 165, 0);
  const behindEye = point('e', 'GDACS:5', 180, 2);
  const markers = [behindGlobe, beside, offscreen, across, behindEye];
  const project = (position) =>
    position === behindEye.position ? null : viewport.project(position);
  const [cluster] = clusterEventPoints(markers, { ...viewport, project });
  assert.equal(cluster.kind, 'cluster');
  assert.deepEqual(cluster.choices, [across, beside]);
  assert.equal(cluster.count, 2);
  assert.equal(cluster.topic, weather);
  assert.equal(cluster.pos, across.pos);
  assert.deepEqual(cluster.counts, [{ topic: weather, count: 2 }]);
  assert.match(
    eventMarkerIcon(cluster, false).image.svg,
    new RegExp(weather.color),
  );
  assert.match(eventMarkerIcon(cluster, false).image.svg, />2<\/text>/);

  const zoomed = clusterEventPoints(markers, {
    ...viewport,
    project: (position) =>
      position === behindEye.position
        ? null
        : {
            x: 450 + position.y * 0.004,
            y: 250 - position.z * 0.004,
          },
  });
  assert.deepEqual(zoomed, [across, beside]);
});

test('same-location records stay distinct across sources while multiple points count once per record', () => {
  const first = point('a:0', 'GDACS:1', 180, 0, geology);
  const duplicate = point('a:1', 'GDACS:1', 180, 0, geology);
  const anotherLocation = point('a:2', 'GDACS:1', 178, 0, geology);
  const unrelated = point('b:0', 'WAHIS:1', 180, 0, infections);
  const markers = [unrelated, duplicate, anotherLocation, first];
  const [single, mixed] = clusterEventPoints(markers, viewport);
  assert.equal(single, anotherLocation);
  assert.equal(mixed.topic, null);
  assert.equal(mixed.count, 2);
  assert.deepEqual(mixed.choices, [first, unrelated]);
  assert.deepEqual(mixed.counts, [
    { topic: geology, count: 1 },
    { topic: infections, count: 1 },
  ]);
  const { image, scale } = eventMarkerIcon(mixed, true);
  assert.match(image.svg, />2<\/text>/);
  assert.doesNotMatch(image.svg, /<path /);
  assert.ok(scale > 1);

  assert.deepEqual(
    new Set(clusterEventPoints([duplicate, anotherLocation, first], viewport)),
    new Set([first, duplicate, anotherLocation]),
  );
});

test('a WAHIS cluster keeps overlapping outbreaks from the same event distinct', () => {
  const [one, two] = ['1', '2'].map((outbreakId) => ({
    ...point('wahis:' + outbreakId, 'WAHIS:1', 180, 0, infections),
    source: 'WAHIS',
    outbreakId,
    activityState: 'historical',
  }));
  const [cluster] = clusterEventPoints([one, two], viewport);
  assert.deepEqual(cluster.choices, [one, two]);
  assert.equal(cluster.count, 2);
  assert.equal(cluster.eventCount, 1);
  assert.equal(cluster.outbreakCount, 2);
  assert.match(eventMarkerIcon(cluster, false).image.svg, /dasharray="5 3"/);

  const open = { ...one, activityState: 'uncertain' };
  const [mixed] = clusterEventPoints([open, two], viewport);
  for (const marker of [open, mixed])
    assert.doesNotMatch(eventMarkerIcon(marker, false).image.svg, /dasharray/);
});
