/**
 * Turn the map until a chosen place is in the middle of its open part, beside
 * the dashboard rather than under it. The zoom, tilt and heading stay.
 */
import {
  acosClamped,
  add,
  dot,
  eastNorthUp,
  framePoint,
  frameVector,
  fromDegrees,
  geodeticSurfaceNormal,
  inverseFramePoint,
  inverseFrameVector,
  lerp,
  magnitude,
  negativePiToPi,
  norm180,
  normalize,
  positionToEcef,
  rayEllipsoid,
  rotate,
  scale,
  sub,
  toLonLatH,
  toRadians,
} from '../geo/index.js';
import { isFollowing } from '../data/followed.js';
import { cancelCameraArrival } from '../data/cameraArrival.js';
import {
  canvasOf,
  findCamera,
  findGlobe,
  findQuery,
} from '../render/rendererOf.js';
import { heightsOf } from '../queries/heights.js';
import { openMap } from './visibleFrame.js';

const STRAIGHT_DOWN = -Math.PI / 2;
const FLIGHT_S = 0.8;
const EARTH_RADIUS_M = 6_378_137;
/**
 * Heights the Earth's ground has, in metres. From far off the globe is drawn
 * in facets, whose middles can lie hundreds of kilometres under its surface.
 */
const isGround = (height) => height > -500 && height < 9000;
/** How far from the edge of the open map the place must land, in pixels. */
const EDGE_PX = 40;
/** Farther round the globe than this from the middle, a place is seen edge-on. */
const MAX_LEAN = toRadians(40);
/** From the middle of the open map to the middle of the screen. */
const STEPS = [0, 0.25, 0.5, 0.75, 1];
/** Closer in, for a globe too small to reach the open part of the map. */
const CLOSER = [1, 0.75, 0.55, 0.4, 0.3, 0.2];

/** The compass bearing of the top of the screen. */
export function headingOf({ position, direction, up }) {
  const { x: east, y: north } = eastNorthUp(position);
  // Along the ground both point the same way; straight down only `up` does.
  const ahead = add(up, direction);
  return Math.atan2(dot(ahead, east), dot(ahead, north));
}

/**
 * Swing a view about the target until its heading is what it was: a place
 * beside the middle of a globe view has its own north, which leans.
 */
function keepHeading(target, axis, heading, view) {
  let { destination } = view;
  let { direction, up } = view.orientation;
  for (let i = 0; i < 6; i++) {
    const off = negativePiToPi(
      heading - headingOf({ position: destination, direction, up }),
    );
    if (Math.abs(off) < 1e-4) break;
    // Headings run clockwise, turns about the vertical the other way.
    const swing = (v) => rotate(v, axis, -off);
    destination = add(target, swing(sub(destination, target)));
    direction = swing(direction);
    up = swing(up);
  }
  return { destination, orientation: { direction, up } };
}

/**
 * The view that shows `target` where the open part of the map has its middle.
 *
 * With the whole globe in view the place comes to the middle of the globe
 * instead, or as near it as the dashboard leaves open. Only when the globe is
 * too small to reach the open part, as on a phone, is the view closer.
 * @param {import('../render/contract/camera').CameraPose} pose
 * @param {{x: number, y: number, z: number}} target
 * @param {{width: number, height: number, left: number, top?: number, bottom: number}} open
 * @param {{x: number, y: number, z: number}} [middle] the ground in the middle
 *   of the screen, when it is higher than sea level
 * @returns {{destination: object, orientation: object} | null} null when the
 *   middle of the screen shows no ground
 */
export function centeredView(pose, target, open, middle) {
  const { width, height, left, top = 0, bottom } = open;
  const tan = Math.tan(pose.fovy / 2);
  const rayAt = ({ x, y }) =>
    normalize(
      add(
        pose.direction,
        add(
          scale(pose.right, ((2 * x) / width - 1) * tan * pose.aspectRatio),
          scale(pose.up, (1 - (2 * y) / height) * tan),
        ),
      ),
    );
  const leanAt = (ground, eye) =>
    acosClamped(
      dot(geodeticSurfaceNormal(ground), normalize(sub(eye, ground))),
    );
  const center =
    middle ??
    rayEllipsoid({ origin: pose.position, direction: pose.direction });
  if (!center) return null;
  const away = sub(pose.position, center);
  const groundM = toLonLatH(center)?.height ?? 0;
  const spots = STEPS.map((t) => ({
    x: lerp((left + width) / 2, width / 2, t),
    y: lerp((top + bottom) / 2, height / 2, t),
  })).filter(
    ({ x, y }) =>
      x >= left + EDGE_PX && y >= top + EDGE_PX && y <= bottom - EDGE_PX,
  );
  // The whole globe is in view when its edge is inside the screen's.
  const edge = Math.asin(
    Math.min(1, EARTH_RADIUS_M / magnitude(pose.position)),
  );
  if (edge < Math.atan(tan * Math.min(1, pose.aspectRatio))) spots.reverse();
  for (const share of CLOSER) {
    const eye = add(center, scale(away, share));
    const limit = leanAt(center, eye) + MAX_LEAN;
    for (const spot of spots) {
      const sea = rayEllipsoid({ origin: eye, direction: rayAt(spot) });
      if (!sea || leanAt(sea, eye) > limit) continue;
      const { lon, lat } = toLonLatH(sea);
      // The view of this ground becomes the view of the target.
      const from = eastNorthUp(fromDegrees(lon, lat, groundM));
      const to = eastNorthUp(target);
      const turn = (v) => frameVector(to, inverseFrameVector(from, v));
      return keepHeading(target, to.z, headingOf(pose), {
        destination: framePoint(to, inverseFramePoint(from, eye)),
        orientation: { direction: turn(pose.direction), up: turn(pose.up) },
      });
    }
  }
  return null;
}

/**
 * Fly so that a place is in the middle of the open map.
 * @param {object} viewer
 * @param {{lon: number, lat: number} | {x: number, y: number, z: number}} place
 * @returns {boolean} Whether a flight started.
 */
export function centerOn(
  viewer,
  place,
  {
    open = openMap({ filling: true }),
    reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')
      ?.matches === true,
  } = {},
) {
  const camera = findCamera(viewer);
  const query = findQuery(viewer);
  const canvas = canvasOf(viewer);
  // What the camera follows is in the middle already.
  if (!camera?.flyTo || !canvas || !place || isFollowing(viewer)) return false;
  const point = 'lon' in place ? place : toLonLatH(place);
  if (!Number.isFinite(point?.lon) || !Number.isFinite(point?.lat))
    return false;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!(width > 0 && height > 0)) return false;
  const area = open ?? { width, height, left: 0, top: 0, bottom: height };
  const ask = (question) => {
    try {
      return question() ?? null;
    } catch {
      return null;
    }
  };
  const pose = camera.pose();
  const options = { durationS: reducedMotion ? 0 : FLIGHT_S };
  let destination;
  if (findGlobe(viewer)?.isFlat?.()) {
    const at = (x, y) => {
      const ground = ask(() => query?.pickEllipsoid(x, y));
      return ground && toLonLatH(ground);
    };
    const seen = at(
      (area.left + area.width) / 2,
      ((area.top ?? 0) + area.bottom) / 2,
    );
    const shift = seen
      ? { lon: norm180(pose.lon - seen.lon), lat: pose.lat - seen.lat }
      : { lon: 0, lat: 0 };
    destination = {
      lon: norm180(point.lon + shift.lon),
      lat: Math.max(-89, Math.min(89, point.lat + shift.lat)),
      height: pose.height,
    };
  } else {
    const drawn = ask(() =>
      query?.pickGlobe(query.pickRay(width / 2, height / 2)),
    );
    const middle = drawn && isGround(toLonLatH(drawn)?.height) ? drawn : null;
    const sampled = heightsOf(viewer).now(point);
    const ground = isGround(sampled)
      ? sampled
      : middle
        ? toLonLatH(middle).height
        : 0;
    const target = positionToEcef({ ...point, height: ground });
    const view = centeredView(pose, target, area, middle ?? undefined);
    destination = view?.destination ?? {
      lon: point.lon,
      lat: point.lat,
      height: pose.height,
    };
    options.orientation = view?.orientation ?? {
      heading: 0,
      pitch: STRAIGHT_DOWN,
      roll: 0,
    };
    // Level, not up over an arc and down again.
    options.maxHeight = Math.min(
      pose.height,
      view ? toLonLatH(destination).height : pose.height,
    );
  }
  if (Object.values(destination).some((value) => !Number.isFinite(value)))
    return false;
  cancelCameraArrival(viewer);
  camera.flyTo(destination, options);
  return true;
}
