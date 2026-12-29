/**
 * Current threats, grouped the way their sources report them. The order uses
 * only a source's own published level, or the date it gives. Nothing here
 * scores a threat or says whether anyone is responding to it.
 */
import { polygonsContain } from '../data/adminBoundaries.js';
import { loadBundledJson } from '../data/bundledJson.js';
import { loadShapes } from '../library/shapes.js';
import { matchCountry } from './countryContext.js';
import { TRAVEL_SOURCE, validPoint, wahisMappedOutbreaks } from './model.js';
import { AMERICAN, requestBoxes, samplePoints } from './placeFacts.js';
import { countryQuery } from './placeSearch.js';
import {
  LEVELS,
  TRAVEL_SOURCE_NAME,
  destinationCountry,
} from './travelNoticesModel.js';

const COUNTRIES = new URL(
  '../data/local_data/natural_earth/countries.json',
  import.meta.url,
);
/** The country outlines, by which every source's spelling is matched. */
export const loadCountryPack = () => loadBundledJson(COUNTRIES);

const GDACS_LEVELS = ['Red', 'Orange', 'Green'];
const NWS_LEVELS = ['Extreme', 'Severe'];
export const NWS_SOURCE = 'National Weather Service';

const plural = (count, one, many = `${one}s`) =>
  `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
const unique = (items) => [...new Set(items.filter(Boolean))];

/** "Peru, Chile and 3 more": enough names to recognize, never a full page. */
export function shortList(names, most = 3) {
  if (names.length <= most)
    return names.length > 1
      ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
      : (names[0] ?? '');
  return `${names.slice(0, most - 1).join(', ')} and ${names.length - most + 1} more`;
}

const day = (value) => {
  const time = Date.parse(`${String(value ?? '').slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(time) ? time : null;
};
const dayText = (time) =>
  new Date(time).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

/** GDACS's own colour for an event, from its latest observation. */
export function gdacsLevel(record) {
  const level = record.observations?.at(-1)?.sourceAlertLevel;
  return GDACS_LEVELS.find((name) => name === level) ?? null;
}

/** The country a name stands for, or null for a region or an unknown name. */
function countryOf(name, record, pack) {
  if (!pack || !name) return null;
  const listed = record.countries?.find((item) => item?.name === name);
  return (
    matchCountry(pack.features, listed ?? { name }, record.source) ??
    destinationCountry(name, pack)?.feature ??
    null
  );
}

/** Whether a record names the United States or one of its territories. */
export const isInUs = (record, pack) =>
  record.countryLabels.some((name) => isAmerican(name, record, pack));

/** Whether any part of a record is outside the United States and its territories. */
export function isAbroad(record, pack) {
  if (!record.countryLabels.length) return true;
  return record.countryLabels.some(
    (name) => !AMERICAN.has(countryOf(name, record, pack)?.iso),
  );
}

const isAmerican = (name, record, pack) =>
  AMERICAN.has(countryOf(name, record, pack)?.iso);

const sourcePoints = (record) =>
  record.source === 'WAHIS'
    ? wahisMappedOutbreaks(record)
    : record.sourcePoints.filter(validPoint);

/** "Ituri and Nord-Kivu Provinces of the Democratic Republic of the Congo" */
const plainDestination = (name) =>
  name === 'Global / location unspecified'
    ? 'Many countries'
    : name.replace(/^the /i, '');

function noticeThreat(record) {
  const { level } = record.notice;
  const updated = day(record.publicationUpdateTime);
  return {
    id: record.key,
    source: TRAVEL_SOURCE_NAME,
    title: record.type || record.title,
    where: shortList(record.countryLabels.map(plainDestination)),
    detail: [`${LEVELS[level].label}`],
    when: updated ? `updated ${dayText(updated)}` : '',
    // CDC's own title says where a notice for part of a country applies.
    heading: record.title,
    travelLevel: level,
    level: `Level ${level}`,
    order: level,
    top: level >= 3,
    time: updated ?? 0,
    records: [record],
  };
}

function gdacsThreat(record) {
  const level = gdacsLevel(record);
  const updated = day(record.observations?.at(-1)?.modifiedDateRaw);
  return {
    id: record.key,
    source: 'GDACS',
    title: record.title,
    where: shortList(record.countryLabels) || 'Location unknown',
    detail: [],
    when: updated ? `updated ${dayText(updated)}` : '',
    level,
    order: level ? GDACS_LEVELS.length - GDACS_LEVELS.indexOf(level) : 0,
    top: level === 'Red',
    time: updated ?? 0,
    records: [record],
  };
}

/**
 * A WAHIS disease name without the marks of WOAH's own catalog: "(Inf. with)"
 * for "infection with", and the years an entry has been in use.
 */
export const plainDiseaseName = (name) =>
  String(name ?? '')
    .replace(/\s*\((?:Inf\. with|\d{4}-(?:\d{4})?)\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** One animal disease, in one line for all its countries or one for each. */
function diseaseThreats(records, { byCountry }) {
  const groups = new Map();
  for (const record of records) {
    const country = byCountry ? shortList(record.countryLabels) : '';
    const id = `WAHIS:${record.title}${country && `:${country}`}`;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(record);
  }
  return [...groups].map(([id, found]) => {
    const countries = unique(found.flatMap((row) => row.countryLabels)).sort(
      (a, b) => a.localeCompare(b, 'en'),
    );
    const newest = Math.max(...found.map((row) => day(row.submissionRaw) ?? 0));
    return {
      id,
      source: 'WAHIS',
      title: plainDiseaseName(found[0].title),
      where: shortList(countries) || 'Location unknown',
      detail: [`${plural(found.length, 'event')} in animals`],
      when: newest ? `reported ${dayText(newest)}` : '',
      level: null,
      order: 0,
      top: false,
      time: newest,
      records: found,
    };
  });
}

/** One kind of National Weather Service alert, wherever it is in force. */
function alertThreats(alerts) {
  const groups = new Map();
  for (const alert of alerts) {
    const { Event, Severity } = alert.properties;
    const id = `NWS:${Severity}:${Event}`;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(alert);
  }
  return [...groups].map(([id, found]) => {
    const { Event, Severity } = found[0].properties;
    return {
      id,
      source: NWS_SOURCE,
      title: Event,
      where: shortList(unique(found.flatMap(({ states }) => states ?? []))),
      detail: found.length > 1 ? [`${plural(found.length, 'alert')}`] : [],
      when: '',
      level: Severity,
      order: NWS_LEVELS.length - NWS_LEVELS.indexOf(Severity),
      top: Severity === 'Extreme',
      time: Math.max(
        ...found.map(({ properties }) => +properties.Updated || 0),
      ),
      records: [],
      alerts: found,
    };
  });
}

/** Every current threat, one line each, in no order yet. */
export function threatsFrom(records, { alerts = [], byCountry = false } = {}) {
  const of = (source) => records.filter((row) => row.source === source);
  return [
    ...of(TRAVEL_SOURCE).map(noticeThreat),
    ...of('GDACS').map(gdacsThreat),
    ...alertThreats(alerts),
    ...diseaseThreats(of('WAHIS'), { byCountry }),
  ];
}

const newestFirst = (a, b) =>
  b.time - a.time || a.title.localeCompare(b.title, 'en');

const byLevel = (a, b) => b.order - a.order || newestFirst(a, b);

/** Every threat at one place in one list: notices, alerts, animal disease. */
export const placeThreats = (threats) =>
  WORLD_SECTIONS.flatMap(({ from }) =>
    threats.filter(({ source }) => source === from).sort(byLevel),
  );

const WORLD_SECTIONS = [
  {
    id: 'notices',
    from: TRAVEL_SOURCE_NAME,
    label: 'CDC travel notices, by level',
  },
  {
    id: 'weather',
    from: NWS_SOURCE,
    label: 'Severe weather alerts, by kind',
  },
  { id: 'disasters', from: 'GDACS', label: 'Disaster alerts' },
  { id: 'animals', from: 'WAHIS', label: 'Animal disease, newest first' },
];

/**
 * The world's threats: those at a source's highest level, then the rest by
 * source. Sources use different scales, so none is ordered as though its
 * level outranked another's.
 * @returns {{ id: string, label: string, threats: object[], total?: number,
 *   all?: object[] }[]} `threats` are not repeated from the first section;
 *   `all` is what the source lists in full.
 */
export function worldSections(threats, { highest = true } = {}) {
  const top = highest
    ? threats.filter((item) => item.top).sort(newestFirst)
    : [];
  return [
    {
      id: 'top',
      label: 'At a source’s highest levels',
      threats: top,
      named: true,
    },
    ...WORLD_SECTIONS.map(({ id, label, from }) => {
      const all = threats.filter(({ source }) => source === from).sort(byLevel);
      return {
        id,
        label,
        all,
        threats: all.filter((item) => !top.includes(item)),
      };
    }),
  ].filter((section) => (section.all ?? section.threats).length);
}

/** What a threat's answer is headed: what it is, and where. */
export const threatHeading = ({ heading, title, where }) =>
  heading ??
  (where && where !== 'Location unknown' ? `${title} in ${where}` : title);

/** A row's second line under a heading that already names its source. */
export const rowText = ({ where, detail, source, when, travelLevel }, named) =>
  [
    where,
    ...(travelLevel ? [] : detail),
    [named && !travelLevel ? source : '', when.replace(/^\w+ /, '')]
      .filter(Boolean)
      .join(', '),
  ]
    .filter(Boolean)
    .join('. ');

const outlineBoxes = new WeakMap();
export function outlineBox(geometry) {
  let box = outlineBoxes.get(geometry);
  if (!box) {
    box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [outer] of geometry.coordinates)
      for (const [lon, lat] of outer) {
        box[0] = Math.min(box[0], lon);
        box[1] = Math.min(box[1], lat);
        box[2] = Math.max(box[2], lon);
        box[3] = Math.max(box[3], lat);
      }
    outlineBoxes.set(geometry, box);
  }
  return box;
}

/** The US counties holding these points, those with the most points first. */
async function countiesAt(points, shapes) {
  const counts = new Map();
  const boxes = requestBoxes([[points]]);
  const near = (box) =>
    boxes.some(
      ([west, south, east, north]) =>
        box[0] <= east && box[2] >= west && box[1] <= north && box[3] >= south,
    );
  const counties = [...(await shapes('us-counties'))]
    // Connecticut's old counties are listed beside its current regions.
    .filter(([code]) => code !== '09000')
    .map(([code, { area, geometry }]) => ({
      code,
      area,
      geometry,
      box: outlineBox(geometry),
    }))
    .filter(({ box }) => near(box));
  for (const [lon, lat] of points)
    for (const { code, area, geometry, box } of counties)
      if (
        lon >= box[0] &&
        lon <= box[2] &&
        lat >= box[1] &&
        lat <= box[3] &&
        polygonsContain(geometry.coordinates, lat, lon)
      ) {
        const known = counts.get(code) ?? { code, name: area, count: 0 };
        known.count++;
        counts.set(code, known);
        break;
      }
  return [...counts.values()].sort((a, b) => b.count - a.count);
}

/** The most affected area first; the others by name, to be found in a list. */
function firstThenByName([first, ...others]) {
  return first
    ? [first, ...others.sort((a, b) => a.label.localeCompare(b.label, 'en'))]
    : [];
}

/**
 * The areas a threat can be looked at in, the first shown to begin with: the
 * US counties a source puts it in, and the other countries it names.
 * @returns {Promise<{ id: string, label: string, query: string }[]>} `query`
 *   finds the area again among the bundled outlines.
 */
export async function threatAreas(threat, pack, shapes = loadShapes) {
  const points = threat.alerts
    ? threat.alerts.flatMap(({ geometry }) =>
        samplePoints(
          geometry?.type === 'Polygon'
            ? [geometry.coordinates]
            : (geometry?.coordinates ?? []),
          threat.alerts.length > 4 ? 10 : 20,
        ),
      )
    : threat.records
        .filter(
          (record) =>
            record.source !== TRAVEL_SOURCE &&
            // A drought's one point does not say which county it is in.
            record.locationPrecision !== 'Country/region' &&
            record.countryLabels.some((name) => isAmerican(name, record, pack)),
        )
        .flatMap(sourcePoints)
        .map(({ longitude, latitude }) => [longitude, latitude]);
  const counties = firstThenByName(
    (points.length ? await countiesAt(points, shapes) : []).map(
      ({ code, name }) => ({ id: `county:${code}`, label: name, query: name }),
    ),
  );
  const countries = new Map();
  for (const record of threat.records)
    for (const name of record.countryLabels) {
      const feature = countryOf(name, record, pack);
      if (!feature || (feature.iso === 'USA' && counties.length)) continue;
      const known = countries.get(feature.iso) ?? {
        id: `country:${feature.iso}`,
        // A notice for some provinces is looked at in the whole country.
        label: `${feature.nameEn || feature.name}${
          record.source === TRAVEL_SOURCE &&
          destinationCountry(name, pack)?.part
            ? ' (whole country)'
            : ''
        }`,
        query: countryQuery(feature.name),
        time: 0,
      };
      known.time = Math.max(known.time, day(record.submissionRaw) ?? 0);
      countries.set(feature.iso, known);
    }
  return [
    ...counties,
    // The place with the latest report comes first.
    ...firstThenByName([...countries.values()].sort((a, b) => b.time - a.time)),
  ];
}

/**
 * Which of a threat's areas one symbol on the map is in, or null: the disease
 * may be in several countries, and the one chosen is the one to open.
 */
export async function areaOfPoint(
  areas,
  record,
  { lon, lat },
  pack,
  shapes = loadShapes,
) {
  const sourcePoints = (record.sourcePoints ?? []).filter(
    ({ longitude, latitude }) =>
      Number(longitude) === lon && Number(latitude) === lat,
  );
  const [own] = await threatAreas(
    { records: [{ ...record, sourcePoints }] },
    pack,
    shapes,
  );
  return areas.find(({ id }) => id === own?.id) ?? null;
}

/** A threat's second row: where, what qualifies it, its source and date. */
export const threatText = ({ where, detail, source, when }) =>
  [where, ...detail, [source, when].filter(Boolean).join(', ')]
    .filter(Boolean)
    .join('. ');
