import {
  boxDistanceKm,
  geometryOf,
  polygonsContain,
} from '../data/adminBoundaries.js';
import { loadBundledJson } from '../data/bundledJson.js';
import { matchCountry } from './countryContext.js';
import { TRAVEL_SOURCE, validPoint, wahisMappedOutbreaks } from './model.js';
import { destinationCountry } from './travelNoticesModel.js';

/** A city or address has no outline, so events this close to it count as there. */
export const NEAR_KM = 50;
const COUNTRIES = new URL(
  '../data/local_data/natural_earth/countries.json',
  import.meta.url,
);
let countryPack;

function loadCountries() {
  countryPack ||= loadBundledJson(COUNTRIES).catch((error) => {
    countryPack = null;
    throw error;
  });
  return countryPack;
}

const outline = (feature, pack) =>
  geometryOf({ feature, decimals: pack.meta?.decimals });

function contains({ polygons, bbox }, { latitude, longitude }) {
  return (
    boxDistanceKm(bbox, latitude, longitude) === 0 &&
    polygonsContain(polygons, latitude, longitude)
  );
}

/** Whether a place is too large for "near it" to mean anything (an ocean, a range). */
function broad({ viewport }) {
  const { southwest, northeast } = viewport ?? {};
  if (![southwest?.lat, northeast?.lat].every(Number.isFinite)) return false;
  return northeast.lat - southwest.lat > 2;
}

/** The country a point is in, or null at sea. */
export async function countryAt(latitude, longitude) {
  const pack = await loadCountries();
  return (
    pack.features.find((item) =>
      contains(outline(item, pack), { latitude, longitude }),
    ) ?? null
  );
}

const plainWords = (value) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * Whether a travel notice names this province or state itself: "Ebola in
 * Ituri and Nord-Kivu Provinces". Capitals count, so that "Central" is not
 * found in a sentence about central areas.
 */
function noticeNames({ notice }, name) {
  const words = plainWords(name ?? '');
  return (
    words.length > 2 &&
    ` ${plainWords(`${notice?.title}. ${notice?.summary}`)} `.includes(
      ` ${words} `,
    )
  );
}

/**
 * The areas a searched place can limit events to, narrowest first: the place
 * itself, then its country. Empty when the place has no usable extent.
 * @returns {Promise<{id: string, label: string, has: (record: object, options?: {includeHistorical?: boolean}) => boolean}[]>}
 */
export async function eventScopes(place) {
  if (!place) return [];
  const { area } = place;
  const point = { latitude: place.lat, longitude: place.lng };
  if (!area && (!validPoint(point) || broad(place))) return [];
  let country = null;
  try {
    const pack = await loadCountries();
    const name = area
      ? area.kind === 'country'
        ? area.name
        : area.country
      : place.label?.split(',').at(-1).trim();
    const feature =
      (area?.kind === 'country' &&
        pack.features.find(({ iso }) => iso === area.id)) ||
      matchCountry(pack.features, { name }) ||
      (!area &&
        pack.features.find((item) => contains(outline(item, pack), point)));
    if (feature)
      country = {
        id: 'country',
        label:
          feature.iso === 'USA'
            ? 'United States'
            : feature.nameEn || feature.name,
        has: countryTest(feature, outline(feature, pack)),
      };
  } catch {
    // The searched place alone still limits the list.
  }
  if (area?.kind === 'country') return country ? [country] : [];
  const here = area
    ? {
        id: 'area',
        label: place.name || place.label,
        has: (record, options) =>
          (record.source === TRAVEL_SOURCE &&
            area.kind === 'state' &&
            // CDC writes Nord-Kivu where the outlines write North Kivu.
            [area.name, area.localName].some((name) =>
              noticeNames(record, name),
            ) &&
            Boolean(country?.has(record))) ||
          points(record, options).some((item) => contains(area, item)) ||
          (area.kind === 'state' &&
            Boolean(area.id) &&
            (record.subdivisions ?? []).some(({ iso }) => iso === area.id)),
      }
    : {
        id: 'area',
        label: `Within ${NEAR_KM} km of ${place.name || place.label}`,
        has: (record, options) =>
          points(record, options).some(
            ({ latitude, longitude }) =>
              boxDistanceKm(
                [place.lng, place.lat, place.lng, place.lat],
                latitude,
                longitude,
              ) <= NEAR_KM,
          ),
      };
  return country ? [here, country] : [here];
}

function points(record, { includeHistorical = false } = {}) {
  return record.source === 'WAHIS'
    ? wahisMappedOutbreaks(record, includeHistorical)
    : record.sourcePoints.filter(validPoint);
}

/** A source naming the country counts, wherever it put its point. */
function countryTest(feature, geometry) {
  const only = { features: [feature] };
  return (record, options) => {
    if (record.source === TRAVEL_SOURCE)
      return record.countryLabels.some((label) =>
        [label, ...label.split(',')].some((name) =>
          destinationCountry(name.trim(), only),
        ),
      );
    const named = record.countries?.length
      ? record.countries
      : record.countryLabels.map((name) => ({ name }));
    return (
      named.some((item) => matchCountry([feature], item, record.source)) ||
      points(record, options).some((item) => contains(geometry, item))
    );
  };
}
