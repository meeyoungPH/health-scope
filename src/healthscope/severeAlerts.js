/** The country's severe weather alerts, read as their map layer reads them. */
import { libraryEntry } from '../library/catalog.js';
import { loadLibraryDataset } from '../library/formats.js';
import { requestWithDeadline } from '../sources/requestDeadline.js';
import { polygonsContain } from '../data/adminBoundaries.js';
import { loadShapes } from '../library/shapes.js';
import { readPage, samplePoints } from './placeFacts.js';
import { outlineBox } from './threats.js';

export const ALERTS_LAYER = 'lib-nws-severe-alerts';
export const ALERTS_POLL_MS = 5 * 60_000;
const TIMEOUT_MS = 30_000;

/** The states an alert's area lies in, since its zone names often do not say. */
function statesOf({ geometry }, states) {
  const polygons =
    geometry?.type === 'Polygon'
      ? [geometry.coordinates]
      : (geometry?.coordinates ?? []);
  if (!polygons.length) return [];
  const inside = samplePoints(polygons, 6);
  const points = inside.length ? inside : [polygons[0][0][0]];
  return states
    .filter(({ geometry: state, box }) =>
      points.some(
        ([lon, lat]) =>
          lon >= box[0] &&
          lon <= box[2] &&
          lat >= box[1] &&
          lat <= box[3] &&
          polygonsContain(state.coordinates, lat, lon),
      ),
    )
    .map(({ area }) => area);
}

export async function loadSevereAlerts({
  signal,
  fetchImpl = (...args) => globalThis.fetch(...args),
  now = Date.now(),
  shapes = loadShapes,
} = {}) {
  const outlines = shapes('us-states').catch(() => new Map());
  const { features } = await requestWithDeadline(
    (deadline) =>
      loadLibraryDataset(
        libraryEntry('nws-severe-alerts'),
        (url, budget) => readPage(url, budget, deadline, fetchImpl),
        { now },
      ),
    { signal, timeoutMs: TIMEOUT_MS },
  );
  const states = [...(await outlines).values()].map((state) => ({
    ...state,
    box: outlineBox(state.geometry),
  }));
  return features.map((feature) => ({
    ...feature,
    states: statesOf(feature, states),
  }));
}
