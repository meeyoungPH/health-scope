import test from 'node:test';
import assert from 'node:assert/strict';
import { bindRenderer } from '../render/rendererOf.js';
import {
  cross,
  distance,
  dot,
  eastNorthUp,
  fromDegrees,
  frameVector,
  magnitude,
  negativePiToPi,
  normalize,
  rayEllipsoid,
  sub,
  toLonLatH,
  toRadians,
} from '../geo/index.js';
import { centerOn, centeredView, headingOf } from './centerOn.js';
import { placeOfClick } from './linkedFeatures.js';

const desktop = { width: 1440, height: 900, left: 430, top: 64, bottom: 900 };
const phone = { width: 390, height: 844, left: 0, top: 0, bottom: 371 };

/** A camera over a place, north up, tilted down by `pitch` degrees. */
function poseOver(lon, lat, height, { width, height: tall }, pitch = -90) {
  const position = fromDegrees(lon, lat, height);
  const frame = eastNorthUp(position);
  const p = toRadians(pitch);
  const direction = frameVector(frame, {
    x: 0,
    y: Math.cos(p),
    z: Math.sin(p),
  });
  const up = frameVector(frame, { x: 0, y: -Math.sin(p), z: Math.cos(p) });
  return {
    lon,
    lat,
    height,
    position,
    direction,
    up,
    right: cross(direction, up),
    fovy:
      width > tall ? 2 * Math.atan((Math.tan(0.5236) * tall) / width) : 1.05,
    aspectRatio: width / tall,
  };
}

/** Where a view shows a place, in pixels. */
function screenOf({ destination, orientation }, pose, open, place) {
  const { direction, up } = orientation;
  const right = cross(direction, up);
  const v = sub(place, destination);
  const depth = dot(v, direction);
  const tan = Math.tan(pose.fovy / 2);
  return {
    x: (dot(v, right) / depth / tan / pose.aspectRatio + 1) * (open.width / 2),
    y: (1 - dot(v, up) / depth / tan) * (open.height / 2),
  };
}

const near = (value, wanted, within, name) =>
  assert.ok(Math.abs(value - wanted) <= within, `${name}: ${value} ${wanted}`);

test('a place lands in the middle of the open map at the same zoom', () => {
  const target = fromDegrees(-84.4, 33.9);
  for (const [open, pitch] of [
    [desktop, -90],
    [desktop, -45],
    [phone, -90],
  ]) {
    const pose = poseOver(-95, 40, 600_000, open, pitch);
    const view = centeredView(pose, target, open);
    const at = screenOf(view, pose, open, target);
    near(at.x, (open.left + open.width) / 2, 0.5, 'x');
    near(at.y, (open.top + open.bottom) / 2, 0.5, 'y');
    near(toLonLatH(view.destination).height, pose.height, 9000, 'height');
  }
});

test('a view of the whole globe brings the place to the middle of the globe', () => {
  const target = fromDegrees(102, 15);
  for (const open of [desktop, phone]) {
    const pose = poseOver(-95, 40, 20_000_000, open);
    const view = centeredView(pose, target, open);
    const at = screenOf(view, pose, open, target);
    assert.ok(at.x > open.left && at.x < open.width, `x ${at.x}`);
    assert.ok(at.y > open.top && at.y < open.bottom, `y ${at.y}`);
    const heading = headingOf({
      position: view.destination,
      ...view.orientation,
    });
    near(negativePiToPi(heading), 0, 0.001, 'north up');
    // Seen from above, not along the ground.
    const toEye = normalize(sub(view.destination, target));
    assert.ok(dot(toEye, normalize(target)) > Math.cos(toRadians(41)));
    if (open === desktop) near(at.x, 720, 0.5, 'middle of the globe');
    if (open === desktop)
      near(
        distance(view.destination, target),
        pose.height,
        pose.height * 0.1,
        'zoom kept',
      );
  }
});

test('no ground in the middle of the screen gives no view', () => {
  const pose = poseOver(0, 0, 1000, desktop, 20);
  assert.equal(centeredView(pose, fromDegrees(1, 1), desktop), null);
});

function mapWith({ flat = false, pose, ground = null }) {
  const viewer = {};
  const flights = [];
  const canvas = { clientWidth: 1440, clientHeight: 900 };
  const unbind = bindRenderer(viewer, {
    canvas,
    camera: {
      on: () => () => {},
      pose: () => pose,
      flyTo: (destination, options) => flights.push({ destination, options }),
    },
    globe: { isFlat: () => flat },
    query: {
      pickRay: () => ({ origin: pose.position, direction: pose.direction }),
      pickGlobe: rayEllipsoid,
      sampleHeightNow: () => ground,
      // A flat map ten pixels to a degree.
      pickEllipsoid: (x, y) =>
        fromDegrees(pose.lon + (x - 720) / 10, pose.lat - (y - 450) / 10),
    },
  });
  return { viewer, flights, unbind };
}

test('the flat map moves sideways only', (t) => {
  const pose = poseOver(10, 20, 5_000_000, desktop);
  const { viewer, flights, unbind } = mapWith({ flat: true, pose });
  t.after(unbind);
  assert.equal(centerOn(viewer, { lon: 30, lat: 5 }, { open: desktop }), true);
  const [{ destination }] = flights;
  near(destination.lon, 30 - 21.5, 1e-6, 'lon');
  near(destination.lat, 5 + 3.2, 1e-6, 'lat');
  assert.equal(destination.height, pose.height);
});

test('reduced motion moves at once, and a bad place not at all', (t) => {
  const pose = poseOver(10, 20, 5_000_000, desktop);
  const { viewer, flights, unbind } = mapWith({ pose });
  t.after(unbind);
  assert.equal(centerOn(viewer, null), false);
  assert.equal(centerOn(viewer, { lon: NaN, lat: 5 }), false);
  assert.equal(flights.length, 0);
  centerOn(viewer, { lon: 30, lat: 5 }, { open: null, reducedMotion: true });
  assert.equal(flights[0].options.durationS, 0);
  assert.ok(magnitude(flights[0].destination) > 6_378_137);
});

test('a coarse globe far off does not change the zoom', (t) => {
  const pose = poseOver(-101, 21, 23_000_000, desktop);
  const { viewer, flights, unbind } = mapWith({ pose, ground: -900_000 });
  t.after(unbind);
  centerOn(viewer, { lon: -156, lat: 71 }, { open: desktop });
  const { height } = toLonLatH(flights[0].destination);
  near(height, pose.height, 30_000, 'height');
});

test('a click turns the map to the symbol, or to the ground clicked on', () => {
  const query = { project: () => ({ x: 100, y: 100 }) };
  const ground = () => 'ground';
  const identity = { lon: 1, lat: 2 };
  const at = { lon: 5, lat: 6 };
  const click = (descriptor, x) =>
    placeOfClick(descriptor, { x, y: 100 }, query, ground);
  assert.equal(click({ at, identity }, 100), at);
  assert.deepEqual(click({ identity }, 110), identity);
  // A pipeline's record starts far from where it was clicked.
  assert.equal(click({ identity }, 400), 'ground');
  assert.equal(click({}, 100), 'ground');
});
