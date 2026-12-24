/**
 * Turn what a Data Library upstream returns into bounded GeoJSON features.
 *
 * Shared by the browser (browser-direct entries) and the server's generic
 * proxy (proxied entries), so a dataset looks the same whichever way it is
 * fetched. Pure: no fetch, no DOM. Callers own transport, caps on bytes and
 * cancellation; this module owns shape, coordinate sanity and feature caps.
 */

const GEOMETRY_TYPES = new Set([
  'Point',
  'MultiPoint',
  'LineString',
  'MultiLineString',
  'Polygon',
  'MultiPolygon',
]);
const LAT_COLUMNS = ['lat', 'latitude', 'y'];
const LON_COLUMNS = ['lon', 'lng', 'long', 'longitude', 'x'];
const MAX_DETAIL_CHARS = 80;
const MAX_NAME_CHARS = 120;

/** Error for an upstream body that is not the declared format. */
export class LibraryFormatError extends Error {
  constructor(message) {
    super(message);
    this.name = 'LibraryFormatError';
    this.code = 'malformed';
  }
}

const validPosition = (position) =>
  Array.isArray(position) &&
  position.length >= 2 &&
  Number.isFinite(position[0]) &&
  Number.isFinite(position[1]) &&
  Math.abs(position[0]) <= 180 &&
  Math.abs(position[1]) <= 90;

function validCoordinates(type, coordinates, depth = 0) {
  if (!Array.isArray(coordinates) || depth > 4) return false;
  if (type === 'Point') return validPosition(coordinates);
  if (type === 'MultiPoint' || type === 'LineString')
    return coordinates.length > 0 && coordinates.every(validPosition);
  if (type === 'MultiLineString' || type === 'Polygon')
    return (
      coordinates.length > 0 &&
      coordinates.every((ring) => validCoordinates('LineString', ring))
    );
  if (type === 'MultiPolygon')
    return (
      coordinates.length > 0 &&
      coordinates.every((polygon) => validCoordinates('Polygon', polygon))
    );
  return false;
}

/** Only real, in-range geometries survive; everything else is dropped. */
export function validLibraryGeometry(geometry) {
  return (
    Boolean(geometry) &&
    GEOMETRY_TYPES.has(geometry.type) &&
    validCoordinates(geometry.type, geometry.coordinates)
  );
}

function cleanValue(value, max) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return '';
  const text = String(value).replace(/\s+/g, ' ').trim();
  if (!text || text === 'null' || text === 'undefined') return '';
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function readPath(properties, path) {
  let value = properties;
  for (const part of String(path).split('.')) {
    if (!value || typeof value !== 'object') return undefined;
    value = value[part];
  }
  return value;
}

const UPDATED_DAY = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

/**
 * When the provider last updated a record, for its card: `at` (epoch ms, null
 * when the record does not say) and `dateOnly` when the provider gives a day
 * without a time. Null for an entry that makes no per-record claim.
 * @param {object} properties
 * @param {{ field?: string, cadence?: string }|null} freshness
 * @returns {{ field: string|null, at: number|null, dateOnly: boolean }|null}
 */
export function libraryRecordUpdate(properties, freshness) {
  if (!freshness?.field && freshness?.cadence !== 'unknown') return null;
  const field = freshness.field ?? null;
  const raw = field ? readPath(properties, field) : null;
  return {
    field,
    at: field ? libraryFeatureTime(properties, field) : null,
    dateOnly: typeof raw === 'string' && DATE_ONLY.test(raw.trim()),
  };
}

/** The card line for a record's update time. An absolute time stays true
 * however long the card is open. */
function updatedLine({ at, dateOnly }) {
  if (at === null) return 'Update time unknown';
  const day = UPDATED_DAY.format(at);
  return dateOnly
    ? `Updated ${day}`
    : `Updated ${day}, ${new Date(at).toISOString().slice(11, 16)} UTC`;
}

/** A class value in the words its legend uses ("Short Term" → "Acute care"). */
function valueLabel(field, value, { colorBy } = {}) {
  if (colorBy?.field !== field || colorBy.breaks) return value;
  return colorBy.labels?.[value] ?? value;
}

/**
 * Give a feature the presentation fields the map reads: `name` for its label
 * and `__gevDetails` for its card: up to two fields, then when the provider
 * last updated the record. Upstream properties are kept as they are; feed
 * data is never translated.
 * @param {object} properties
 * @param {{ label?: string, fields?: string[] }} display
 * @param {object|null} [freshness] The manifest's `freshness`.
 * @returns {object}
 */
export function presentLibraryProperties(
  properties,
  display = {},
  freshness = null,
) {
  const source =
    properties && typeof properties === 'object' && !Array.isArray(properties)
      ? properties
      : {};
  const result = { ...source };
  const label = display.label
    ? valueLabel(
        display.label,
        cleanValue(readPath(source, display.label), MAX_NAME_CHARS),
        display,
      )
    : cleanValue(source.name ?? source.title, MAX_NAME_CHARS);
  if (label) result.name = label;
  else delete result.name;
  const details = [];
  for (const field of display.fields || []) {
    const value = cleanValue(readPath(source, field), MAX_DETAIL_CHARS);
    if (value)
      details.push(
        `${display.fieldLabels?.[field] ?? field.split('.').pop()}: ${valueLabel(field, value, display)}`,
      );
    if (details.length === 2) break;
  }
  const updated = libraryRecordUpdate(source, freshness);
  if (updated) {
    details.push(updatedLine(updated));
    result.__gevUpdated = updated;
  }
  result.__gevDetails = details;
  // How the feature's card names its fields; shared, not copied per feature.
  if (display.fieldLabels) result.__gevFieldLabels = display.fieldLabels;
  const { colorBy } = display;
  if (colorBy?.labels && !colorBy.breaks)
    result.__gevValueLabels = { [colorBy.field]: colorBy.labels };
  // The value a colorBy legend groups on, flattened so nested fields
  // (EONET's categories.0.title) colour the same in every renderer.
  if (display.colorBy)
    result.__gevColorKey = display.colorBy.breaks
      ? breakKey(
          readPath(source, display.colorBy.field),
          display.colorBy.breaks,
        )
      : cleanValue(readPath(source, display.colorBy.field), MAX_NAME_CHARS);
  return result;
}

/**
 * A numeric value's class under ascending `breaks`: the largest break at or
 * below it, spelled as the manifest's colour key. '' below the first break
 * or when the value is not a number.
 */
export function breakKey(value, breaks) {
  const number =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim()
        ? Number(value)
        : NaN;
  if (!Number.isFinite(number)) return '';
  let key = '';
  for (const step of breaks) if (number >= step) key = String(step);
  return key;
}

// A day, also as Socrata writes one: midnight to the millisecond, no zone.
const DATE_ONLY = /^\d{4}[-/]\d{2}[-/]\d{2}(T00:00:00\.000)?$/;
// Year, day of the year and UTC time, as NOAA stamps smoke: "2026356 1600".
const DAY_OF_YEAR_TIME = /^(\d{4})(\d{3}) (\d{2})(\d{2})$/;
const ZONELESS_TIME = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

/**
 * A feature timestamp as epoch milliseconds, or null: epoch milliseconds
 * (ArcGIS dates), epoch seconds, or an ISO-like string. A string without a
 * zone is read as UTC, as federal feeds publish it, never as the viewer's
 * local time.
 */
export function libraryFeatureTime(properties, field) {
  const raw = readPath(properties, field);
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    return raw < 1e11 ? raw * 1000 : raw;
  }
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const text = raw.trim();
  const ordinal = DAY_OF_YEAR_TIME.exec(text);
  if (ordinal) {
    const [year, day, hour, minute] = ordinal.slice(1).map(Number);
    return Date.UTC(year, 0, day, hour, minute);
  }
  if (/^\d+$/.test(text)) return libraryFeatureTime({ t: Number(text) }, 't');
  const time = Date.parse(
    DATE_ONLY.test(text)
      ? text.replaceAll('/', '-')
      : ZONELESS_TIME.test(text)
        ? `${text.replace(' ', 'T')}Z`
        : text,
  );
  return Number.isFinite(time) ? time : null;
}

/** The newest timestamp among features, or null when none has one. */
export function newestFeatureTime(features, field) {
  let newest = null;
  for (const feature of features) {
    const time = libraryFeatureTime(feature?.properties, field);
    if (time !== null && (newest === null || time > newest)) newest = time;
  }
  return newest;
}

/**
 * Keep each site's newest reading (`latestPer` names the site's id), so a
 * feed of every monitor's last few hourly readings draws one per monitor and
 * a monitor that missed the latest hour stays, with its own time. A reading
 * without a time gives way to one that has it; features without a site id are
 * all kept.
 */
export function latestFeaturePerSite(features, field, siteField) {
  const newest = new Map();
  for (const feature of features) {
    const site = cleanValue(
      readPath(feature?.properties, siteField),
      MAX_NAME_CHARS,
    );
    const key = site || feature;
    const time = libraryFeatureTime(feature?.properties, field) ?? -Infinity;
    if (!newest.has(key) || time > newest.get(key).time)
      newest.set(key, { feature, time });
  }
  return [...newest.values()].map(({ feature }) => feature);
}

/**
 * Leave out what is no longer current (`freshness.current`): records whose
 * `field` time is more than `withinHours` old, and those whose `until` time
 * has passed. A record without the time stays, as its age is not known.
 * @param {object[]} features
 * @param {{ field?: string, withinHours?: number, until?: string }|null|undefined} current
 * @param {number} now
 */
export function currentFeatures(features, current, now) {
  if (!current) return features;
  const { field, withinHours, until } = current;
  const since = field ? now - withinHours * 3_600_000 : -Infinity;
  return features.filter(({ properties }) => {
    const at = field ? libraryFeatureTime(properties, field) : null;
    const end = until ? libraryFeatureTime(properties, until) : null;
    return !(at !== null && at < since) && !(end !== null && end < now);
  });
}

/** Highest importance a manifest rank can add (below the named/unnamed gap). */
export const LIBRARY_RANK_MAX = 600;

function rankValue(properties, { field, values }) {
  const raw = readPath(properties, field);
  // Named classes, most important first ("Major" before "Minor").
  if (values) {
    const index = values.indexOf(raw);
    return index < 0 ? null : -index;
  }
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const number = Number(raw);
  if (Number.isFinite(number)) return number;
  const time = Date.parse(raw);
  return Number.isFinite(time) ? time : null;
}

/**
 * Order candidates by the manifest's importance field, most important first,
 * so a capped dataset keeps its top features and the map's level of detail
 * can prefer them. Features without a value keep their order, last.
 * @param {object[]} features
 * @param {{ field: string, order?: 'desc'|'asc', values?: string[] }} rank
 * @returns {Array<{ feature: object, value: number|null }>}
 */
function rankCandidates(features, rank) {
  const sign = rank.order === 'asc' ? 1 : -1;
  return features
    .map((feature, index) => ({
      feature,
      index,
      value: rankValue(feature?.properties, rank),
    }))
    .sort((a, b) => {
      if (a.value === null || b.value === null)
        return (a.value === null) - (b.value === null) || a.index - b.index;
      return sign * (a.value - b.value) || a.index - b.index;
    });
}

/**
 * Bound and present a list of candidate features.
 * @param {unknown[]} candidates
 * @param {{ maxFeatures: number, display?: object, freshness?: object|null, now?: number }} options
 * @returns {{ features: object[], dropped: number, outdated: number, truncated: boolean }}
 *   `outdated` counts the records `freshness.current` left out.
 */
export function boundLibraryFeatures(
  candidates,
  { maxFeatures, display, freshness = null, now = Date.now() },
) {
  const valid = [];
  let dropped = 0;
  for (const candidate of candidates) {
    if (validLibraryGeometry(candidate?.geometry)) valid.push(candidate);
    else dropped += 1;
  }
  const current = currentFeatures(valid, freshness?.current, now);
  const outdated = valid.length - current.length;
  const ranked = display?.rank
    ? rankCandidates(current, display.rank)
    : current.map((feature) => ({ feature, value: null }));
  const kept = ranked.slice(0, maxFeatures);
  const scored = kept.filter(({ value }) => value !== null).length;
  const features = kept.map(({ feature, value }, position) => {
    const properties = presentLibraryProperties(
      feature.properties,
      display,
      freshness,
    );
    // Importance for the map's level of detail: the top feature earns the
    // most, the least important ranked feature none.
    if (display?.rank)
      properties.__gevRank =
        value === null || scored < 2
          ? 0
          : Math.round(LIBRARY_RANK_MAX * (1 - position / (scored - 1)));
    return { type: 'Feature', geometry: feature.geometry, properties };
  });
  return {
    features,
    dropped,
    outdated,
    truncated: ranked.length > maxFeatures,
  };
}

function geojsonCandidates(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload?.type === 'FeatureCollection' && Array.isArray(payload.features))
    return payload.features;
  if (payload?.type === 'Feature') return [payload];
  throw new LibraryFormatError('not a GeoJSON FeatureCollection');
}

/** Parse JSON text, reporting a format error rather than a SyntaxError. */
export function parseLibraryJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new LibraryFormatError('response is not JSON');
  }
}

/**
 * Split CSV text into rows (RFC 4180: quoted fields, doubled quotes, CRLF).
 * @param {string} text
 * @returns {string[][]}
 */
export function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const input = String(text).replace(/^﻿/, '');
  for (let index = 0; index < input.length; index++) {
    const char = input[index];
    if (quoted) {
      if (char === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 1;
        } else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"' && field === '') quoted = true;
    else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[index + 1] === '\n') index += 1;
      row.push(field);
      if (row.some((value) => value !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += char;
  }
  if (quoted) throw new LibraryFormatError('unterminated quoted CSV field');
  row.push(field);
  if (row.some((value) => value !== '')) rows.push(row);
  return rows;
}

function csvCandidates(text, columns) {
  const rows = parseCsvRows(text);
  if (rows.length < 1) throw new LibraryFormatError('CSV has no header');
  const header = rows[0].map((name) => name.trim());
  const lower = header.map((name) => name.toLowerCase());
  const find = (explicit, fallbacks) =>
    explicit
      ? header.indexOf(explicit)
      : lower.findIndex((name) => fallbacks.includes(name));
  const latIndex = find(columns?.lat, LAT_COLUMNS);
  const lonIndex = find(columns?.lon, LON_COLUMNS);
  if (latIndex < 0 || lonIndex < 0)
    throw new LibraryFormatError('CSV has no latitude/longitude columns');
  return rows.slice(1).map((values) => {
    const properties = {};
    header.forEach((name, index) => {
      if (index !== latIndex && index !== lonIndex && name)
        properties[name] = values[index] ?? '';
    });
    const lat = Number.parseFloat(values[latIndex]);
    const lon = Number.parseFloat(values[lonIndex]);
    return {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [lon, lat] },
      properties,
    };
  });
}

/**
 * Point features from a JSON array of records (an API that answers
 * `{ "stations": [{ "lat": …, "lng": … }] }` rather than GeoJSON).
 * @param {unknown} payload Parsed JSON.
 * @param {{ records?: string, columns?: { lat: string, lon: string } }} source
 */
function jsonCandidates(payload, { records, columns } = {}) {
  const list = records ? readPath(payload, records) : payload;
  if (!Array.isArray(list))
    throw new LibraryFormatError('JSON has no record list at source.records');
  const pick = (record, explicit, fallbacks) => {
    if (explicit) return explicit;
    return Object.keys(record).find((key) =>
      fallbacks.includes(key.toLowerCase()),
    );
  };
  return list.map((record) => {
    if (!record || typeof record !== 'object' || Array.isArray(record))
      return { geometry: null };
    const latKey = pick(record, columns?.lat, LAT_COLUMNS);
    const lonKey = pick(record, columns?.lon, LON_COLUMNS);
    const properties = {};
    for (const [key, value] of Object.entries(record))
      if (key !== latKey && key !== lonKey) properties[key] = value;
    return {
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [
          Number.parseFloat(record[lonKey]),
          Number.parseFloat(record[latKey]),
        ],
      },
      properties,
    };
  });
}

/**
 * Features from records that name an area by code and carry no geometry: each
 * takes its area's outline, and the outline's name as `area`. Records for an
 * area without an outline are left out. County codes regain the leading zero
 * that sources storing them as numbers drop.
 * @param {unknown} payload Parsed JSON.
 * A key made of two fields (state and county code) is joined in order.
 * `join.gather` draws an area with several records once: the foremost class in
 * `first.values` leads (the source's order decides within a class), and `as`
 * lists them all, each as "one field (the other)".
 * @param {{ records?: string, join: { shapes: string, key: string|string[], gather?: object } }} source
 * @param {Map<string, { area: string, geometry: object }>} shapes
 */
export function joinedCandidates(
  payload,
  { records, join, withinDays: recent },
  shapes,
  now = Date.now(),
) {
  const list = records ? readPath(payload, records) : payload;
  if (!Array.isArray(list))
    throw new LibraryFormatError('JSON has no record list to join');
  const features = [];
  for (const row of list) {
    // An ArcGIS answer without geometry keeps each row's fields one level down.
    const record = row?.attributes ?? row;
    const code = [join.key]
      .flat()
      .map((key) => String(record?.[key] ?? '').trim())
      .join('');
    const shape = shapes.get(
      join.shapes === 'us-counties' ? code.padStart(5, '0') : code,
    );
    if (shape)
      features.push({
        type: 'Feature',
        geometry: shape.geometry,
        properties: { ...record, area: shape.area },
      });
  }
  if (list.length && !features.length)
    throw new LibraryFormatError('no record matches an outline');
  const current = recent ? withinDays(features, recent, now) : features;
  return join.gather
    ? gatherByArea(current, join.gather, [join.key].flat())
    : current;
}

const gatherByArea = (features, gather, keys) =>
  gatherRecords(features, gather, ({ properties }) => properties.area, keys);

/** Records of one place, told apart by name and position, drawn once. */
const gatherByPlace = (features, gather, label) =>
  gatherRecords(
    features.filter(({ geometry }) => geometry),
    gather,
    ({ geometry, properties }) =>
      JSON.stringify([properties[label], geometry.coordinates]),
  );

function gatherRecords(
  features,
  { as, fields: [what, which], first },
  groupOf,
  keys = [],
) {
  const groups = new Map();
  for (const feature of features) {
    const group = groupOf(feature);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(feature);
  }
  const place = ({ properties }) => {
    const index = first.values.indexOf(properties[first.field]);
    return index < 0 ? first.values.length : index;
  };
  return [...groups.values()].map((group) => {
    const [lead] = [...group].sort((a, b) => place(a) - place(b));
    const all = group.map(
      ({ properties }) => `${properties[what]} (${properties[which]})`,
    );
    const properties = {
      ...lead.properties,
      [as]: [...new Set(all)].join('; '),
    };
    // The place's name and the list say what these did.
    for (const field of [which, ...keys]) delete properties[field];
    return { ...lead, properties };
  });
}

/**
 * `source.only` keeps the records whose field holds one of the values, and
 * `source.codes` spells out coded values (-999 → "Withheld for privacy").
 * `source.keep` drops every field it does not name.
 */
function readableRecords(candidates, { only, keep, codes = {} }) {
  const kept = only
    ? candidates.filter((candidate) =>
        only.values.includes(String(candidate?.properties?.[only.field])),
      )
    : candidates;
  if (!keep && !Object.keys(codes).length) return kept;
  return kept.map((candidate) => {
    if (!candidate?.properties) return candidate;
    const source = candidate.properties;
    const properties = Object.fromEntries(
      (keep ?? Object.keys(source)).map((field) => [field, source[field]]),
    );
    for (const [field, words] of Object.entries(codes))
      if (Object.hasOwn(words, String(properties[field])))
        properties[field] = words[String(properties[field])];
    return { ...candidate, properties };
  });
}

/** Records whose `field` date falls in the last `days`; undated ones go. */
function withinDays(candidates, { field, days }, now) {
  const since = now - days * 24 * 60 * 60_000;
  return candidates.filter(
    (candidate) => libraryFeatureTime(candidate?.properties, field) >= since,
  );
}

/**
 * Parse one upstream body in a declared vector format.
 * @param {'geojson'|'geojsonl'|'csv'|'json'|'arcgis'} format
 * @param {string} text
 * @param {{ columns?: { lat: string, lon: string }, records?: string }} [source]
 * @returns {{ candidates: unknown[], exceededTransferLimit: boolean }}
 */
export function parseLibraryBody(format, text, source = {}) {
  if (format === 'csv')
    return {
      candidates: csvCandidates(text, source.columns),
      exceededTransferLimit: false,
    };
  if (format === 'geojsonl') {
    const candidates = String(text)
      .split('\n')
      .filter((line) => line.trim())
      .map(parseLibraryJson);
    return { candidates, exceededTransferLimit: false };
  }
  const payload = parseLibraryJson(text);
  if (format === 'json')
    return {
      candidates: jsonCandidates(payload, source),
      exceededTransferLimit: false,
    };
  if (format === 'arcgis' && payload?.error)
    throw new LibraryFormatError('ArcGIS service returned an error');
  return {
    candidates: geojsonCandidates(payload),
    exceededTransferLimit:
      format === 'arcgis' &&
      (payload?.exceededTransferLimit === true ||
        payload?.properties?.exceededTransferLimit === true),
  };
}

/**
 * The ArcGIS FeatureServer query URL for one page. The manifest's query may
 * set `where` and `outFields`; geometry is always WGS84 GeoJSON.
 * @param {string} layerUrl `.../FeatureServer/<n>` or `.../MapServer/<n>`.
 * @param {Record<string,string>|undefined} query
 * @param {number} offset
 * @param {number} pageSize
 * @returns {string}
 */
export function arcgisPageUrl(
  layerUrl,
  query = {},
  offset = 0,
  pageSize = 2000,
  bbox = null,
) {
  const url = new URL(`${String(layerUrl).replace(/\/+$/, '')}/query`);
  const params = new URLSearchParams({
    where: '1=1',
    outFields: '*',
    ...query,
    outSR: '4326',
    f: 'geojson',
    resultOffset: String(offset),
    resultRecordCount: String(pageSize),
    // A view-bounded load asks for what intersects the camera's box only.
    ...(bbox
      ? {
          geometry: bbox.map((value) => value.toFixed(6)).join(','),
          geometryType: 'esriGeometryEnvelope',
          inSR: '4326',
          spatialRel: 'esriSpatialRelIntersects',
        }
      : {}),
  });
  url.search = params.toString();
  return url.href;
}

/**
 * The URL to request for a non-ArcGIS dataset: the manifest URL plus its
 * declared query parameters.
 * @param {{ url: string, query?: Record<string,string> }} source
 * @returns {string}
 */
export function datasetRequestUrl(source) {
  const url = new URL(source.url);
  for (const [name, value] of Object.entries(source.query || {}))
    url.searchParams.set(name, value);
  return url.href;
}

/**
 * Fetch and normalize a whole dataset through a caller-supplied page reader,
 * following ArcGIS paging. The reader returns one page's text and owns byte
 * caps, redirects and cancellation.
 * @param {object} entry A validated library entry (kind dataset).
 * @param {(url: string, budget: { remainingBytes: number }) => Promise<string>} readPage
 * @param {{ bbox?: number[]|null }} [options] A view-bounded ArcGIS load's
 *   `[west, south, east, north]`. `loadShapes` reads the outlines a
 *   `source.join` names; `now` is the moment `source.withinDays`,
 *   `freshness.current` and work zone dates are read against.
 * @returns {Promise<{ type: 'FeatureCollection', features: object[], dropped: number, outdated: number, truncated: boolean }>}
 */
export async function loadLibraryDataset(
  entry,
  readPage,
  {
    bbox = null,
    now = Date.now(),
    loadShapes = async (name) => (await import('./shapes.js')).loadShapes(name),
  } = {},
) {
  const { source, display } = entry;
  const budget = { remainingBytes: source.maxBytes };
  const candidates = [];
  let truncated = false;
  if (source.format === 'arcgis') {
    for (let page = 0; page < source.maxPages; page++) {
      const url = arcgisPageUrl(
        source.url,
        source.query,
        candidates.length,
        2000,
        bbox,
      );
      const parsed = parseLibraryBody('arcgis', await readPage(url, budget));
      candidates.push(...parsed.candidates);
      if (!parsed.exceededTransferLimit || !parsed.candidates.length) break;
      // The upstream holds more than was read: stopping here, at the
      // feature cap or the last page, leaves the dataset partial.
      if (
        candidates.length >= source.maxFeatures ||
        page === source.maxPages - 1
      ) {
        truncated = true;
        break;
      }
    }
  } else if (source.format === 'wzdx') {
    const { wzdxFeedUrls, wzdxCandidates } = await import('./wzdx.js');
    const registry = parseLibraryJson(
      await readPage(datasetRequestUrl(source), budget),
    );
    // Each agency answers for itself: one that fails leaves the map partial.
    const read = await Promise.allSettled(
      wzdxFeedUrls(registry, source.feeds).map(async ({ area, url }) => {
        if (!url) throw new LibraryFormatError('feed is not in the registry');
        const text = await readPage(url, { remainingBytes: source.maxBytes });
        return wzdxCandidates(parseLibraryJson(text), { area, now });
      }),
    );
    if (read.every(({ status }) => status === 'rejected'))
      throw new LibraryFormatError('no work zone feed answered');
    truncated = read.some(({ status }) => status === 'rejected');
    for (const { value } of read) if (value) candidates.push(...value);
  } else if (source.format === 'status') {
    const { readStatusFeed } = await import('./status.js');
    const status = await readStatusFeed(source, {
      now,
      readFeed: () => readPage(datasetRequestUrl(source), budget),
      readPlaces: (query) =>
        readPage(arcgisPageUrl(source.places, query), budget),
    }).catch((error) => {
      // A reader's own refusal is about the body; transport errors keep theirs.
      throw error.constructor === Error && !error.status
        ? new LibraryFormatError(error.message)
        : error;
    });
    candidates.push(...status.features);
    truncated = status.partial;
  } else if (source.join) {
    const [text, shapes] = await Promise.all([
      readPage(datasetRequestUrl(source), budget),
      loadShapes(source.join.shapes),
    ]);
    candidates.push(
      ...joinedCandidates(parseLibraryJson(text), source, shapes, now),
    );
  } else {
    const parsed = parseLibraryBody(
      source.format,
      await readPage(datasetRequestUrl(source), budget),
      source,
    );
    candidates.push(...parsed.candidates);
  }
  const freshness = entry.freshness;
  const readable = readableRecords(candidates, source);
  const records = source.gather
    ? gatherByPlace(readable, source.gather, display.label)
    : readable;
  const kept =
    freshness?.latestPer && freshness.field
      ? latestFeaturePerSite(records, freshness.field, freshness.latestPer)
      : records;
  const bounded = boundLibraryFeatures(kept, {
    maxFeatures: source.maxFeatures,
    display,
    freshness,
    now,
  });
  return {
    type: 'FeatureCollection',
    features: bounded.features,
    dropped: bounded.dropped,
    outdated: bounded.outdated,
    truncated: truncated || bounded.truncated,
  };
}
