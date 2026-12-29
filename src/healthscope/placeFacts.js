/**
 * What current sources say about one searched place, as short lines: each with
 * its count or figure, its source and the age of its data. A line's number is
 * read with the same entry, filters and age limits as the map layer it shows,
 * so the two agree. Lines state source facts only; they draw no conclusion.
 */
import { polygonsContain } from '../data/adminBoundaries.js';
import { libraryLayerId } from '../data/libraryLayerIds.js';
import { libraryEntry } from '../library/catalog.js';
import { libraryFeatureTime, loadLibraryDataset } from '../library/formats.js';
import { loadShapes } from '../library/shapes.js';
import { createLibrarySource } from '../library/source.js';
import { readResponseTextCapped } from '../sources/httpBody.js';
import { requestWithDeadline } from '../sources/requestDeadline.js';

const TIMEOUT_MS = 20_000;
const UNITED_STATES = 'United States of America';
/** The United States and its territories, as the country outlines code them. */
export const AMERICAN = new Set(['USA', 'PRI', 'VIR', 'GUM', 'ASM', 'MNP']);

const plural = (count, one, many = `${one}s`) =>
  `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
/** A partly read source is a floor, never the whole count. */
const atLeast = (text, truncated) => (truncated ? `At least ${text}` : text);
const capitalized = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * The area figures are read for: a US county or state, another country, or
 * the United States as a whole. Null for places inside other countries.
 */
export async function factsArea(place, shapes = loadShapes) {
  if (!place) return null;
  const { area } = place;
  if (area) {
    if (area.kind === 'country' && !AMERICAN.has(area.id))
      return {
        kind: 'country',
        code: area.id,
        name: place.name || area.name,
        polygons: area.polygons,
      };
    if (area.kind === 'country') return area.id === 'USA' ? NATION : null;
    if (area.country !== UNITED_STATES) return null;
    return {
      kind: area.kind,
      // Counties have a FIPS code; states a postal code.
      code: area.kind === 'county' ? area.id : area.regionCode,
      name: place.name || area.name,
      polygons: area.polygons,
    };
  }
  if (!Number.isFinite(place.lat) || !Number.isFinite(place.lng)) return null;
  // A city or address has no outline, so its county answers for it.
  const [code, county] = (await countyAt(place.lat, place.lng, shapes)) ?? [];
  return county
    ? {
        kind: 'county',
        code,
        name: county.area.replace(/, [A-Z]{2}$/, ''),
        polygons: county.geometry.coordinates,
        around: true,
      }
    : null;
}

/** The US county a point is in, as `[code, { area, geometry }]`, or null. */
export async function countyAt(lat, lng, shapes = loadShapes) {
  for (const [code, county] of await shapes('us-counties'))
    // The pack also lists renamed counties and Connecticut under old codes.
    if (
      code !== '09000' &&
      polygonsContain(county.geometry.coordinates, lat, lng)
    )
      return [code, county];
  return null;
}

/** Boxes to ask a source for; two when the area crosses the 180th meridian. */
export function requestBoxes(polygons) {
  const sides = new Map();
  for (const [outer] of polygons)
    for (const [raw, lat] of outer) {
      const lon = raw < -180 ? raw + 360 : raw > 180 ? raw - 360 : raw;
      const side = lon < 0 ? 'west' : 'east';
      const box = sides.get(side);
      if (!box) sides.set(side, [lon, lat, lon, lat]);
      else {
        box[0] = Math.min(box[0], lon);
        box[1] = Math.min(box[1], lat);
        box[2] = Math.max(box[2], lon);
        box[3] = Math.max(box[3], lat);
      }
    }
  return [...sides.values()];
}

const GRID = 28;

/** Points spread evenly inside an area. */
export function samplePoints(polygons, grid = GRID) {
  const points = [];
  for (const [west, south, east, north] of requestBoxes(polygons))
    for (let row = 0; row < grid; row++)
      for (let column = 0; column < grid; column++) {
        const lon = west + ((column + 0.5) / grid) * (east - west);
        const lat = south + ((row + 0.5) / grid) * (north - south);
        if (polygonsContain(polygons, lat, lon)) points.push([lon, lat]);
      }
  return points;
}

const polygonsOf = (geometry) =>
  geometry?.type === 'Polygon'
    ? [geometry.coordinates]
    : geometry?.type === 'MultiPolygon'
      ? geometry.coordinates
      : [];

/** Neighbours share a border line; less than this in common is only that. */
const TOUCHING_SHARE = 0.01;

/**
 * How much of a place an alert's area covers, 0 to 1. A small alert inside a
 * large place counts by its own share, so a tornado warning is not missed.
 * Null when the two only touch.
 */
export function coveredShare(place, geometry, placePoints = null) {
  const polygons = polygonsOf(geometry);
  if (!polygons.length) return null;
  const inside = (points, area) =>
    points.length
      ? points.filter(([lon, lat]) => polygonsContain(area, lat, lon)).length /
        points.length
      : 0;
  const share = inside(placePoints ?? samplePoints(place), polygons);
  if (share >= TOUCHING_SHARE) return share;
  return inside(samplePoints(polygons), place) >= TOUCHING_SHARE ? share : null;
}

const inPlace = (area, { geometry }) =>
  geometry?.type === 'Point' &&
  // The country as a whole is what these sources cover.
  (area.kind === 'nation' ||
    polygonsContain(
      area.polygons,
      geometry.coordinates[1],
      geometry.coordinates[0],
    ));

const CLOCK = { weekday: 'short', hour: 'numeric', minute: '2-digit' };
const clock = (time) =>
  new Date(time).toLocaleString('en-US', { ...CLOCK, timeZoneName: 'short' });

/** The day a figure is for, as its source wrote it. */
const day = (time) =>
  new Date(time).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

const newest = (features, field) =>
  features.reduce(
    (latest, { properties }) =>
      Math.max(latest, libraryFeatureTime(properties, field) ?? 0),
    0,
  ) || null;

function warningsFact(features, area, truncated) {
  const points = samplePoints(area.polygons);
  const found = features
    .map(({ geometry, properties }) => ({
      properties,
      share: coveredShare(area.polygons, geometry, points),
    }))
    .filter(({ share }) => share !== null)
    .sort(
      (a, b) =>
        (b.properties.Severity === 'Extreme') -
        (a.properties.Severity === 'Extreme'),
    );
  if (!found.length) return null;
  const names = [...new Set(found.map(({ properties }) => properties.Event))];
  const ends = found
    .map(({ properties }) => libraryFeatureTime(properties, 'End_'))
    .filter(Boolean);
  const most = Math.max(...found.map(({ share }) => share));
  const where = most > 0.98 ? `whole ${area.kind}` : `part of the ${area.kind}`;
  const few = names.length <= 2;
  return {
    names,
    title: atLeast(
      few
        ? `${names.join(' and ')}${names.length === 1 ? `, ${where}` : ''}`
        : `${names.length} kinds of severe weather alert`,
      truncated,
    ),
    detail: [
      few
        ? ''
        : `${names.slice(0, 4).join(', ')}${names.length > 4 ? ' and more' : ''}`,
      ends.length &&
        `${ends.length > 1 ? 'First ends' : 'Ends'} ${clock(Math.min(...ends))}`,
    ],
    at: newest(
      found.map(({ properties }) => ({ properties })),
      'Updated',
    ),
  };
}

function gaugesFact(features, area, truncated) {
  const found = features.filter((feature) => inPlace(area, feature));
  if (!found.length) return null;
  const action = found.filter(
    ({ properties }) => properties.status === 'action',
  ).length;
  const flooding = found.length - action;
  return {
    title: atLeast(
      [
        flooding && `${plural(flooding, 'river gauge')} at flood stage`,
        action &&
          `${flooding ? action : plural(action, 'river gauge')} at action stage`,
      ]
        .filter(Boolean)
        .join(', '),
      truncated,
    ),
    detail: [flooding ? '' : 'Action stage is below flood stage'],
    at: newest(found, 'obstime'),
  };
}

/** Everything a source lists inside the area, counted. */
const counted =
  (one, many, field = null) =>
  (features, area, truncated) => {
    const found = features.filter((feature) => inPlace(area, feature));
    return found.length
      ? {
          title: atLeast(plural(found.length, one, many), truncated),
          detail: [],
          at: field && newest(found, field),
        }
      : null;
  };

/** "ESSEX COUNTY (CDW)" as "Essex County (CDW)": FAA writes capitals only. */
const airportName = ({ airport, code }) =>
  `${String(airport)
    .replace(/\s*\([^)]*\)$/, '')
    .toLowerCase()
    .replace(/(^|[\s/-])\p{L}/gu, (letter) => letter.toUpperCase())} (${code})`;

/** FAA closes some airports to all but helicopters, or callers ahead. */
function airportState({ status, reason, detail }) {
  if (status === 'Closed')
    return /\bCLSD EXC\b/i.test(reason) ? 'closed, with exceptions' : 'closed';
  return [status.toLowerCase(), detail && detail.toLowerCase()]
    .filter(Boolean)
    .join(', ');
}

/** Up to this many are named; more are counted. */
const NAMED = 3;
function namedList(texts) {
  const more = texts.length - NAMED;
  return more > 0
    ? `${texts.slice(0, NAMED).join('; ')}; and ${more} more`
    : texts.join('; ');
}

function airportStatusFact(features, area, truncated) {
  const found = features
    .filter((feature) => inPlace(area, feature))
    .map(({ properties }) => properties);
  if (!found.length) return null;
  const at = Math.max(...found.map(({ updated }) => Date.parse(updated) || 0));
  const said = found.map((row) => `${airportName(row)}: ${airportState(row)}`);
  return found.length === 1
    ? { title: atLeast(said[0], truncated), detail: [], at: at || null }
    : {
        title: atLeast(`${found.length} airports closed or delayed`, truncated),
        detail: [namedList(said)],
        at: at || null,
      };
}

function borderFact(features, area, truncated) {
  const found = features
    .filter((feature) => inPlace(area, feature))
    .map(({ properties }) => properties);
  if (!found.length) return null;
  const closed = found.filter(({ status }) => status === 'Closed').length;
  const waits = found
    .map(({ port, car_wait }) => ({ port, minutes: parseInt(car_wait, 10) }))
    .filter(({ minutes }) => minutes >= 0)
    .sort((a, b) => b.minutes - a.minutes);
  const [longest] = waits;
  const times = found
    .map(({ updated }) => Date.parse(updated))
    .filter(Number.isFinite);
  return {
    title: atLeast(
      [
        plural(found.length, 'border crossing port'),
        closed ? `${closed} closed` : found.length > 1 ? 'none closed' : 'open',
      ].join(', '),
      truncated,
    ),
    detail: [
      longest
        ? `Longest car wait ${plural(longest.minutes, 'minute')}${found.length > 1 ? `, at ${longest.port}` : ''}`
        : 'No current wait time',
    ],
    // The oldest reading, so the line never looks newer than it is.
    at: times.length ? Math.min(...times) : null,
  };
}

function reactorsFact(features, area, truncated) {
  const found = features
    .filter((feature) => inPlace(area, feature))
    .map(({ properties }) => properties);
  if (!found.length) return null;
  const off = found.filter(({ power }) => power === 0).length;
  const low = found.filter(({ power }) => power > 0 && power < 90).length;
  return {
    title: atLeast(
      [
        plural(found.length, 'nuclear reactor'),
        off && `${found.length > 1 ? `${off} ` : ''}at 0% power`,
        low && `${found.length > 1 ? `${low} ` : ''}at reduced power`,
        !off && !low && 'at or near full power',
      ]
        .filter(Boolean)
        .join(', '),
      truncated,
    ),
    detail: [
      off || low ? 'Low power alone does not mean an emergency' : '',
      `Report for ${day(Date.parse(found[0].reported))}`,
    ],
  };
}

/** `counted`, with one sentence that keeps the count from saying too much. */
const countedWith = (note, ...names) => {
  const count = counted(...names);
  return (...answer) => {
    const line = count(...answer);
    return line && { ...line, detail: [note] };
  };
};

const percent = (value) => {
  const number = value === null || value === '' ? NaN : Number(value);
  return Number.isFinite(number)
    ? `${number.toLocaleString('en-US', { maximumFractionDigits: 1 })}%`
    : null;
};

function respiratoryFact([feature]) {
  const row = feature?.properties;
  const parts = [
    ['Flu', row?.flu_pct],
    ['COVID-19', row?.covid_pct],
    ['RSV', row?.rsv_pct],
  ]
    .map(([name, value]) => [name, percent(value)])
    .filter(([, value]) => value);
  if (!parts.length) return null;
  return {
    title: `${parts.map(([name, value]) => `${name} ${value}`).join(', ')} of emergency visits`,
    detail: [
      String(row.hsa_counties ?? '').includes(',') &&
        'Covers nearby counties too',
      `Week ending ${day(libraryFeatureTime(row, 'week_end'))}`,
    ],
  };
}

function bedsFact([feature]) {
  const row = feature?.properties;
  const beds = percent(row?.beds_pct);
  if (!beds) return null;
  return {
    title: `${beds} of hospital beds in use`,
    detail: [
      percent(row.reporting_pct) &&
        `${percent(row.reporting_pct)} of hospitals reporting`,
      `Week ending ${day(libraryFeatureTime(row, 'weekendingdate'))}`,
    ],
  };
}

/** One share from the Census Bureau's county survey. */
const censusFact =
  (field, title) =>
  ([feature]) => {
    const share = percent(feature?.properties[field]);
    return share
      ? { title: `${share} ${title}`, detail: ['Five-year survey estimate'] }
      : null;
  };

/** EPA's own names for its index, by the top of each range. */
const AQI_NAMES = [
  [50, 'good'],
  [100, 'moderate'],
  [150, 'unhealthy for sensitive groups'],
  [200, 'unhealthy'],
  [300, 'very unhealthy'],
  [Infinity, 'hazardous'],
];

function airFact(features, area, truncated) {
  const found = features.filter(
    (feature) =>
      inPlace(area, feature) &&
      Number.isFinite(Number(feature.properties.OZONEPM_AQI ?? NaN)),
  );
  if (!found.length) return null;
  const worst = Math.max(
    ...found.map(({ properties }) => Number(properties.OZONEPM_AQI)),
  );
  const name = AQI_NAMES.find(([top]) => worst <= top)[1];
  return {
    title: `Air quality index ${found.length > 1 ? 'up to ' : ''}${worst}, ${name}`,
    detail: [
      atLeast(plural(found.length, 'monitor'), truncated),
      'Preliminary data',
    ],
    at: newest(found, 'ValidTime'),
  };
}

/** The Drought Monitor's own names, D0 to D4. */
const DROUGHT = [
  'Abnormally dry',
  'Moderate drought',
  'Severe drought',
  'Extreme drought',
  'Exceptional drought',
];

function droughtFact(features, area) {
  const points = samplePoints(area.polygons);
  let worst = null;
  for (const { geometry, properties } of features) {
    const level = Number(properties.dm);
    if (!DROUGHT[level] || (worst && worst.level >= level)) continue;
    const polygons = polygonsOf(geometry);
    const share =
      points.filter(([lon, lat]) => polygonsContain(polygons, lat, lon))
        .length / (points.length || 1);
    if (share >= TOUCHING_SHARE) worst = { level, share };
  }
  if (!worst) return null;
  return {
    title: `${DROUGHT[worst.level]}, ${worst.share > 0.98 ? 'whole' : 'part of the'} ${area.kind}`,
    detail: worst.level === 4 ? ['The driest level of five'] : [],
    at: newest(features, 'update_dat'),
  };
}

function waterFact(features, area, truncated) {
  const points = samplePoints(area.polygons);
  const count = features.filter(
    ({ geometry }) => coveredShare(area.polygons, geometry, points) !== null,
  ).length;
  return count
    ? {
        title: atLeast(plural(count, 'community water system'), truncated),
        detail: ['Many boundaries are estimates'],
      }
    : null;
}

function airportsFact(features, area, truncated) {
  const found = features.filter((feature) => inPlace(area, feature));
  const airports = found.filter(
    ({ properties }) => properties.SITE_TYPE_CODE === 'A',
  ).length;
  const heliports = found.length - airports;
  return found.length
    ? {
        title: atLeast(
          [
            airports && plural(airports, 'public-use airport'),
            heliports && plural(heliports, 'medical heliport'),
          ]
            .filter(Boolean)
            .join(', '),
          truncated,
        ),
        detail: ['Listed as operational, not live status'],
      }
    : null;
}

/** The areas a line is read for unless it says otherwise. */
const US_AREAS = ['county', 'state'];
/** Status feeds are short enough to read for the whole country. */
const STATUS_AREAS = [...US_AREAS, 'nation'];
/** The United States as a whole, for the status of its infrastructure. */
export const NATION = Object.freeze({
  kind: 'nation',
  code: 'US',
  name: 'United States',
});

/**
 * The lines, in reading order. `kinds` are the areas a source has figures
 * for; `query` narrows a source that is listed by area code to one row.
 * `none` names what was looked for when nothing was found, `unknown` what is
 * missing when a source has no figure for the place.
 */
const FACTS = [
  {
    id: 'warnings',
    group: 'events',
    entry: 'nws-severe-alerts',
    source: 'National Weather Service',
    none: 'severe weather alerts',
    query: { maxAllowableOffset: '0.002', geometryPrecision: '4' },
    read: warningsFact,
  },
  {
    id: 'gauges',
    group: 'events',
    entry: 'nws-river-flood-gauges',
    source: 'National Weather Service',
    none: 'river gauges at or above action stage',
    read: gaugesFact,
  },
  {
    id: 'wildfires',
    group: 'events',
    entry: 'wfigs-incident-locations',
    source: 'National Interagency Fire Center',
    none: 'wildfires updated in the past 7 days',
    read: counted('wildfire', 'wildfires', 'ModifiedOnDateTime_dt'),
  },
  {
    id: 'respiratory',
    group: 'events',
    entry: 'cdc-respiratory-ed-visits',
    source: 'CDC',
    kinds: ['county'],
    unknown: 'Emergency visits for flu, COVID-19 and RSV',
    byCounty: true,
    // This source writes county codes without their leading zero.
    query: ({ code }) => ({ $where: `fips='${Number(code)}'` }),
    read: respiratoryFact,
  },
  {
    id: 'hospitals',
    group: 'resources',
    entry: 'hrsa-cms-hospitals',
    source: 'HRSA and CMS list, Medicare-certified',
    none: 'Medicare-certified hospitals',
    undated: true,
    read: counted('hospital'),
  },
  {
    id: 'beds',
    group: 'resources',
    entry: 'cdc-hospital-beds-state',
    source: 'CDC',
    kinds: ['state'],
    unknown: 'Hospital beds in use',
    query: ({ code }) => ({
      $where: `pctinptbedsocc is not null and jurisdiction='${code}'`,
    }),
    read: bedsFact,
  },
  {
    id: 'shelters',
    group: 'resources',
    entry: 'fema-open-shelters',
    source: 'FEMA and Red Cross',
    none: 'open shelters',
    read: counted('open shelter'),
  },
  {
    id: 'air',
    group: 'environment',
    entry: 'epa-airnow-aqi',
    source: 'EPA AirNow',
    kinds: ['county', 'state', 'country'],
    none: 'air quality monitors with a reading in the past 3 hours',
    read: airFact,
  },
  {
    id: 'drought',
    group: 'environment',
    entry: 'usdm-drought',
    source: 'U.S. Drought Monitor',
    none: 'dry areas or drought',
    read: droughtFact,
  },
  {
    id: 'age',
    group: 'people',
    entry: 'census-emergency-context-county',
    source: 'Census Bureau',
    kinds: ['county'],
    unknown: 'People aged 65 or older',
    byCounty: true,
    undated: true,
    // The layer is colored by homes with no vehicle, so it cannot show this.
    unmapped: true,
    query: ({ code }) => ({ where: `GEOID='${code}'` }),
    read: censusFact('B01001_calc_pctGE65E', 'of people are 65 or older'),
  },
  {
    id: 'disability',
    group: 'people',
    entry: 'census-emergency-context-county',
    source: 'Census Bureau',
    kinds: ['county'],
    unknown: 'People with a disability',
    byCounty: true,
    undated: true,
    unmapped: true,
    query: ({ code }) => ({ where: `GEOID='${code}'` }),
    read: censusFact('B18101_calc_pctDE', 'of people have a disability'),
  },
  {
    id: 'vehicles',
    group: 'people',
    entry: 'census-emergency-context-county',
    source: 'Census Bureau',
    kinds: ['county'],
    unknown: 'Homes with no vehicle',
    byCounty: true,
    undated: true,
    query: ({ code }) => ({ where: `GEOID='${code}'` }),
    read: censusFact('B08201_calc_pctNoVehE', 'of homes have no vehicle'),
  },
  {
    id: 'nursing-homes',
    group: 'people',
    entry: 'hrsa-cms-nursing-homes',
    source: 'HRSA and CMS list, Medicare and Medicaid',
    none: 'nursing homes in both Medicare and Medicaid',
    undated: true,
    read: counted('nursing home'),
  },
  {
    id: 'airports',
    group: 'infrastructure',
    entry: 'faa-airports-heliports',
    source: 'FAA',
    none: 'public-use airports or medical heliports',
    undated: true,
    read: airportsFact,
  },
  {
    id: 'power',
    group: 'infrastructure',
    entry: 'eia-power-plants',
    source: 'EIA',
    none: 'power plants of 100 MW or more',
    undated: true,
    read: counted(
      'power plant of 100 MW or more',
      'power plants of 100 MW or more',
    ),
  },
  {
    id: 'water',
    group: 'infrastructure',
    entry: 'epa-water-systems',
    source: 'EPA',
    kinds: ['county'],
    none: 'community water systems',
    unknown: 'Community water systems',
    byCounty: true,
    undated: true,
    read: waterFact,
  },
  // Whether it is working now. `quiet` lines are left out of a place that has
  // no such thing, where "none listed" would say nothing.
  {
    id: 'airports-now',
    group: 'infrastructure',
    entry: 'faa-airport-status',
    source: 'FAA',
    kinds: STATUS_AREAS,
    none: 'airport closures, ground stops or delay programs now',
    read: airportStatusFact,
  },
  {
    id: 'border',
    group: 'infrastructure',
    entry: 'cbp-border-waits',
    source: 'CBP',
    kinds: STATUS_AREAS,
    none: 'border crossings with wait times',
    quiet: true,
    read: borderFact,
  },
  {
    id: 'reactors',
    group: 'infrastructure',
    entry: 'nrc-reactor-status',
    source: 'NRC',
    kinds: STATUS_AREAS,
    none: 'nuclear reactors',
    quiet: true,
    read: reactorsFact,
  },
  {
    id: 'recovery',
    group: 'resources',
    entry: 'fema-recovery-centers',
    source: 'FEMA',
    kinds: STATUS_AREAS,
    none: 'disaster recovery centers in operation',
    read: countedWith(
      'May be closed today: see its hours and FEMA’s note',
      'disaster recovery center in operation',
      'disaster recovery centers in operation',
      'last_report_date',
    ),
  },
  {
    id: 'bridges',
    entry: 'uscg-bridge-closures',
    source: 'Coast Guard',
    kinds: STATUS_AREAS,
    none: 'bridges closed to boats and ships',
    read: countedWith(
      'The road over it may be open',
      'bridge closed to boats and ships',
      'bridges closed to boats and ships',
    ),
  },
  // Only in the infrastructure sheet, beside the lifeline each belongs to.
  {
    id: 'fire',
    entry: 'usgs-fire-ems-stations',
    source: 'USGS',
    kinds: ['county'],
    none: 'fire stations',
    undated: true,
    read: counted('fire station'),
  },
  {
    id: 'superfund',
    entry: 'epa-superfund-sites',
    source: 'EPA',
    none: 'sites on the National Priorities List',
    undated: true,
    read: counted('site'),
  },
  {
    id: 'wastewater',
    entry: 'epa-wastewater-plants',
    source: 'EPA',
    none: 'sewage treatment plants',
    undated: true,
    read: counted('sewage treatment plant'),
  },
];

/** The five parts of the area around a threat, or of any place. */
export const FACT_GROUPS = Object.freeze([
  { id: 'events', label: 'Events' },
  { id: 'environment', label: 'Environment' },
  { id: 'people', label: 'People' },
  { id: 'infrastructure', label: 'Infrastructure' },
  { id: 'resources', label: 'Resources' },
]);

/** A worldwide list too long to read for one country, offered as a layer. */
const ABROAD_LINE = {
  id: 'power-world',
  group: 'infrastructure',
  title: 'Large power plants',
  detail: ['Not counted for this country'],
  source: 'World Resources Institute, 2021 list',
  layer: 'lib-wri-global-power-plants',
  at: null,
  checkedAt: null,
};
/** What no connected source covers in another country, as short phrases. */
const ABROAD_GAPS = [
  'population',
  'drought',
  'airports',
  'water systems',
  'hospitals',
  'shelters',
].map((what) => ({ group: 'people', reach: 'none', what }));

export async function readPage(url, budget, signal, fetchImpl) {
  const response = await fetchImpl(url, {
    signal,
    mode: 'cors',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const text = await readResponseTextCapped(
    response,
    budget.remainingBytes,
    signal,
  );
  budget.remainingBytes -= new TextEncoder().encode(text).byteLength;
  return text;
}

/** One line's records for an area, asked for by area and not by country. */
async function loadRecords(fact, area, { signal, now, fetchImpl, shapes }) {
  const entry = libraryEntry(fact.entry);
  const query =
    typeof fact.query === 'function' ? fact.query(area) : fact.query;
  const narrowed = {
    ...entry,
    source: { ...entry.source, query: { ...entry.source.query, ...query } },
  };
  // A feed the browser cannot read itself comes whole, through the server.
  if (entry.source.fetch === 'proxied')
    return requestWithDeadline(
      (deadline) =>
        createLibrarySource({ entries: [entry], fetchImpl, now }).loadDataset(
          entry,
          { signal: deadline },
        ),
      { signal, timeoutMs: TIMEOUT_MS },
    );
  const boxes =
    entry.source.format === 'arcgis' && area.polygons
      ? requestBoxes(area.polygons)
      : [null];
  const parts = await Promise.all(
    boxes.map((bbox) =>
      requestWithDeadline(
        (deadline) =>
          loadLibraryDataset(
            narrowed,
            (url, budget) => readPage(url, budget, deadline, fetchImpl),
            { bbox, now, loadShapes: shapes },
          ),
        { signal, timeoutMs: TIMEOUT_MS },
      ),
    ),
  );
  return {
    features: parts.flatMap(({ features }) => features),
    truncated: parts.some(({ truncated }) => truncated),
  };
}

/**
 * A reader of a place's lines that keeps each answer as long as the layer
 * would, so going back to a place, or refreshing it, asks only for what is due.
 */
export function createPlaceFacts({
  fetchImpl = (...args) => globalThis.fetch(...args),
  shapes = loadShapes,
  now = () => Date.now(),
} = {}) {
  const kept = new Map();

  async function one(fact, area, signal) {
    const key = `${fact.id}:${area.kind}:${area.code}`;
    const maxAge = libraryEntry(fact.entry).source.cacheSeconds * 1000;
    const known = kept.get(key);
    if (known && now() - known.checkedAt < maxAge) return known;
    const checkedAt = now();
    const { features, truncated } = await loadRecords(fact, area, {
      signal,
      now: checkedAt,
      fetchImpl,
      shapes,
    });
    const answer = {
      checkedAt,
      line: fact.read(features, area, truncated),
      truncated,
    };
    kept.set(key, answer);
    return answer;
  }

  /**
   * @param {object} area From `factsArea`.
   * @param {(facts: { lines: object[], none: object[], gaps: object[], failed: object[], waiting: number }) => void} publish
   *   `none`, `gaps` and `failed` are `{ id, group, text }`. `missing` is what
   *   no source reports for this kind of area.
   *   Called as each source answers, so a slow one holds nothing up. `ids`
   *   reads those lines alone; without it, the five parts are read.
   */
  async function read(area, { signal, publish, ids = null }) {
    const wanted = FACTS.filter(({ id, group }) =>
      ids ? ids.includes(id) : group,
    );
    const facts = wanted.filter(({ kinds = US_AREAS }) =>
      kinds.includes(area.kind),
    );
    const about = ({ id, group }, text) => ({ id, group, text });
    /** `reach` is the only kind of area the source reports for. */
    const missing =
      area.kind === 'country'
        ? ABROAD_GAPS
        : wanted
            .filter((fact) => !facts.includes(fact))
            .map((fact) => ({
              id: fact.id,
              group: fact.group,
              reach: fact.kinds?.length === 1 ? fact.kinds[0] : 'part',
              what: fact.unknown ?? fact.none,
            }));
    const answers = new Map();
    const report = () => {
      if (signal?.aborted) return;
      const settled = facts.filter(({ id }) => answers.has(id));
      publish({
        lines: [
          ...settled.flatMap((fact) => {
            const { line, checkedAt } = answers.get(fact.id);
            return line
              ? [
                  {
                    ...line,
                    id: fact.id,
                    group: fact.group,
                    source: fact.source,
                    layer: fact.unmapped ? null : libraryLayerId(fact.entry),
                    detail: line.detail.filter(Boolean),
                    at: line.at ?? null,
                    checkedAt: fact.undated ? null : checkedAt,
                  },
                ]
              : [];
          }),
          ...(area.kind === 'country' && !ids ? [ABROAD_LINE] : []),
        ],
        // A capped answer without a match does not show there is none.
        none: settled.flatMap((fact) => {
          const { line, error, truncated } = answers.get(fact.id);
          return !line &&
            !error &&
            !truncated &&
            fact.none &&
            (ids || !fact.quiet)
            ? [about(fact, fact.none)]
            : [];
        }),
        missing,
        gaps: settled.flatMap((fact) => {
          const { line, error, truncated } = answers.get(fact.id);
          if (line || error || (fact.none && !truncated)) return [];
          return [
            about(
              fact,
              fact.none
                ? `${capitalized(fact.none)}: only part of the list could be read.`
                : `${fact.unknown}: ${fact.source} has no current figure for this ${area.kind}.`,
            ),
          ];
        }),
        failed: settled
          .filter(({ id }) => answers.get(id).error)
          .map((fact) => about(fact, fact.none ?? fact.unknown)),
        waiting: facts.length - settled.length,
      });
    };
    report();
    await Promise.all(
      facts.map(async (fact) => {
        try {
          answers.set(fact.id, await one(fact, area, signal));
        } catch {
          if (signal?.aborted) return;
          answers.set(fact.id, { error: true });
        }
        report();
      }),
    );
  }

  return { read };
}

/** How long ago, in words that need no second look. */
export function ageText(time, now) {
  const minutes = Math.max(0, Math.round((now - time) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${plural(hours, 'hour')} ago`;
  return `${plural(Math.round(hours / 24), 'day')} ago`;
}

/** A line's second row: what qualifies it, its source, and its age. */
export function sourceText({ detail, source, at, checkedAt }, now) {
  const age = at
    ? `updated ${ageText(at, now)}`
    : checkedAt
      ? `checked ${ageText(checkedAt, now)}`
      : '';
  return [...detail, [source, age].filter(Boolean).join(', ')].join('. ');
}
