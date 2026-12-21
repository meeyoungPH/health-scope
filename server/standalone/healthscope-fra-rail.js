/** Read-only, fixed-origin FRA infrastructure queries. No client-supplied URLs/SQL. */
import { isLocalHealthScopeRequest } from './healthscope-local.js';

export const FRA_ROOT =
  'https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services/';
export const FRA_SOURCES = Object.freeze({
  lines: 'NTAD_North_American_Rail_Network_Lines',
  yards: 'NTAD_Rail_Yards',
});
const STATES = new Set(
  '01 02 04 05 06 08 09 10 11 12 13 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 44 45 46 47 48 49 50 51 53 54 55 56'.split(
    ' ',
  ),
);
const LIMIT = 4000;
const PAGE_SIZE = 200;
const CACHE_MS = 10 * 60_000;
const MAX_STALE_MS = 24 * 60 * 60_000;
const FIELDS = {
  lines:
    'OBJECTID,FRAARCID,COUNTRY,STATEAB,STCNTYFIPS,RROWNER1,RROWNER2,RROWNER3,TRKRGHTS1,DIVISION,SUBDIV,BRANCH,YARDNAME,PASSNGR,NET,TRACKS',
  yards: 'OBJECTID,STCNTYFIPS,RROWNER1,RROWNER1_NAME,YARDNAME',
};

export function validateFraBounds(raw) {
  if (typeof raw !== 'string' || raw.length > 100)
    throw new Error('Invalid bounds');
  const values = raw.split(',');
  if (values.length !== 4 || values.some((v) => !v.trim()))
    throw new Error('Invalid bounds');
  const [west, south, east, north] = values.map(Number);
  if (
    ![west, south, east, north].every(Number.isFinite) ||
    west < -180 ||
    east > 180 ||
    south < -90 ||
    north > 90 ||
    west >= east ||
    south >= north ||
    east - west > 3 ||
    north - south > 3
  )
    throw new Error('Zoom in to a smaller area');
  return { west, south, east, north };
}

export function normalizeFraFeature(feature, kind) {
  const a = feature?.attributes;
  if (!a || !Number.isSafeInteger(a.OBJECTID) || a.OBJECTID < 0)
    throw new Error('Invalid source identifier');
  // Fail closed for unknown or non-US jurisdiction; never infer from the camera.
  if (
    kind === 'lines'
      ? a.COUNTRY !== 'US'
      : !STATES.has(String(a.STCNTYFIPS ?? '').slice(0, 2))
  )
    throw new Error('Unexpected source jurisdiction');
  const paths = feature.geometry?.paths;
  if (
    !Array.isArray(paths) ||
    !paths.length ||
    paths.some(
      (path) =>
        !Array.isArray(path) ||
        path.length < 2 ||
        path.some(
          (p) =>
            !Array.isArray(p) ||
            !Number.isFinite(p[0]) ||
            !Number.isFinite(p[1]) ||
            Math.abs(p[0]) > 180 ||
            Math.abs(p[1]) > 90,
        ),
    )
  )
    throw new Error('Invalid source geometry');
  const properties = {};
  for (const key of FIELDS[kind].split(',')) {
    const value = a[key];
    const text = typeof value === 'string' ? value.trim().slice(0, 200) : null;
    properties[key] =
      text !== null
        ? !text || /^(?:#?N[\\/]A|NULL|<NULL>)$/i.test(text)
          ? null
          : text
        : typeof value === 'number' && Number.isFinite(value)
          ? value
          : null;
  }
  return {
    id: String(a.OBJECTID),
    properties,
    paths: paths.map((path) => path.map((p) => [p[0], p[1]])),
  };
}

export function createFraRailService({
  fetchImpl = fetch,
  now = Date.now,
  pageSize = PAGE_SIZE,
} = {}) {
  const cache = new Map();
  const pending = new Map();
  const metadata = new Map();
  async function json(url, signal) {
    const response = await fetchImpl(url, {
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(20_000)])
        : AbortSignal.timeout(20_000),
      redirect: 'error',
    });
    if (!response.ok) throw new Error('FRA source unavailable');
    const text = await response.text();
    if (text.length > 16_000_000) throw new Error('Source response too large');
    const body = JSON.parse(text);
    if (body.error) throw new Error('FRA source query failed');
    return body;
  }
  async function sourceMetadata(kind, url) {
    const cached = metadata.get(kind);
    if (cached && now() - cached.at < CACHE_MS) return cached.value;
    const meta = await json(`${url}?f=json`);
    if (meta.geometryType !== 'esriGeometryPolyline')
      throw new Error('Unexpected source schema');
    const dateText = /updated on ([A-Za-z]+ \d{1,2}, \d{4})/.exec(
      meta.description || '',
    )?.[1];
    const parsed = dateText ? Date.parse(dateText + ' UTC') : NaN;
    const edit = meta.editingInfo?.dataLastEditDate;
    const value = {
      sourceDate: Number.isFinite(parsed)
        ? new Date(parsed).toISOString().slice(0, 10)
        : null,
      serviceEditedAt: Number.isFinite(edit)
        ? new Date(edit).toISOString()
        : null,
    };
    metadata.set(kind, { at: now(), value });
    return value;
  }
  async function acquire(kind, bounds) {
    const deadline = AbortSignal.timeout(45_000);
    const sourceUrl = `${FRA_ROOT}${FRA_SOURCES[kind]}/FeatureServer/0`;
    const meta = await sourceMetadata(kind, sourceUrl);
    const where =
      kind === 'lines'
        ? "COUNTRY='US'"
        : [...STATES].map((s) => `STCNTYFIPS LIKE '${s}%'`).join(' OR ');
    const params = new URLSearchParams({
      f: 'json',
      where,
      geometry: `${bounds.west},${bounds.south},${bounds.east},${bounds.north}`,
      geometryType: 'esriGeometryEnvelope',
      inSR: '4326',
      spatialRel: 'esriSpatialRelIntersects',
      returnIdsOnly: 'true',
    });
    const index = await json(`${sourceUrl}/query?${params}`, deadline);
    const ids = index.objectIds;
    if (
      !Array.isArray(ids) ||
      index.exceededTransferLimit ||
      ids.some((id) => !Number.isSafeInteger(id) || id < 0) ||
      new Set(ids).size !== ids.length
    )
      throw new Error('Incomplete source index');
    if (ids.length > LIMIT) throw new Error('Too many rail features; zoom in');
    ids.sort((a, b) => a - b);
    const features = [];
    let vertices = 0;
    for (let offset = 0; offset < ids.length; offset += pageSize) {
      const batch = ids.slice(offset, offset + pageSize);
      const page = await json(
        `${sourceUrl}/query?${new URLSearchParams({ f: 'json', objectIds: batch.join(','), outFields: FIELDS[kind], returnGeometry: 'true', outSR: '4326' })}`,
        deadline,
      );
      if (
        page.exceededTransferLimit ||
        !Array.isArray(page.features) ||
        page.features.length !== batch.length ||
        page.spatialReference?.wkid !== 4326
      )
        throw new Error('Incomplete source page');
      const expected = new Set(batch.map(String));
      for (const raw of page.features) {
        const feature = normalizeFraFeature(raw, kind);
        if (!expected.delete(feature.id))
          throw new Error('Duplicate or unexpected source feature');
        vertices += feature.paths.reduce((sum, path) => sum + path.length, 0);
        if (vertices > 250_000)
          throw new Error('Too much rail detail; zoom in');
        features.push(feature);
      }
      if (expected.size) throw new Error('Incomplete source page');
    }
    return {
      kind,
      bounds,
      sourceUrl,
      ...meta,
      retrievedAt: new Date(now()).toISOString(),
      complete: true,
      stale: false,
      count: features.length,
      features,
    };
  }
  return {
    async get(kind, rawBounds) {
      if (!Object.hasOwn(FRA_SOURCES, kind))
        throw new Error('Unknown rail layer');
      const bounds = validateFraBounds(rawBounds);
      const key = `${kind}:${Object.values(bounds).join(',')}`;
      const previous = cache.get(key);
      if (previous && now() - previous.at < CACHE_MS) return previous.value;
      if (pending.has(key)) return pending.get(key);
      if (pending.size >= 4) throw new Error('Rail source busy; try again');
      const request = acquire(kind, bounds)
        .then((value) => {
          cache.set(key, { at: now(), value });
          while (cache.size > 12) cache.delete(cache.keys().next().value);
          return value;
        })
        .catch((error) => {
          if (previous && now() - previous.at < MAX_STALE_MS)
            return {
              ...previous.value,
              stale: true,
              warning:
                'FRA retrieval failed; showing the last complete retrieval for this area',
            };
          throw error;
        })
        .finally(() => pending.delete(key));
      pending.set(key, request);
      return request;
    },
  };
}

export function healthScopeFraRailPlugin({ enabled = false } = {}) {
  const service = createFraRailService();
  return {
    name: 'healthscope-fra-rail',
    configureServer(server) {
      if (!enabled) return;
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url, 'http://localhost');
        if (!url.pathname.startsWith('/api/healthscope/fra-rail/'))
          return next();
        if (req.method !== 'GET' || !isLocalHealthScopeRequest(req)) {
          res.writeHead(403);
          res.end();
          return;
        }
        try {
          const kind = url.pathname.slice('/api/healthscope/fra-rail/'.length);
          const value = await service.get(kind, url.searchParams.get('bounds'));
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          });
          res.end(JSON.stringify(value));
        } catch (error) {
          res.writeHead(503, {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
          });
          res.end(
            JSON.stringify({
              error: /zoom in|smaller area/i.test(error.message)
                ? error.message
                : 'FRA rail data unavailable; try again or zoom in',
            }),
          );
        }
      });
    },
  };
}
