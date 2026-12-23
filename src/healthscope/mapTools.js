import { shallowReactive, watch } from 'vue';
import {
  createCameraOrientationAnimator,
  readCameraTargetFrame,
} from '../ui/cameraOrientationControls.js';
import { canvasOf, findCamera } from '../render/rendererOf.js';
import { stateBoundariesState } from './stateBoundariesState.js';

/** Basemaps that show the ground alone; the others name places themselves. */
const UNNAMED_BASEMAPS = new Set(['esri-imagery', 'bing-aerial']);

/**
 * Esri's place names and borders for satellite imagery, from the service that
 * serves the satellite basemap. Esri retires it in December 2029.
 */
export const PLACE_NAMES_IMAGERY = Object.freeze({
  kind: 'xyz',
  url: 'https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
  tiling: 'webMercator',
  maxLevel: 19,
  // Over weather and every other layer laid on the ground, so names read.
  zOrder: 10,
  credit: {
    text: 'Place names: Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS user community',
  },
});

const ZOOM_STEP = 0.5;
const CLOSEST_M = 250;
/** About where zooming out by hand stops. */
const FARTHEST_M = 40_000_000;

/** What the map tools show; null leaves a tool out. */
export const mapToolsState = shallowReactive({
  /** @type {((direction: 'in' | 'out') => void) | null} */
  zoom: null,
  /** Whether place names are wanted; null where the basemap has its own. */
  placeNames: null,
  togglePlaceNames: null,
});

/**
 * Zoom about the middle of the view, one step a call. Calls made while a step
 * is under way add up.
 */
export function createMapZoom(
  viewer,
  globe,
  {
    readFrame = readCameraTargetFrame,
    animator = createCameraOrientationAnimator(viewer, { duration: 300 }),
  } = {},
) {
  return {
    zoom(direction) {
      const factor = direction === 'in' ? ZOOM_STEP : 1 / ZOOM_STEP;
      if (globe?.isFlat?.()) {
        globe.zoomFlat?.(factor);
        return;
      }
      const wanted = animator.destination?.range;
      findCamera(viewer)?.cancelFlight?.();
      const frame = readFrame(viewer);
      if (!frame) return;
      const range = Math.min(
        FARTHEST_M,
        Math.max(CLOSEST_M, (wanted ?? frame.range) * factor),
      );
      animator.animate(frame, {
        heading: frame.heading,
        pitch: frame.pitch,
        range,
      });
    },
    cancel: animator.cancel,
  };
}

/**
 * Keep place names on the map while they are wanted and the basemap has none.
 * The State Department boundaries layer takes them off: Esri's names come
 * with Esri's borders, which can differ from it.
 */
export function installPlaceNames({
  globe,
  basemap,
  boundaries = stateBoundariesState,
  state = mapToolsState,
}) {
  let layer = null;
  let wanted = true;
  const update = () => {
    const unnamed = UNNAMED_BASEMAPS.has(basemap?.getActiveId?.());
    const offered = unnamed && !boundaries.enabled;
    state.placeNames = offered ? wanted : null;
    if (offered && wanted) layer ??= globe.imagery.add(PLACE_NAMES_IMAGERY);
    if (layer) layer.show = offered && wanted;
  };
  state.togglePlaceNames = () => {
    wanted = !wanted;
    update();
  };
  const unsubscribe = basemap?.subscribe?.(update);
  const unwatch = watch(() => boundaries.enabled, update, { flush: 'sync' });
  update();
  return () => {
    unsubscribe?.();
    unwatch();
    layer?.remove();
    layer = null;
    state.placeNames = null;
    state.togglePlaceNames = null;
  };
}

/** Offer the zoom buttons and place names; returns what takes them back. */
export function installMapTools({ viewer, globe, basemap }) {
  const { zoom, cancel } = createMapZoom(viewer, globe);
  const canvas = canvasOf(viewer);
  // A hand on the map ends a step under way.
  const events = ['pointerdown', 'wheel'];
  for (const type of events)
    canvas?.addEventListener(type, cancel, { passive: true });
  mapToolsState.zoom = zoom;
  const stopNames = globe?.imagery
    ? installPlaceNames({ globe, basemap })
    : null;
  return () => {
    for (const type of events) canvas?.removeEventListener(type, cancel);
    cancel();
    mapToolsState.zoom = null;
    stopNames?.();
  };
}
