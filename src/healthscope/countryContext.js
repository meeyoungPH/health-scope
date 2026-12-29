import { geometryOf, normalizeAdminName } from '../data/adminBoundaries.js';
import { loadBundledJson } from '../data/bundledJson.js';
import {
  clickCard,
  registerPickOwner,
  unregisterPickOwner,
} from '../data/pickRegistry.js';
import {
  NATURAL_EARTH_CREDIT,
  registerDynamicCredit,
} from '../data/dataCredits.js';
import { fromDegrees } from '../geo/ellipsoid.js';
import { flyToLibraryExtent } from '../library/camera.js';
import { centerOn } from './centerOn.js';
import { inputFor, isPointerFree } from '../input/dispatcher.js';
import { governorRequestRender } from '../renderGovernor.js';
import { cssColor } from '../render/color.js';
import {
  canvasOf,
  drawOf,
  findCamera,
  findQuery,
} from '../render/rendererOf.js';
import {
  clusterEventPoints,
  eventMarkerIcon,
  markerChoiceId,
} from './eventClusters.js';
import {
  gdacsPointFacts,
  passesEventScoreFilter,
  SOURCE_LAYERS,
  validPoint,
  wahisMappedOutbreaks,
  wahisOutbreakActivity,
  wahisOutbreakId,
  wahisPointFacts,
} from './model.js';
import { eventGlyph, eventTopic } from './topics.js';

const COUNTRIES = new URL(
  '../data/local_data/natural_earth/countries.json',
  import.meta.url,
);
const SUBDIVISIONS = new URL(
  '../data/local_data/natural_earth/states_provinces.json',
  import.meta.url,
);
const COLORS = Object.fromEntries(
  SOURCE_LAYERS.map(({ id, color }) => [id, cssColor(color)]),
);
const CASING = cssColor('#0a0a0f');
const SEARCHED_AREA = cssColor('#ffffff');
const POINT_SET = 'healthscope-source-points';
const MAX_CLICK_TRAVEL = 6;
const HOVER_SETTLE_MS = 80;
const list = (value) => (Array.isArray(value) ? value : []);
const isEvent = (row) =>
  typeof row?.key === 'string' && row.key && Object.hasOwn(COLORS, row.source);

// Exact source label identities where the bundled country names differ.
const WAHIS_ALIASES = new Map(
  [
    ["Korea (Dem People's Rep. of)", 'PRK'],
    ['Korea (Rep. of)', 'KOR'],
    ['South Sudan (Rep. of)', 'SDS'],
    ['Chinese Taipei', 'TWN'],
    ['Congo (Rep. of the)', 'COG'],
    ['Türkiye (Rep. of)', 'TUR'],
  ].map(([name, iso]) => [normalizeAdminName(name), iso]),
);

const FRENCH_GUIANA = 'french guiana';

function named(feature, name) {
  return [feature.name, feature.nameEn, ...list(feature.alt)].some(
    (label) => normalizeAdminName(label) === name,
  );
}

function countryIso3(country) {
  return country.iso3 === 'SSD' ? 'SDS' : country.iso3;
}

/** Exact aliases and codes only, with no use of approximate name matching. */
export function matchCountry(features, country, source) {
  const name = normalizeAdminName(country?.name);
  if (!name) return null;
  const iso3 =
    countryIso3(country) ||
    (source === 'WAHIS' ? WAHIS_ALIASES.get(name) : null);
  const matches = features.filter((feature) => {
    if (!feature) return false;
    if (iso3) return feature.iso === iso3;
    if (country.iso2) return feature.iso2 === country.iso2;
    return named(feature, name);
  });
  if (matches.length === 1) return matches[0];
  const exact = matches.filter((feature) => named(feature, name));
  return exact.length === 1 ? exact[0] : null;
}

function matchSubdivision(features, subdivision) {
  if (!subdivision?.countryIso2) return null;
  const name = normalizeAdminName(subdivision.name);
  const matches = features.filter(
    (feature) =>
      feature?.iso2 === subdivision.countryIso2 &&
      (subdivision.iso
        ? feature.iso === subdivision.iso
        : named(feature, name)),
  );
  return matches.length === 1 ? matches[0] : null;
}

function pointExtent({ longitude, latitude }) {
  return {
    west: longitude - 0.5,
    south: Math.max(-90, latitude - 0.5),
    east: longitude + 0.5,
    north: Math.min(90, latitude + 0.5),
  };
}

function sourcePoints(record, includeHistorical) {
  const wahis = record.source === 'WAHIS';
  const validPoints = wahis
    ? wahisMappedOutbreaks(record, includeHistorical)
    : list(record.sourcePoints).filter(validPoint);
  if (!validPoints.length) return [];
  const topic = eventTopic(record);
  const glyph = eventGlyph(record);
  return validPoints.map((point, index) => {
    const outbreakId = wahis ? wahisOutbreakId(point) : null;
    return {
      id: `${POINT_SET}:${record.key}:${outbreakId ? `outbreak:${outbreakId}` : index}`,
      key: record.key,
      index,
      kind: 'point',
      pos: { lon: point.longitude, lat: point.latitude },
      position: fromDegrees(point.longitude, point.latitude),
      extent: pointExtent(point),
      sourcePoint: point,
      ...(wahis
        ? { outbreakId, activityState: wahisOutbreakActivity(record, point) }
        : {}),
      name: outbreakId
        ? `Outbreak ${outbreakId}`
        : point.sourceGeometryLabel || 'Source point',
      source: record.source,
      topic,
      glyph,
    };
  });
}

function usableGeometry(pack, feature) {
  try {
    const geometry = geometryOf({ feature, decimals: pack?.meta?.decimals });
    return geometry.bbox.every(Number.isFinite) ? geometry : null;
  } catch {
    return null;
  }
}

/** Return explicit source points, or the finest supported source jurisdictions. */
export function mapLocations(
  records,
  countries,
  subdivisions,
  { includeHistorical = false } = {},
) {
  const byEvent = new Map();
  const boundaries = new Map();
  const decoded = new Map();
  const points = [];
  function useBoundary(record, pack, feature, name) {
    let boundary = boundaries.get(feature);
    if (!boundary) {
      const geometry = usableGeometry(pack, feature);
      if (!geometry) return null;
      const [west, south, east, north] = geometry.bbox;
      boundary = {
        id: boundaries.size,
        geometry,
        extent: { west, south, east, north },
        sources: new Set(),
      };
      boundaries.set(feature, boundary);
    }
    boundary.sources.add(record.source);
    return { kind: 'boundary', name, extent: boundary.extent };
  }

  let pointEvents = 0;
  let boundaryEvents = 0;
  let wahisOutbreakPoints = 0;
  for (const record of list(records)) {
    if (!isEvent(record) || byEvent.has(record.key)) continue;
    const mappedPoints = sourcePoints(record, includeHistorical);
    if (mappedPoints.length) {
      points.push(...mappedPoints);
      byEvent.set(record.key, mappedPoints);
      pointEvents++;
      if (record.source === 'WAHIS') wahisOutbreakPoints += mappedPoints.length;
      continue;
    }
    if (record.source === 'WAHIS') continue;

    const locations = [];
    const included = new Set();
    const subdivided = new Set();
    const add = (pack, feature, name) => {
      if (!feature) return false;
      if (included.has(feature)) return true;
      const location = useBoundary(record, pack, feature, name);
      if (!location) return false;
      included.add(feature);
      locations.push(location);
      return true;
    };
    for (const subdivision of list(record.subdivisions)) {
      const feature = matchSubdivision(
        list(subdivisions?.features),
        subdivision,
      );
      if (feature && add(subdivisions, feature, subdivision.name)) {
        subdivided.add(feature.iso2);
      }
    }
    for (const country of list(record.countries)) {
      if (!country?.name) continue;
      if (normalizeAdminName(country.name) === FRENCH_GUIANA) {
        const feature = list(subdivisions?.features).find(
          (item) => item?.iso === 'FR-GF',
        );
        add(subdivisions, feature, country.name);
        continue;
      }
      const matchKey = JSON.stringify([
        record.source,
        country.name,
        country.iso2,
        country.iso3,
      ]);
      if (!decoded.has(matchKey))
        decoded.set(
          matchKey,
          matchCountry(list(countries?.features), country, record.source),
        );
      const feature = decoded.get(matchKey);
      if (feature && !subdivided.has(feature.iso2))
        add(countries, feature, country.name);
    }
    if (locations.length) {
      byEvent.set(record.key, locations);
      boundaryEvents++;
    }
  }
  return {
    byEvent,
    boundaries,
    points,
    pointEvents,
    boundaryEvents,
    wahisOutbreakPoints,
  };
}

/** Outline of a searched country, state or county: solid white on black. */
function searchedAreaItems(area) {
  return area.polygons.flat().flatMap((ring, index) => {
    if (ring.length < 3) return [];
    const base = {
      positions: [...ring, ring[0]].map(([lon, lat]) => fromDegrees(lon, lat)),
      mode: 'draped',
      clampTo: 'both',
      pickable: false,
    };
    return [
      {
        ...base,
        id: `searched:${index}:casing`,
        widthPx: 6,
        style: { kind: 'solid', color: CASING },
      },
      {
        ...base,
        id: `searched:${index}`,
        widthPx: 3,
        style: { kind: 'solid', color: SEARCHED_AREA },
      },
    ];
  });
}

function outlineItems(boundaries) {
  const outlines = [];
  const rings = [];
  for (const { id, geometry, sources } of boundaries.values()) {
    for (const ring of geometry.polygons.flat()) {
      if (
        ring.length < 3 ||
        ring.some(
          ([lon, lat]) => !Number.isFinite(lon) || !Number.isFinite(lat),
        )
      )
        continue;
      rings.push({
        id: `${id}:${rings.length}`,
        positions: [...ring, ring[0]].map(([lon, lat]) =>
          fromDegrees(lon, lat),
        ),
        sources,
      });
    }
  }
  for (const { id, positions, sources } of rings) {
    const base = {
      positions,
      mode: 'draped',
      clampTo: 'both',
      pickable: false,
    };
    outlines.push({
      ...base,
      id: `${id}:casing`,
      widthPx: 5,
      style: { kind: 'solid', color: CASING },
    });
    if (sources.has('GDACS'))
      outlines.push({
        ...base,
        id: `${id}:GDACS`,
        widthPx: 3,
        style: { kind: 'dash', color: COLORS.GDACS, length: 12 },
      });
  }
  return outlines;
}

export function createEventMap(viewer, styleManager) {
  const draw = drawOf(viewer);
  const lines = draw.lines({ id: 'healthscope-boundaries', pickable: false });
  let searchedLines = null;
  const icons = draw.icons({
    id: POINT_SET,
    horizonCull: true,
  });
  let countries;
  let subdivisions;
  let sequence = 0;
  let disposed = false;
  let selectedKey = null;
  let selectedOutbreakId = null;
  let mappedPoints = [];
  let markers = new Map();
  let eventRecords = new Map();
  let openedCluster = null;
  let hoverTimer;
  let refreshFrame = null;
  let pressing = false;
  const listeners = new Set();
  const canvas = canvasOf(viewer);
  const camera = findCamera(viewer);
  const query = findQuery(viewer);
  const input = inputFor(viewer);

  function publish(event) {
    for (const listener of listeners) listener(event);
  }

  function publishActivation(choices, cluster = null) {
    openedCluster = cluster;
    publish(
      cluster
        ? { type: 'activate', choices, cluster }
        : { type: 'activate', choices },
    );
  }

  function markerFor(hit) {
    return hit?.set === POINT_SET && markers.get(hit.id);
  }

  function represents(marker, key, outbreakId) {
    const matches = (point) =>
      point.key === key && (!outbreakId || point.outbreakId === outbreakId);
    return Boolean(key && (matches(marker) || marker.choices?.some(matches)));
  }

  function iconItem(marker) {
    return {
      id: marker.id,
      pos: marker.pos,
      height: 'clampGround',
      ...eventMarkerIcon(
        marker,
        represents(marker, selectedKey, selectedOutbreakId),
      ),
      disableDepthTest: 2500,
    };
  }

  function refreshMarkers() {
    if (disposed || !mappedPoints.length) return;
    const width = canvas?.clientWidth;
    const height = canvas?.clientHeight;
    const visible =
      query?.project && width > 0 && height > 0
        ? clusterEventPoints(mappedPoints, {
            width,
            height,
            project: (pos) => query.project(pos),
            isOccluded: (pos) => query.isOccluded?.(pos) ?? false,
          })
        : mappedPoints;

    const next = new Map();
    const updates = [];
    for (const marker of visible) {
      const previous = markers.get(marker.id);
      const unchanged =
        previous === marker ||
        (previous?.choices &&
          marker.choices &&
          previous.choices.length === marker.choices.length &&
          marker.choices.every(
            (choice, index) => choice === previous.choices[index],
          ));
      next.set(marker.id, unchanged ? previous : marker);
      if (!unchanged) updates.push(iconItem(marker));
    }
    const removed = [...markers.keys()].filter((id) => !next.has(id));
    markers = next;
    if (!updates.length && !removed.length) return;
    if (removed.length) icons.remove(removed);
    if (updates.length) icons.upsert(updates);
    clearHover();
    if (openedCluster && markers.get(openedCluster.id) !== openedCluster)
      publishActivation([]);
    governorRequestRender('healthscope-source-clusters');
  }

  function queueRefresh() {
    if (disposed || refreshFrame !== null || !mappedPoints.length) return;
    if (typeof globalThis.requestAnimationFrame !== 'function') {
      refreshMarkers();
      return;
    }
    refreshFrame = globalThis.requestAnimationFrame(() => {
      refreshFrame = null;
      refreshMarkers();
    });
  }

  function cancelRefresh() {
    if (refreshFrame !== null) globalThis.cancelAnimationFrame(refreshFrame);
    refreshFrame = null;
  }

  function clearHover() {
    clearTimeout(hoverTimer);
    publish({ type: 'hover', marker: null });
  }

  function hover({ endPosition, pickPosition }) {
    if (!markers.size || pressing || !isPointerFree()) {
      clearHover();
      return;
    }
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      if (!isPointerFree()) return clearHover();
      let marker;
      try {
        marker = markerFor(
          query?.pick(pickPosition.x, pickPosition.y, { purpose: 'hover' }),
        );
      } catch {
        marker = null;
      }
      if (!marker) return clearHover();
      const rect = canvas?.getBoundingClientRect();
      publish({
        type: 'hover',
        marker,
        x: endPosition.x + (rect?.left ?? 0),
        y: endPosition.y + (rect?.top ?? 0),
      });
    }, HOVER_SETTLE_MS);
  }

  function activate(event) {
    if (!markers.size || event.gesture.travelPx > MAX_CLICK_TRAVEL) return;
    clearHover();
    const top = event.overlay || clickCard(event) ? null : markerFor(event.hit);
    if (!top) {
      publishActivation([]);
      return;
    }
    if (top.kind === 'cluster') {
      publishActivation(top.choices, top);
      return;
    }
    const choices = new Map([[markerChoiceId(top), top]]);
    const exact = markerFor(event.drawHit);
    for (const hit of exact ? event.drill(32) : event.drill(32, 14, 14)) {
      const marker = markerFor(hit);
      if (marker?.kind === 'point' && !choices.has(markerChoiceId(marker)))
        choices.set(markerChoiceId(marker), marker);
    }
    publishActivation([...choices.values()]);
  }

  const off = [
    input.onClick(activate),
    input.onPointer('move', hover),
    input.onPointer('down', () => {
      pressing = true;
      clearHover();
    }),
    input.onPointer('up', () => {
      pressing = false;
    }),
    camera?.on('moveStart', clearHover),
    camera?.on('changed', queueRefresh, { threshold: 0.01 }),
    camera?.on('moveEnd', queueRefresh),
    camera?.on('flightEnd', queueRefresh),
  ];
  const resize =
    canvas && typeof ResizeObserver === 'function'
      ? new ResizeObserver(queueRefresh)
      : null;
  resize?.observe(canvas);
  function leaveCanvas() {
    pressing = false;
    clearHover();
  }
  canvas?.addEventListener('pointerleave', leaveCanvas);
  registerPickOwner(POINT_SET, (id) => markers.has(id));

  return {
    describeHealthScopePick(hit) {
      const marker = markerFor(hit);
      if (!marker) return null;
      const isCurrent = () => markers.get(marker.id) === marker;
      if (marker.kind === 'cluster') {
        return {
          id: marker.id,
          title: marker.outbreakCount
            ? `${marker.count} map entries from ${marker.eventCount} source events`
            : `${marker.count} source records`,
          source: marker.topic?.label ?? 'Mixed topics',
          glyph: marker.topic,
          at: marker.pos,
          description:
            marker.counts
              .map(({ topic, count }) => `${topic.label} (${count})`)
              .join(' · ') +
            (marker.outbreakCount
              ? ` · ${marker.outbreakCount} WAHIS outbreak points`
              : ''),
          isCurrent,
          open: () => {
            if (isCurrent()) publishActivation(marker.choices, marker);
          },
        };
      }
      const record = eventRecords.get(marker.key);
      const isGdacs = record?.source === 'GDACS';
      return {
        id: marker.id,
        title: record?.title ?? marker.key,
        source:
          SOURCE_LAYERS.find((row) => row.id === marker.source)?.label ??
          marker.source,
        ...(isGdacs
          ? { previewFacts: gdacsPointFacts(record, marker.sourcePoint) }
          : {
              previewFacts: wahisPointFacts(record, marker.sourcePoint),
            }),
        glyph: marker.glyph,
        at: marker.pos,
        isCurrent,
        open: () => {
          if (!isCurrent()) return;
          const overlapping = [...markers.values()].filter(
            (row) =>
              row.kind === 'point' &&
              row.pos.lon === marker.pos.lon &&
              row.pos.lat === marker.pos.lat,
          );
          const choices = [
            ...new Map(
              overlapping.map((row) => [markerChoiceId(row), row]),
            ).values(),
          ];
          publishActivation(choices.length ? choices : [marker]);
        },
      };
    },
    async setRecords(records, { includeHistorical = false } = {}) {
      if (disposed) return null;
      const ticket = ++sequence;
      const active = list(records).filter(
        (row) => isEvent(row) && passesEventScoreFilter(row),
      );
      eventRecords = new Map(active.map((record) => [record.key, record]));
      clearHover();
      cancelRefresh();
      mappedPoints = [];
      markers.clear();
      icons.clear();
      lines.clear();
      publishActivation([]);
      const areaRows = active.filter(
        (row) =>
          row.source !== 'WAHIS' && !list(row.sourcePoints).some(validPoint),
      );
      const needsCountries = areaRows.some((row) =>
        list(row.countries).some((country) => country?.name),
      );
      const needsSubdivisions = areaRows.some(
        (row) =>
          list(row.subdivisions).some((subdivision) => subdivision?.name) ||
          list(row.countries).some(
            (country) => normalizeAdminName(country?.name) === FRENCH_GUIANA,
          ),
      );
      if (needsCountries)
        countries ||= loadBundledJson(COUNTRIES).catch(() => {
          countries = null;
          return null;
        });
      if (needsSubdivisions)
        subdivisions ||= loadBundledJson(SUBDIVISIONS).catch(() => {
          subdivisions = null;
          return null;
        });
      const [countryPack, subdivisionPack] = await Promise.all([
        needsCountries ? countries : null,
        needsSubdivisions ? subdivisions : null,
      ]);
      if (ticket !== sequence) return null;
      const mapped = mapLocations(active, countryPack, subdivisionPack, {
        includeHistorical,
      });
      lines.set(outlineItems(mapped.boundaries));
      mappedPoints = mapped.points;
      refreshMarkers();
      if (mapped.boundaries.size)
        registerDynamicCredit(viewer, NATURAL_EARTH_CREDIT);
      governorRequestRender('healthscope-layer-dashboard');
      return {
        byEvent: mapped.byEvent,
        pointEvents: mapped.pointEvents,
        boundaryEvents: mapped.boundaryEvents,
        wahisOutbreakPoints: mapped.wahisOutbreakPoints,
        boundaryUnavailable:
          (needsCountries && !countryPack) ||
          (needsSubdivisions && !subdivisionPack),
      };
    },
    subscribeInteractions(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setBoundaryOutlinesVisible(visible) {
      if (disposed || lines.show === visible) return;
      lines.show = visible;
      governorRequestRender('healthscope-event-outlines');
    },
    setSearchedArea(area) {
      if (disposed || (!area && !searchedLines)) return;
      searchedLines ||= draw.lines({
        id: 'healthscope-searched-area',
        pickable: false,
      });
      searchedLines.clear();
      if (area) searchedLines.set(searchedAreaItems(area));
      governorRequestRender('healthscope-searched-area');
    },
    setSelection(key, outbreakId = null) {
      if (
        disposed ||
        (selectedKey === key && selectedOutbreakId === outbreakId)
      )
        return;
      const previousKey = selectedKey;
      const previousOutbreakId = selectedOutbreakId;
      selectedKey = key;
      selectedOutbreakId = outbreakId;
      const items = [...markers.values()]
        .filter(
          (marker) =>
            represents(marker, previousKey, previousOutbreakId) !==
            represents(marker, key, outbreakId),
        )
        .map(iconItem);
      if (items.length) {
        icons.upsert(items);
        governorRequestRender('healthscope-selected-source-point');
      }
    },
    focus(extent) {
      if (!extent || !styleManager) return false;
      let started = false;
      styleManager.runImmediateNavigation('layer', () => {
        started = flyToLibraryExtent(viewer, extent);
        return started;
      });
      return started;
    },
    /** Turn the map until a chosen place is in the middle of its open part. */
    center(place) {
      if (disposed || !place || !styleManager) return false;
      let started = false;
      styleManager.runImmediateNavigation('layer', () => {
        started = centerOn(viewer, place);
        // Turning the map can split the marker; its records stay listed.
        if (started) openedCluster = null;
        return started;
      });
      return started;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      sequence++;
      clearTimeout(hoverTimer);
      cancelRefresh();
      resize?.disconnect();
      listeners.clear();
      mappedPoints = [];
      openedCluster = null;
      markers.clear();
      for (const unsubscribe of off) unsubscribe?.();
      canvas?.removeEventListener('pointerleave', leaveCanvas);
      unregisterPickOwner(POINT_SET);
      icons.dispose();
      lines.dispose();
      searchedLines?.dispose();
      governorRequestRender('healthscope-layer-dashboard');
    },
  };
}
