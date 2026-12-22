import { fromDegrees } from '../geo/ellipsoid.js';
import { featureExtent } from '../library/extent.js';
import { hexColor } from '../render/color.js';
import {
  STATE_BOUNDARY_DATE,
  STATE_BOUNDARY_EDITION,
  STATE_BOUNDARY_ID,
  STATE_BOUNDARY_RANKS,
  STATE_LSIB_URL,
  STATE_WORLD_POLYGONS_URL,
} from './stateBoundariesState.js';

const WORLD = [-180, -90, 180, 90];
const TIERS = [
  { detail: 'local', grid: 0.1, maxWidth: 8, maxHeight: 8 },
  { detail: 'regional', grid: 1, maxWidth: 40, maxHeight: 30 },
  { detail: 'world', grid: 5, maxWidth: 360, maxHeight: 180 },
];
const fill = hexColor('#F4F7F9', 0.1);
const shorelineStyle = { kind: 'solid', color: hexColor('#A8B1B7', 0.72) };
const lineStyles = STATE_BOUNDARY_RANKS.map(({ rank, width, color }) => {
  const ink = hexColor(color);
  if (rank === 1)
    return {
      widthPx: width + 2,
      style: {
        kind: 'solid',
        color: ink,
        outline: { color: hexColor('#101820'), widthPx: 2 },
      },
    };
  return {
    widthPx: width,
    style:
      rank === 2
        ? { kind: 'dash', color: ink, length: 12, pattern16: 0x01ff }
        : { kind: 'solid', color: ink },
  };
});

function validBounds(bounds) {
  if (
    !Array.isArray(bounds) ||
    bounds.length !== 4 ||
    !bounds.every(Number.isFinite)
  )
    return false;
  const [west, south, east, north] = bounds;
  return (
    Math.abs(west) <= 180 &&
    Math.abs(east) <= 180 &&
    south >= -90 &&
    north <= 90 &&
    south < north &&
    longitudeSpan(west, east) > 0
  );
}

function longitudeSpan(west, east) {
  return east >= west ? east - west : 360 + east - west;
}

function containsBounds(outer, inner) {
  if (!validBounds(outer) || !validBounds(inner)) return false;
  const [west, south, east, north] = outer;
  const span = longitudeSpan(west, east);
  const offset = (inner[0] - west + 360) % 360;
  return (
    inner[1] >= south &&
    inner[3] <= north &&
    (span === 360 || offset + longitudeSpan(inner[0], inner[2]) <= span + 1e-8)
  );
}

export function stateBoundariesViewport(rect) {
  const view = rect && [rect.west, rect.south, rect.east, rect.north];
  if (validBounds(view)) {
    for (const { detail, grid, maxWidth, maxHeight } of TIERS) {
      const [west, south, east, north] = view;
      const floor = (n, low) =>
        Math.max(low, Number((Math.floor(n / grid) * grid).toFixed(2)));
      const ceil = (n, high) =>
        Math.min(high, Number((Math.ceil(n / grid) * grid).toFixed(2)));
      const bounds = [
        floor(west, -180),
        floor(south, -90),
        ceil(east, 180),
        ceil(north, 90),
      ];
      if (
        longitudeSpan(bounds[0], bounds[2]) <= maxWidth &&
        bounds[3] - bounds[1] <= maxHeight
      )
        return { detail, bounds };
    }
    return { detail: 'world', bounds: view };
  }
  return { detail: 'world', bounds: WORLD };
}

export function coversStateBoundaryView(snapshot, view) {
  return (
    snapshot?.detail === view.detail &&
    containsBounds(snapshot.bounds, view.bounds)
  );
}

function sourceText(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function fact(label, value) {
  return {
    label,
    value: typeof value === 'number' ? value : sourceText(value),
  };
}

function featureZoom(feature) {
  const extent = feature.properties.EXTENT;
  if (!validBounds(extent)) return featureExtent([feature]);
  const [west, south, east, north] = extent;
  return { west, south, east: east < west ? east + 360 : east, north };
}

function describeBoundary(feature, rank, source, generalization) {
  const p = feature.properties;
  const countries = [sourceText(p.COUNTRY1), sourceText(p.COUNTRY2)].filter(
    Boolean,
  );
  return {
    id: feature.id,
    title:
      sourceText(p.LABEL) ||
      countries.join(' / ') ||
      'International boundary line',
    source: `State Department · LSIB ${STATE_BOUNDARY_EDITION}`,
    description: `${STATE_BOUNDARY_RANKS[rank - 1].label} (Rank ${rank}). U.S. policy on international boundary depiction.`,
    extent: featureZoom(feature),
    url: STATE_LSIB_URL,
    facts: [
      fact('Source status', p.STATUS),
      fact('Source label', p.LABEL),
      fact('Source notes', p.NOTES),
      fact('Side 1', p.COUNTRY1),
      fact('Side 1 GENC code', p.CC1),
      fact('Side 2', p.COUNTRY2),
      fact('Side 2 GENC code', p.CC2),
      fact('LSIB identifier', p.LSIB_ID ?? String(feature.id)),
      fact('Edition published', STATE_BOUNDARY_DATE),
      fact('Source retrieved', source.retrievedAt),
      fact('Geometry detail', generalization),
    ],
  };
}

function describeCountry(feature, source, generalization) {
  const p = feature.properties;
  return {
    id: feature.id,
    title: sourceText(p.NAME) || 'Country or territory',
    source: `State Department · World Polygons ${STATE_BOUNDARY_EDITION} beta`,
    description:
      'Country and territory reference area from the matching beta release.',
    extent: featureZoom(feature),
    url: STATE_WORLD_POLYGONS_URL,
    facts: [
      fact('GENC code', p.GENC),
      fact('World Polygons identifier', p.WP_ID ?? String(feature.id)),
      ...(sourceText(p.NOTES) ? [fact('Source notes', p.NOTES)] : []),
      ...(sourceText(p.NOTES_CONT)
        ? [fact('Additional source notes', p.NOTES_CONT)]
        : []),
      fact('Edition published', STATE_BOUNDARY_DATE),
      fact('Source retrieved', source.retrievedAt),
      fact('Geometry detail', generalization),
    ],
  };
}

function collectionFeatures(collection) {
  if (
    collection?.type !== 'FeatureCollection' ||
    !Array.isArray(collection.features)
  )
    throw new Error('Incomplete State boundary response');
  return collection.features;
}

function geometryParts(feature, type, multiType) {
  const geometry = feature?.geometry;
  if (feature?.type !== 'Feature' || !Array.isArray(geometry?.coordinates))
    throw new Error('Invalid State boundary geometry');
  const parts =
    geometry.type === type
      ? [geometry.coordinates]
      : geometry.type === multiType
        ? geometry.coordinates
        : null;
  if (!parts?.length) throw new Error('Invalid State boundary geometry');
  return parts;
}

function position([lon, lat]) {
  if (
    !Number.isFinite(lon) ||
    Math.abs(lon) > 180 ||
    !Number.isFinite(lat) ||
    Math.abs(lat) > 90
  )
    throw new Error('Invalid State boundary coordinate');
  return { lon, lat };
}

function projectedLine(path) {
  if (!Array.isArray(path) || path.length < 2)
    throw new Error('Invalid State boundary line');
  return path.map((coordinate) => {
    const { lon, lat } = position(coordinate);
    return fromDegrees(lon, lat);
  });
}

function polygonRings(polygon) {
  if (!Array.isArray(polygon) || !polygon.length)
    throw new Error('Invalid State country polygon');
  return polygon.map((ring) => {
    if (!Array.isArray(ring) || ring.length < 4)
      throw new Error('Invalid State country ring');
    const first = ring[0];
    const last = ring.at(-1);
    if (first[0] !== last[0] || first[1] !== last[1])
      throw new Error('Invalid State country ring closure');
    return ring.slice(0, -1).map(position);
  });
}

/** Treat malformed or partial server responses as unavailable for the viewport. */
export async function prepareStateBoundaryView(
  snapshot,
  requestedView,
  signal,
) {
  if (
    snapshot?.complete !== true ||
    !coversStateBoundaryView(snapshot, requestedView)
  )
    throw new Error('Incomplete State boundary response');
  const { sources, generalization } = snapshot;
  if (
    sources?.lsib?.edition !== STATE_BOUNDARY_EDITION ||
    sources?.worldPolygons?.edition !== `${STATE_BOUNDARY_EDITION} beta` ||
    sources.lsib.publishedAt !== STATE_BOUNDARY_DATE ||
    sources.worldPolygons.publishedAt !== STATE_BOUNDARY_DATE
  )
    throw new Error('Unexpected State boundary edition');
  const lines = [];
  const countries = [];
  const shorelines = [];
  const labels = [];
  const picks = new Map();
  let started = performance.now();
  function checkpoint() {
    if (performance.now() - started < 10) return null;
    return yieldToMap().then(() => {
      signal?.throwIfAborted();
      started = performance.now();
    });
  }
  for (const feature of collectionFeatures(snapshot.countries)) {
    if (feature?.id == null || !feature.properties)
      throw new Error('Missing State country identifier');
    const descriptor = describeCountry(
      feature,
      sources.worldPolygons,
      generalization,
    );
    const parts = geometryParts(feature, 'Polygon', 'MultiPolygon');
    for (const [part, polygon] of parts.entries()) {
      const id = `${STATE_BOUNDARY_ID}:country:${feature.id}:${part}`;
      if (picks.has(id)) throw new Error('Duplicate State country identifier');
      picks.set(id, descriptor);
      countries.push({
        id,
        geometry: { kind: 'polygon', rings: polygonRings(polygon) },
        fill,
        height: 'clampGround',
        clampTo: 'both',
      });
      const resume = checkpoint();
      if (resume) await resume;
    }
  }
  for (const feature of collectionFeatures(snapshot.shorelines)) {
    const parts = geometryParts(feature, 'LineString', 'MultiLineString');
    for (const path of parts) {
      shorelines.push({
        id: `${STATE_BOUNDARY_ID}:shoreline:${shorelines.length}`,
        mode: 'draped',
        clampTo: 'both',
        positions: projectedLine(path),
        widthPx: 1,
        style: shorelineStyle,
        pickable: false,
      });
      const resume = checkpoint();
      if (resume) await resume;
    }
  }
  for (const feature of collectionFeatures(snapshot.lines)) {
    const rank = Number(feature?.properties?.RANK);
    if (feature?.id == null || !Number.isInteger(rank) || rank < 1 || rank > 3)
      throw new Error('Invalid State boundary identifier or rank');
    const descriptor = describeBoundary(
      feature,
      rank,
      sources.lsib,
      generalization,
    );
    const title = sourceText(feature.properties.LABEL);
    const parts = geometryParts(feature, 'LineString', 'MultiLineString');
    const paths = [];
    for (const [part, path] of parts.entries()) {
      const id = `${STATE_BOUNDARY_ID}:line:${feature.id}:${part}`;
      if (picks.has(id)) throw new Error('Duplicate State boundary identifier');
      picks.set(id, descriptor);
      const positions = projectedLine(path);
      lines.push({
        id,
        mode: 'draped',
        clampTo: 'both',
        positions,
        ...lineStyles[rank - 1],
      });
      if (title) paths.push(positions);
      const resume = checkpoint();
      if (resume) await resume;
    }
    if (title) labels.push({ id: String(feature.id), rank, title, paths });
  }
  return {
    lines,
    countries,
    shorelines,
    picks,
    labels,
    count: snapshot.countries.features.length + snapshot.lines.features.length,
  };
}

export function yieldToMap() {
  return (
    globalThis.scheduler?.yield?.() ??
    new Promise((resolve) => setTimeout(resolve, 0))
  );
}
