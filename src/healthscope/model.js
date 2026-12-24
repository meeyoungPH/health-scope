import { eventTopic } from './topics.js';

export const PILOT_ENDPOINT = '/api/healthscope/local-pilot';
export const GDACS_ENDPOINT = '/api/healthscope/gdacs';
export const WAHIS_STATUS_ENDPOINT = '/api/healthscope/wahis-status';
/** The server asks GDACS at most every 15 minutes; asking it more often catches up soon after sleep or a failure. */
export const GDACS_POLL_MS = 5 * 60_000;
export const WAHIS_POLL_MS = 5 * 60_000;
export const PILOT_HEADERS = {
  Accept: 'application/json',
  'X-HealthScope-Local-Pilot': '1',
};

export const SOURCE_LAYERS = [
  { id: 'WAHIS', color: '#66ccee', coverage: 'Zoonoses and infestations' },
  { id: 'GDACS', color: '#ee6677', coverage: 'Natural hazard signals' },
];
export const TRAVEL_SOURCE = 'CDC';
export const TRAVEL_SOURCE_LABEL = 'CDC Travel Health Notices';
export const CDC_LISTED = 'Currently listed by CDC';
export const CDC_UNLISTED = 'No longer listed by CDC';
export const CDC_REMOVED = 'Removed by CDC';

export const UNKNOWN_LOCATION = 'unknown';
export const UNCONFIRMED_STATUS = 'Current status unconfirmed';
export const WAHIS_UNKNOWN_STATUS = 'Unknown';
export const SOURCE_STATUSES = [
  'On-going',
  'Stable',
  UNCONFIRMED_STATUS,
  WAHIS_UNKNOWN_STATUS,
  'Resolved',
  CDC_LISTED,
  CDC_UNLISTED,
  CDC_REMOVED,
];

const asArray = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => (typeof value === 'string' ? value.trim() : '');
const text = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase();

function sourceTime(value) {
  if (typeof value !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(value))
    return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

export function validPoint(point) {
  const longitude = point?.longitude;
  const latitude = point?.latitude;
  return (
    Number.isFinite(longitude) &&
    Number.isFinite(latitude) &&
    Math.abs(longitude) <= 180 &&
    Math.abs(latitude) <= 90
  );
}

export function locationUnknown(record) {
  return (
    !record.sourcePoints.some(validPoint) &&
    record.countryLabels.every(
      (name) => name === 'Global / location unspecified',
    )
  );
}

export function locationNames(record) {
  return (
    record.countryLabels.join(' · ') ||
    (record.sourcePoints.some(validPoint) ? 'Source point' : 'Location unknown')
  );
}

function gdacsScore(record) {
  const score = record?.sourceEventAlertScore;
  return Number.isFinite(score) && score >= 0 ? score : null;
}

export function gdacsScoreLabel(record) {
  const score = gdacsScore(record);
  return score === null ? 'Score unknown' : `Score ${score}`;
}

export function passesEventScoreFilter(record) {
  if (record.source !== 'GDACS') return true;
  const score = gdacsScore(record);
  return score === null || score > 1;
}

function sourceDate(value) {
  const source = clean(value);
  const isoDate =
    /^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/i;
  if (!isoDate.test(source)) return '';
  const day = source.slice(0, 10);
  const time = Date.parse(day);
  if (!Number.isFinite(time) || !new Date(time).toISOString().startsWith(day))
    return '';
  return source.replace('T', ' ');
}

export function wahisOutbreakId(point) {
  const value = point?.outbreakId;
  return Number.isSafeInteger(value) && value > 0
    ? String(value)
    : clean(value);
}

export function wahisOutbreakActivity(record, point) {
  if (
    record.status === 'Resolved' ||
    point?.activityState === 'historical' ||
    sourceDate(point?.outbreakEndDate)
  )
    return 'historical';
  return point?.activityState === 'active' &&
    point.observedInLatestExport !== false
    ? 'active'
    : 'uncertain';
}

function wahisOutbreakInScope(point) {
  return (
    point?.eligibilityState == null || point.eligibilityState === 'eligible'
  );
}

export function wahisVisibleOutbreaks(record, includeHistorical = false) {
  return asArray(record?.sourcePoints).filter(
    (point) =>
      wahisOutbreakId(point) &&
      wahisOutbreakInScope(point) &&
      (includeHistorical ||
        wahisOutbreakActivity(record, point) !== 'historical'),
  );
}

/** The WAHIS export never states that an outbreak is active, so open outbreaks map as unconfirmed. */
export function wahisMappedOutbreaks(record, includeHistorical = false) {
  return wahisVisibleOutbreaks(record, includeHistorical).filter(validPoint);
}

export function wahisPointFacts(record, point) {
  const coordinates = validPoint(point)
    ? `Lat ${point.latitude}, lon ${point.longitude}`
    : 'Unknown';
  const location =
    clean(point.locationName) ||
    clean(point.locationLabel) ||
    asArray(record.countryLabels).join(' · ');
  const activity = wahisOutbreakActivity(record, point);
  const precision =
    point.approximateLocation === true
      ? 'Approximate location reported by WAHIS'
      : point.approximateLocation === false
        ? 'WAHIS marks the location as not approximate'
        : 'Approximation flag unknown';
  return [
    { label: 'Outbreak ID', value: wahisOutbreakId(point) },
    {
      label: 'Activity',
      value:
        activity === 'uncertain'
          ? 'Uncertain'
          : activity === 'historical'
            ? 'Historical'
            : 'Active',
    },
    { label: 'Location', value: location || 'Unknown' },
    { label: 'Source coordinates', value: coordinates },
    { label: 'Location precision', value: precision },
    {
      label: 'Outbreak start',
      value: sourceDate(point.outbreakStartDate) || 'Unknown',
    },
    {
      label: 'Outbreak end',
      value: sourceDate(point.outbreakEndDate) || 'Unknown',
    },
    ...(point.isSourceCluster === true
      ? [
          {
            label: 'WAHIS source cluster',
            value:
              Number.isSafeInteger(point.sourceClusterCount) &&
              point.sourceClusterCount >= 0
                ? `Reported count ${point.sourceClusterCount}`
                : 'Reported count unknown',
          },
        ]
      : []),
    ...(point.sourceExportDate || record.sourceCoverage?.exportDate
      ? [
          {
            label: 'WAHIS export',
            value:
              sourceDate(
                point.sourceExportDate || record.sourceCoverage?.exportDate,
              ) || 'Unknown',
          },
        ]
      : []),
  ];
}

function normalizeWahisOutbreaks(record) {
  const ids = new Set();
  return asArray(record.sourcePoints).flatMap((point) => {
    const outbreakId = wahisOutbreakId(point);
    if (
      !outbreakId ||
      !wahisOutbreakInScope(point) ||
      ids.has(outbreakId) ||
      (point.eventId != null &&
        record.eventId != null &&
        String(point.eventId) !== String(record.eventId))
    )
      return [];
    ids.add(outbreakId);
    return [
      {
        ...point,
        outbreakId,
        activityState: wahisOutbreakActivity(record, point),
      },
    ];
  });
}

export function wahisEventActivityUncertain(
  record,
  sourcePoints = record.sourcePoints,
) {
  return (
    record.status !== 'Resolved' &&
    (record.activityState === 'uncertain' ||
      record.sourceCoverage?.eligibilityHoldCount > 0 ||
      record.sourceCoverage?.missingBrowserOutbreakCount > 0 ||
      (!asArray(sourcePoints).length &&
        record.activityState !== 'historical') ||
      asArray(sourcePoints).some(
        (point) => wahisOutbreakActivity(record, point) === 'uncertain',
      ))
  );
}

export function gdacsPointFacts(record, point) {
  const matches = asArray(record.observations).filter(
    (item) =>
      point?.episodeId &&
      point.modifiedDateRaw &&
      item?.episodeId === point.episodeId &&
      item.modifiedDateRaw === point.modifiedDateRaw,
  );
  const observation = matches.length === 1 ? matches[0] : null;
  const place = [
    clean(observation?.city),
    clean(observation?.state),
    clean(observation?.countryLabelRaw) ||
      asArray(record.countryLabels).map(clean).filter(Boolean).join(' · '),
  ]
    .filter(Boolean)
    .join(', ');
  const start = sourceDate(observation?.fromDateRaw);
  const end = sourceDate(observation?.toDateRaw);
  const modified = sourceDate(observation?.modifiedDateRaw);
  return [
    { label: 'Location', value: place || 'Unknown' },
    {
      label: 'Representative point',
      value: `Lat ${point.latitude}, lon ${point.longitude}`,
    },
    {
      label: start && end && start !== end ? 'Event dates' : 'Event date',
      value:
        start && end && start !== end
          ? `${start} to ${end}`
          : start || end || 'Unknown',
    },
    { label: 'Source modified', value: modified || 'Unknown' },
    ...([start, end, modified].some(
      (date) => date.length > 10 && !/(?:Z|[+-]\d{2}:\d{2})$/i.test(date),
    )
      ? [{ label: 'Source time zone', value: 'Unspecified' }]
      : []),
    {
      label: 'Event alert level',
      value: clean(observation?.sourceAlertLevel) || 'Unknown',
    },
    {
      label: 'Event alert score',
      value: gdacsScore(record) ?? 'Score unknown',
    },
  ];
}

export function travelEventRecords(records) {
  const keys = new Set();
  return asArray(records).flatMap((notice) => {
    const id = clean(notice?.id);
    if (!id || keys.has(id) || ![1, 2, 3, 4].includes(notice.level)) return [];
    keys.add(id);
    return [
      {
        key: `${TRAVEL_SOURCE}:${id}`,
        source: TRAVEL_SOURCE,
        eventId: id,
        title: clean(notice.title) || 'Notice title unknown',
        type: clean(notice.type) || undefined,
        status: notice.status,
        countryLabels: [
          ...new Set(
            asArray(notice.destinationLabels).map(clean).filter(Boolean),
          ),
        ],
        sourcePoints: [],
        publicationUpdateTime: /^\d{4}-\d{2}-\d{2}$/.test(notice.sourceDate)
          ? `${notice.sourceDate}T00:00:00Z`
          : null,
        notice,
      },
    ];
  });
}

/** Keep the controls safe when optional source fields are absent or malformed. */
export function normalizePilot(payload) {
  if (
    payload?.scope !== 'local-healthscope-pilot' ||
    payload.schema !== 2 ||
    !Array.isArray(payload.records)
  )
    throw new Error('The server returned an unexpected pilot snapshot.');
  const keys = new Set();
  const records = payload.records.flatMap((record) => {
    const key = clean(record?.key);
    const source = record?.source;
    if (
      !key ||
      !SOURCE_LAYERS.some(({ id }) => source === id) ||
      keys.has(key) ||
      (source === 'WAHIS' && !/^WAHIS:\d+$/.test(key))
    )
      return [];
    keys.add(key);
    const wahis = source === 'WAHIS';
    const sourcePoints = wahis
      ? normalizeWahisOutbreaks(record)
      : asArray(record.sourcePoints).filter(validPoint);
    const historical = wahis
      ? record.status === 'Resolved' ||
        (!wahisEventActivityUncertain(record, sourcePoints) &&
          (sourcePoints.length > 0 || record.activityState === 'historical') &&
          sourcePoints.every((point) => point.activityState === 'historical'))
      : record.status === 'Resolved' &&
        record.historical === true &&
        record.resolutionConfirmed === true &&
        Boolean(clean(record.statusEvidence));
    const status = wahis
      ? ['Stable', 'On-going', 'Resolved'].includes(record.status)
        ? record.status
        : WAHIS_UNKNOWN_STATUS
      : historical
        ? 'Resolved'
        : UNCONFIRMED_STATUS;
    return [
      {
        ...record,
        key,
        status,
        historical,
        title: clean(record.title) || 'Event type unknown',
        subtype: clean(record.subtype),
        countryLabels: [
          ...new Set(asArray(record.countryLabels).map(clean).filter(Boolean)),
        ],
        countries: asArray(record.countries).filter((item) =>
          clean(item?.name),
        ),
        subdivisions: asArray(record.subdivisions).filter((item) =>
          clean(item?.name),
        ),
        sourcePoints,
        observations: asArray(record.observations).filter(
          (item) => item && typeof item === 'object',
        ),
      },
    ];
  });
  return { ...payload, sources: payload.sources ?? {}, records };
}

/**
 * The snapshot with its GDACS events replaced by a live retrieval. Events that
 * did not change keep their identity, so the map and list leave them alone.
 */
export function withLiveGdacs(snapshot, live) {
  if (!Array.isArray(live?.records) || !live.source)
    throw new Error('The server returned unexpected GDACS events.');
  const previous = new Map(
    snapshot.records.map((record) => [record.key, record]),
  );
  const { records } = normalizePilot({
    ...snapshot,
    records: live.records.filter((record) => record?.source === 'GDACS'),
  });
  return {
    ...snapshot,
    sources: { ...snapshot.sources, GDACS: live.source },
    records: [
      ...snapshot.records.filter(({ source }) => source !== 'GDACS'),
      ...records.map((record) => {
        const old = previous.get(record.key);
        return old && JSON.stringify(old) === JSON.stringify(record)
          ? old
          : record;
      }),
    ],
  };
}

/**
 * When a pilot source's data was last retrieved, in epoch milliseconds: the
 * source's own `retrievedAt` or export date, else the snapshot's, else null.
 */
export function sourceUpdatedAt(snapshot, sourceId) {
  for (const value of [
    snapshot?.sources?.[sourceId]?.retrievedAt,
    snapshot?.sources?.[sourceId]?.exportDate,
    snapshot?.retrievedAt,
    snapshot?.snapshotDate,
  ]) {
    const time = typeof value === 'string' ? Date.parse(value) : NaN;
    if (Number.isFinite(time)) return time;
  }
  return null;
}

/** The snapshot with everything but its GDACS events taken from a newer one. */
export function withNewSnapshot(snapshot, next) {
  const { GDACS } = snapshot.sources;
  return {
    ...next,
    sources: { ...next.sources, ...(GDACS ? { GDACS } : {}) },
    records: [
      ...next.records.filter(({ source }) => source !== 'GDACS'),
      ...snapshot.records.filter(({ source }) => source === 'GDACS'),
    ],
  };
}

/** New WAHIS files usually arrive within a week, so a longer gap is worth saying. */
export const WAHIS_LATE_DAYS = 14;

/** What a reader should know about the WAHIS data's currency, or null. */
export function wahisNotice(status, exportDate, now = Date.now()) {
  const shown = `Showing WAHIS data from ${exportDate || 'an unknown date'}.`;
  if (status?.state === 'held')
    return `The newest WAHIS file${status.heldFile ? ` (${status.heldFile})` : ''} did not pass HealthScope's checks${status.reason ? `: ${status.reason}` : ''}. ${shown}`;
  if (status?.state === 'unavailable')
    return `HealthScope could not check for new WAHIS files. ${shown}`;
  const age = now - Date.parse(`${exportDate}T00:00:00Z`);
  if (age > WAHIS_LATE_DAYS * 24 * 60 * 60 * 1000)
    return `No new WAHIS file has arrived in over ${WAHIS_LATE_DAYS} days. ${shown}`;
  return null;
}

/** WAHIS events show only when WAHIS received a report on them within this many days. */
export const WAHIS_RECENT_DAYS = 30;

export function wahisRecentlyUpdated(record, now = Date.now()) {
  const reported = Date.parse(
    `${clean(record?.submissionRaw).slice(0, 10)}T00:00:00Z`,
  );
  return (
    Number.isFinite(reported) &&
    now - reported <= WAHIS_RECENT_DAYS * 24 * 60 * 60 * 1000
  );
}

/** GDACS events leave once GDACS last dated them more than this many days ago. */
export const GDACS_RECENT_DAYS = 30;

/**
 * The server asks GDACS for recent events only, but its saved copy can age.
 * A day of slack covers events that GDACS dates without a time zone.
 */
export function gdacsRecentlyUpdated(record, now = Date.now()) {
  const dates = (record?.observations ?? [])
    .map(({ toDateRaw }) => Date.parse(clean(toDateRaw).slice(0, 10)))
    .filter(Number.isFinite);
  return (
    !dates.length ||
    now - Math.max(...dates) <= (GDACS_RECENT_DAYS + 1) * 24 * 60 * 60 * 1000
  );
}

export function filterEvents(
  records,
  {
    layers = SOURCE_LAYERS.map(({ id }) => id),
    eventType = '',
    topic = '',
    geography = '',
    sourceStatus = '',
    includeHistorical = false,
    includeUnlisted = false,
    travelLevel = '',
    query = '',
    keys = null,
  } = {},
) {
  const words = text(query).split(/\s+/).filter(Boolean);
  return records
    .filter((record) => {
      if (
        !layers.includes(record.source) ||
        !passesEventScoreFilter(record) ||
        (keys && !keys.has(record.key)) ||
        (record.historical && !includeHistorical) ||
        (record.source === TRAVEL_SOURCE &&
          ((!includeUnlisted && record.status !== CDC_LISTED) ||
            (travelLevel && Number(travelLevel) !== record.notice.level))) ||
        (eventType && eventType !== (record.type ?? record.title)) ||
        (topic && topic !== eventTopic(record).id) ||
        (sourceStatus && sourceStatus !== record.status)
      )
        return false;
      if (
        geography &&
        (geography === UNKNOWN_LOCATION
          ? !locationUnknown(record)
          : !record.countryLabels.includes(geography))
      )
        return false;
      if (!words.length) return true;
      const searchable = [
        record.key,
        record.source,
        record.title,
        record.category,
        record.subtype,
        record.status,
        record.reportId,
        record.type,
        eventTopic(record).label,
        record.source === TRAVEL_SOURCE
          ? `CDC Travel Level ${record.notice.level}`
          : '',
        ...record.countryLabels,
        ...(record.source === 'WAHIS'
          ? wahisVisibleOutbreaks(record, includeHistorical).flatMap(
              (point) => [
                point.outbreakId,
                point.locationName,
                point.locationLabel,
                ...asArray(point.reportAssociations).map(
                  (report) => report?.reportId,
                ),
              ],
            )
          : []),
      ]
        .map(text)
        .join(' ');
      return words.every((word) => searchable.includes(word));
    })
    .sort(
      (a, b) =>
        (sourceTime(b.publicationUpdateTime) ?? -Infinity) -
        (sourceTime(a.publicationUpdateTime) ?? -Infinity),
    );
}

/** Restrict source links before handing them to the browser as URLs. */
export function officialUrl(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      (['wahis.woah.org', 'www.gdacs.org'].includes(url.hostname) ||
        (url.hostname === 'wwwnc.cdc.gov' &&
          /^\/travel\/notices\//.test(url.pathname)))
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function utcTime(value) {
  const time = sourceTime(value);
  if (time === null) return 'Unknown';
  return `${new Date(time).toISOString().slice(0, 19).replace('T', ' ')} UTC`;
}
