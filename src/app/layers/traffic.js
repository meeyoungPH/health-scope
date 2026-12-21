import { createTrafficLayer } from '../../layers/traffic/index.js';
import * as credits from '../../data/dataCredits.js';
import * as ground from '../../data/groundFloor.js';
import * as render from '../../renderGovernor.js';
import {
  cameraOf,
  canvasOf,
  drawOf,
  findQuery,
} from '../../render/rendererOf.js';
import { fromDegrees, toLonLatH } from '../../geo/ellipsoid.js';
import {
  clampBoundsAroundCenter,
  deriveFetchCenter,
} from '../../data/trafficBounds.js';
import { requestWithDeadline } from '../../sources/requestDeadline.js';
import { validTileBounds } from '../../sources/vectorTiles.js';
import { createReticleFootprint } from '../../layers/traffic/footprint.js';
import {
  ACTIVATION_ALTITUDE,
  CAMERA_CHANGED_THRESHOLD,
  FAST_FETCH_ALTITUDE,
  FETCH_DEBOUNCE,
  MAX_LOOKAT_PULL_KM,
} from '../../layers/traffic/policy.js';
import { msg } from '../../i18n/index.js';

/** Construct one layer using the application scene owners and a supplied source. */
export function createApplicationTraffic({ source, surface }) {
  return createTrafficLayer({
    source,
    services: { credits, render, ground: surface?.groundFloor || ground },
  });
}

const ROAD_CONTEXT_NAME = msg('Road context (OpenStreetMap)');
const ROAD_CONTEXT_SOURCE = 'OpenStreetMap via OpenFreeMap';
const ROAD_STATUS_UNKNOWN = msg('Closure and incident status unknown');
const ROAD_LINE_STYLE = Object.freeze({
  kind: 'solid',
  color: Object.freeze([0.92, 0.92, 0.92, 0.85]),
});
const ROAD_LINE_LIMIT = 1500;
let roadContextInstances = 0;

/** Build the pilot's static roads, with the legacy traffic ID for share links. */
export function createApplicationRoadContext({ source }) {
  const footprintOf = createReticleFootprint();
  let viewer, camera, lines, listeners, timer, request, viewportKey;
  let count = 0;
  let status = 'idle';
  let detail = ROAD_STATUS_UNKNOWN;
  let partial = false;
  let jumping = false;

  function clearRoads() {
    if (count) {
      lines.clear();
      credits.hideOsmCredit(viewer, 'traffic');
      render.governorRequestRender('road-context-clear');
    }
    count = 0;
    partial = false;
  }

  function cancelLoad() {
    request?.abort();
    request = null;
    viewportKey = null;
    clearRoads();
  }

  function boundsAt(pose) {
    const query = findQuery(viewer);
    const canvas = canvasOf(viewer);
    const width = canvas?.clientWidth || canvas?.width || 0;
    const height = canvas?.clientHeight || canvas?.height || 0;
    const footprint =
      width && height && pose.position
        ? footprintOf({ camera, query, width, height }, pose.height)
        : null;
    if (footprint && validTileBounds(footprint)) return footprint;
    const rectangle = camera.viewRectangle();
    if (!rectangle) return null;
    const hit = width && height && query?.pickEllipsoid(width / 2, height / 2);
    const at = hit && toLonLatH(hit);
    const center = deriveFetchCenter({
      nadirLat: pose.lat,
      nadirLon: pose.lon,
      hitLat: at?.lat,
      hitLon: at?.lon,
      maxPullKm: MAX_LOOKAT_PULL_KM,
    });
    return center && clampBoundsAroundCenter(rectangle, center);
  }

  async function loadViewport() {
    const pose = camera.pose();
    if (!Number.isFinite(pose.height) || pose.height > ACTIVATION_ALTITUDE) {
      cancelLoad();
      status = 'zoom-in';
      detail = msg('Zoom in to see mapped roads');
      return;
    }
    const bounds = boundsAt(pose);
    if (!bounds || !validTileBounds(bounds)) {
      cancelLoad();
      status = 'empty';
      detail = msg('Road coverage unavailable for this view');
      return;
    }
    const majorOnly = pose.height > FAST_FETCH_ALTITUDE;
    const key =
      bounds.coverage?.key ||
      [bounds.south, bounds.west, bounds.north, bounds.east]
        .map((edge) => edge.toFixed(3))
        .join(',');
    const nextKey = `${majorOnly}:${key}`;
    if (viewportKey === nextKey) return;
    cancelLoad();
    viewportKey = nextKey;
    const controller = new AbortController();
    request = controller;
    status = 'loading';
    detail = msg('Loading mapped roads');
    try {
      const roads = await requestWithDeadline(
        async (signal) => {
          const response = await source.requestOsmRoads(bounds, {
            majorOnly,
            signal,
          });
          if (!response.ok) throw new Error('Road request failed');
          const data = await response.json();
          if (!Array.isArray(data?.roads))
            throw new Error('Malformed road snapshot');
          return data;
        },
        { signal: controller.signal, timeoutMs: 20000 },
      );
      if (request !== controller) return;
      const items = [];
      for (const road of roads.roads) {
        const coordinates = road?.coordinates;
        if (
          !Array.isArray(coordinates) ||
          coordinates.length < 2 ||
          !coordinates.every(
            (point) =>
              Array.isArray(point) &&
              Number.isFinite(point[0]) &&
              Math.abs(point[0]) <= 180 &&
              Number.isFinite(point[1]) &&
              Math.abs(point[1]) <= 90,
          )
        )
          continue;
        items.push({
          id: `road:${items.length}`,
          positions: coordinates.map(([lon, lat]) => fromDegrees(lon, lat)),
          widthPx: 2,
          mode: 'draped',
          style: ROAD_LINE_STYLE,
        });
        if (items.length === ROAD_LINE_LIMIT) break;
      }
      partial = Boolean(
        roads.partial ||
        roads.detailLimited ||
        roads.roads.length > items.length,
      );
      if (items.length) {
        lines.set(items);
        count = items.length;
        credits.showOsmCredit(viewer, 'traffic', { openMapTiles: true });
        render.governorRequestRender('road-context-draw');
      }
      status = count ? 'mapped' : partial ? 'unavailable' : 'empty';
      detail = count
        ? msg('Static roads')
        : partial
          ? msg('Mapped roads unavailable')
          : msg('No mapped road segments returned');
    } catch {
      if (request !== controller) return;
      clearRoads();
      status = 'unavailable';
      detail = msg('Mapped roads unavailable');
      viewportKey = null;
    }
  }

  function scheduleLoad(delay) {
    if (jumping) return;
    clearTimeout(timer);
    timer = setTimeout(loadViewport, delay);
  }

  return {
    id: 'traffic',
    name: ROAD_CONTEXT_NAME,
    source: ROAD_CONTEXT_SOURCE,
    updateInterval: 0,
    init(scene) {
      viewer = scene;
      camera = cameraOf(scene);
      lines = drawOf(scene).lines({
        id: `road-context:${++roadContextInstances}`,
        clampTo: 'both',
        pickable: false,
      });
    },
    enable() {
      if (listeners) return;
      listeners = [
        camera.on('changed', () => scheduleLoad(FETCH_DEBOUNCE), {
          threshold: CAMERA_CHANGED_THRESHOLD,
        }),
        camera.on('moveEnd', () => scheduleLoad(0)),
      ];
      scheduleLoad(0);
    },
    disable() {
      for (const remove of listeners || []) remove();
      listeners = null;
      jumping = false;
      clearTimeout(timer);
      cancelLoad();
      status = 'idle';
      detail = ROAD_STATUS_UNKNOWN;
    },
    destroy() {
      this.disable();
      lines?.dispose();
    },
    beginWorldJump() {
      jumping = true;
      clearTimeout(timer);
      cancelLoad();
    },
    endWorldJump() {
      jumping = false;
      if (listeners) scheduleLoad(0);
    },
    update() {},
    // Old shares and saved scenes can still supply flow and simulation options.
    setParams() {},
    getParams: () => ({}),
    getStats() {
      const statusMessage =
        detail === ROAD_STATUS_UNKNOWN
          ? detail
          : `${detail} · ${ROAD_STATUS_UNKNOWN}`;
      return {
        source: ROAD_CONTEXT_SOURCE,
        count,
        mode: 'static',
        status,
        partial,
        loading: status === 'loading',
        loadingLabel: statusMessage,
        statusMessage,
        error: status === 'unavailable' ? statusMessage : null,
      };
    },
  };
}
