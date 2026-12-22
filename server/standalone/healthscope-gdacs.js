/** Current GDACS events, read from the official public event list on a timer. */
import { randomUUID } from 'node:crypto';
import {
  mkdir,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isLocalHealthScopeRequest } from './healthscope-local.js';

const API = 'https://www.gdacs.org/gdacsapi/api/events/geteventlist';
const ENDPOINT = '/api/healthscope/gdacs';
export const GDACS_TTL = 15 * 60_000;
export const GDACS_WINDOW_DAYS = 30;
const DAY = 24 * 60 * 60_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 20;
const CACHE_LIMIT = 10_000_000;
const CACHE_PATH = fileURLToPath(
  new URL('../../.gev-cache/healthscope/gdacs-live.json', import.meta.url),
);
const HAZARDS = {
  DR: 'Drought',
  EQ: 'Earthquake',
  FL: 'Flood',
  TC: 'Tropical cyclone',
  VO: 'Volcanic activity',
  WF: 'Wildfire',
};
const UNCONFIRMED = 'Current status unconfirmed';

const text = (value, max = 512) =>
  typeof value === 'string' && value.trim() && value.length <= max
    ? value.trim()
    : null;
const sourceId = (value) => {
  const id = String(value ?? '').trim();
  return /^[1-9]\d{0,19}$/.test(id) ? id : null;
};
const code = (value, length) =>
  typeof value === 'string' &&
  value.length === length &&
  /^[A-Za-z]+$/.test(value)
    ? value
    : null;
const list = (value) => (Array.isArray(value) ? value : []);

function score(value) {
  const number =
    typeof value === 'string' && value.trim() ? Number(value) : value;
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function eventKey(properties) {
  const id = sourceId(properties?.eventid);
  return Object.hasOwn(HAZARDS, properties?.eventtype) && id
    ? `GDACS:${properties.eventtype}:${id}`
    : null;
}

/** One GDACS feature as a dashboard record, or null when it has no usable identity. */
export function gdacsRecord(feature) {
  const props = feature?.properties;
  const key = eventKey(props);
  if (!key) return null;
  const countryLabel = text(props.country, 2000);
  const affected = list(props.affectedcountries).flatMap((item) => {
    const name = text(item?.countryname ?? item?.country ?? item?.name);
    return name
      ? [{ name, iso2: code(item.iso2, 2), iso3: code(item.iso3, 3) }]
      : [];
  });
  const iso3 = code(props.iso3, 3);
  const countries = affected.length
    ? affected
    : countryLabel && iso3
      ? [{ name: countryLabel, iso3 }]
      : [];
  // The country field joins every affected country into one string.
  const countryLabels = countries.length
    ? [...new Set(countries.map(({ name }) => name))].sort()
    : countryLabel
      ? [countryLabel]
      : [];
  const episodeId = sourceId(props.episodeid);
  const modifiedDateRaw = text(props.datemodified, 40);
  const city = text(props.city);
  const state = text(props.state);
  const alertScore = score(props.alertscore);
  const [longitude, latitude] = list(
    feature.geometry?.type === 'Point' ? feature.geometry.coordinates : null,
  );
  const located =
    Number.isFinite(longitude) &&
    Number.isFinite(latitude) &&
    Math.abs(longitude) <= 180 &&
    Math.abs(latitude) <= 90;
  return {
    key,
    source: 'GDACS',
    eventId: sourceId(props.eventid),
    hazard: props.eventtype,
    title: HAZARDS[props.eventtype],
    status: UNCONFIRMED,
    statusEvidence: UNCONFIRMED,
    historical: false,
    publicationUpdateTime: null,
    locationPrecision: countryLabels.length ? 'Country/region' : 'Unknown',
    countryLabels,
    countries,
    sourceEventAlertScore: alertScore,
    observations: [
      {
        episodeId,
        countryLabelRaw: countryLabel,
        sourceAgency: text(props.source),
        sourceProviderId: text(String(props.sourceid ?? '')),
        sourceAlertLevel: text(props.alertlevel, 20),
        sourceEpisodeAlertLevel: text(props.episodealertlevel, 20),
        sourceCurrentFlag: props.iscurrent ?? null,
        sourceTemporaryFlag: props.istemporary ?? null,
        fromDateRaw: text(props.fromdate, 40),
        toDateRaw: text(props.todate, 40),
        modifiedDateRaw,
        sourceLink: `https://www.gdacs.org/report.aspx?eventid=${sourceId(props.eventid)}${episodeId ? `&episodeid=${episodeId}` : ''}&eventtype=${props.eventtype}`,
        sourceEventAlertScore: alertScore,
        ...(city ? { city } : {}),
        ...(state ? { state } : {}),
      },
    ],
    sourcePoints: located
      ? [
          {
            longitude,
            latitude,
            episodeId,
            modifiedDateRaw,
            sourceGeometryClass: text(props.Class),
            sourceGeometryLabel: text(props.polygonlabel),
          },
        ]
      : [],
  };
}

/** Build the response from a retrieval, which is also what the cache file holds. */
function snapshotOf(retrieval, now) {
  const time = Date.parse(retrieval?.retrievedAt);
  if (
    retrieval?.version !== 1 ||
    !Number.isFinite(time) ||
    time > now ||
    !Array.isArray(retrieval.features) ||
    ![retrieval.fromDate, retrieval.toDate].every((value) =>
      /^\d{4}-\d{2}-\d{2}$/.test(value),
    )
  )
    throw new Error('Invalid GDACS retrieval');
  const records = retrieval.features.map(gdacsRecord).filter(Boolean);
  const { retrievedAt, fromDate, toDate } = retrieval;
  return {
    source: {
      attribution: 'Global Disaster Alert and Coordination System (GDACS)',
      live: true,
      fromDate,
      toDate,
      retrievedAt,
      pointRetrievedAt: retrievedAt,
      metadataRetrievedAt: retrievedAt,
      hazardsQueried: Object.values(HAZARDS),
      alertLevelsQueried: ['Orange', 'Red'],
      unreadableEvents: retrieval.features.length - records.length,
    },
    stale: false,
    records,
  };
}

async function save(cachePath, retrieval) {
  await mkdir(dirname(cachePath), { recursive: true });
  const temporary = `${cachePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(retrieval), { flag: 'wx' });
    await rename(temporary, cachePath);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

export function createGdacsService({
  fetchImpl = fetch,
  now = Date.now,
  cachePath = null,
} = {}) {
  let cached = null;
  let pending = null;
  let loaded = null;

  async function load() {
    if (!cachePath) return;
    try {
      if ((await stat(cachePath)).size > CACHE_LIMIT) return;
      cached = snapshotOf(JSON.parse(await readFile(cachePath, 'utf8')), now());
    } catch {
      // A missing or unreadable cache only means the next answer needs GDACS.
    }
  }

  async function read(url, signal) {
    const response = await fetchImpl(url, { redirect: 'error', signal });
    if (response.status === 204) return null;
    if (response.status !== 200) throw new Error('GDACS is unavailable');
    const body = await response.text();
    if (body.length > CACHE_LIMIT) throw new Error('GDACS response too large');
    // GDACS can answer an empty list with 200 and no content.
    return body ? JSON.parse(body) : null;
  }

  async function retrieve() {
    const signal = AbortSignal.timeout(60_000);
    const day = (time) => new Date(time).toISOString().slice(0, 10);
    const started = now();
    const fromDate = day(started - GDACS_WINDOW_DAYS * DAY);
    // The end date is exclusive of later hours, so tomorrow includes today.
    const toDate = day(started + DAY);
    // Green events score 1 or less, and the dashboard hides those.
    const query = `eventlist=${Object.keys(HAZARDS).join(';')}&alertlevel=red;orange&fromDate=${fromDate}&toDate=${toDate}`;
    const features = [];
    for (let page = 1; ; page++) {
      if (page > MAX_PAGES) throw new Error('GDACS list unexpectedly long');
      const data = await read(
        `${API}/search?${query}&pageSize=${PAGE_SIZE}&pageNumber=${page}`,
        signal,
      );
      if (!data) break;
      if (!Array.isArray(data.features))
        throw new Error('GDACS list structure changed');
      features.push(...data.features);
      if (data.features.length < PAGE_SIZE) break;
    }
    const statistics = await read(`${API}/statistic?${query}`, signal);
    const expected = list(statistics?.details).map(eventKey);
    const found = new Set(
      features.map((feature) => eventKey(feature?.properties)),
    );
    if (
      (statistics?.total ?? 0) !== features.length ||
      found.size !== features.length ||
      expected.length !== features.length ||
      !expected.every((key) => found.has(key))
    )
      throw new Error('GDACS list changed or was incomplete');
    return {
      version: 1,
      retrievedAt: new Date(now()).toISOString(),
      fromDate,
      toDate,
      features,
    };
  }

  async function acquire() {
    const retrieval = await retrieve();
    cached = snapshotOf(retrieval, now());
    // The cache only covers restarts, so a failed write does not hide new events.
    if (cachePath) await save(cachePath, retrieval).catch(() => {});
    return cached;
  }

  return {
    /** The events, at most GDACS_TTL old, or the last ones marked stale when GDACS fails. */
    async get() {
      await (loaded ??= load());
      if (cached && now() - Date.parse(cached.source.retrievedAt) < GDACS_TTL)
        return cached;
      pending ??= acquire()
        .catch((error) => {
          if (!cached) throw error;
          return { ...cached, stale: true };
        })
        .finally(() => {
          pending = null;
        });
      return pending;
    },
  };
}

export function healthScopeGdacsPlugin({
  enabled = false,
  service = createGdacsService({ cachePath: CACHE_PATH }),
} = {}) {
  return {
    name: 'healthscope-gdacs',
    apply: 'serve',
    configureServer(server) {
      if (!enabled) return;
      server.middlewares.use(async (req, res, next) => {
        if (
          req.url !== ENDPOINT ||
          req.method !== 'GET' ||
          !isLocalHealthScopeRequest(req)
        )
          return next();
        let status = 200;
        let body;
        try {
          body = await service.get();
        } catch {
          status = 503;
          body = { error: 'GDACS events could not be retrieved' };
        }
        res.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(JSON.stringify(body));
      });
    },
  };
}
