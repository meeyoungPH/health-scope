import { createDefaultPlaceSearch } from '../search/defaults.js';
import {
  exactPlaceName,
  findPlaceArea,
  findPlaceAreaAt,
} from '../data/placeBoundaries.js';
import {
  findAdminArea,
  findAdminCandidates,
  findCountyCandidates,
  parseAdminQuery,
} from '../data/adminBoundaries.js';
import { foldPlaceText } from '../data/placeNames.js';
import { countryName, foldName, loadCities } from '../data/wikidataCities.js';
import { requestWithDeadline } from '../sources/requestDeadline.js';
import { searchedAreaState, showSearchedArea } from './searchedAreaState.js';
import { frameInOpenMap, mainBox } from './visibleFrame.js';

const BUNDLED_LOOKUP_TIMEOUT_MS = 2500;

function censusPlace(area) {
  const [west, south, east, north] = area?.bbox || [];
  const { lat, lon } = area?.label || {};
  if (
    ![west, south, east, north, lat, lon].every(Number.isFinite) ||
    west < -180 ||
    east > 180 ||
    south < -90 ||
    north > 90 ||
    west >= east ||
    south >= north ||
    Math.abs(lat) > 90 ||
    Math.abs(lon) > 180
  )
    return null;
  return {
    lat,
    lng: lon,
    name: area.name,
    label: `${area.name}, ${area.region}, United States`,
    types: ['locality'],
    viewport: {
      southwest: { lat: south, lng: west },
      northeast: { lat: north, lng: east },
    },
    exact: true,
    source: 'us-census',
  };
}

/** Serve exact place names from bundled data while retaining online search. */
async function bundledPlace(query, signal) {
  const [name, ...qualifiers] = query.split(',').map((part) => part.trim());
  const normalized = foldPlaceText(name);
  if (!normalized || qualifiers.length > 1 || /\d/.test(name)) return null;

  // State-qualified names have an authoritative local match or fall through.
  const district = await findPlaceArea(query);
  signal?.throwIfAborted();
  const census = district?.candidates === 1 && censusPlace(district);
  if (census) return census;

  const { names, countries } = await loadCities();
  signal?.throwIfAborted();
  const qualifier = qualifiers[0];
  const country = qualifier && countries.get(foldName(qualifier));
  if (qualifier && !country) return null;
  const matches = (names.get(foldName(name)) || []).filter(
    (row) =>
      foldPlaceText(row[0]) === normalized && (!country || row[4] === country),
  );
  const spelling = exactPlaceName(name);
  const exact = matches.filter((row) => exactPlaceName(row[0]) === spelling);
  const cities = exact.length ? exact : matches;
  if (cities.length !== 1) return null;
  const [[city, lat, lng, , code]] = cities;
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180
  )
    return null;
  if (code === 'US') {
    const area = censusPlace(await findPlaceAreaAt([city], lat, lng));
    signal?.throwIfAborted();
    if (area) return area;
  }
  return {
    lat,
    lng,
    name: city,
    label: [city, countryName(code)].filter(Boolean).join(', '),
    types: ['locality'],
    viewport: null,
    exact: true,
    source: 'wikidata',
  };
}

const UNITED_STATES = 'United States of America';
const ADMIN_TYPES = {
  country: 'country',
  state: 'administrative_area_level_1',
  county: 'administrative_area_level_2',
};

/** Alaska's box runs past the 180th meridian, to -187.5. */
const wrapLongitude = (lon) =>
  lon < -180 ? lon + 360 : lon > 180 ? lon - 360 : lon;

/** The wording that finds a country alone: "Country of Bahamas", without "The". */
export const countryQuery = (name) =>
  `Country of ${name.replace(/^the /i, '')}`;

/** A country, state or county as a place that frames and outlines its area. */
function adminPlace(area) {
  const { lat, lon } = area.label;
  const box = area.kind === 'country' ? mainBox(area.polygons) : area.bbox;
  const american = area.country === UNITED_STATES;
  // The boundary data calls the District "Washington", like the state.
  const district = american && area.regionCode === 'DC';
  const name = district ? 'District of Columbia' : area.name;
  const inside = [
    area.kind === 'county' && area.region,
    area.kind !== 'country' && (american ? 'United States' : area.country),
  ].filter(Boolean);
  // Wording that finds this area alone when several share its name.
  const searchQuery =
    area.kind === 'county'
      ? `${area.name}, ${area.region}`
      : area.kind === 'country'
        ? countryQuery(area.name)
        : district
          ? name
          : `${american ? 'State of ' : ''}${name}, ${area.country}`;
  return {
    lat,
    lng: lon,
    name,
    label: [name, ...inside].join(', '),
    detail: inside.join(', ') || 'Country',
    types: [ADMIN_TYPES[area.kind], 'political'],
    // Read at each flight: the open part of the map changes with the window.
    get viewport() {
      const [west, south, east, north] = frameInOpenMap(box);
      return {
        southwest: { lat: south, lng: wrapLongitude(west) },
        northeast: { lat: north, lng: wrapLongitude(east) },
      };
    },
    exact: true,
    source: area.source,
    area,
    searchQuery,
  };
}

/** The US state on screen, or the one its county is in; else null. */
function stateOnScreen() {
  const { area } = searchedAreaState;
  if (area?.country !== UNITED_STATES) return null;
  return area.kind === 'state'
    ? area.name
    : area.kind === 'county'
      ? area.region
      : null;
}

/** Counties of a state by name alone: "Lee" while Florida is on screen. */
async function countiesHere(query, state) {
  if (!state || query.includes(',')) return [];
  const found = await findCountyCandidates(`${query} County, ${state}`);
  return found.filter(({ region }) => region === state);
}

/**
 * Bundled places a query names, the likeliest first: counties when it says
 * county, then US states, countries, a city, and other states.
 */
async function bundledMatches(query, signal) {
  const parsed = parseAdminQuery(query);
  if (!parsed?.name || /\d/.test(query)) return [];
  const counties = await findCountyCandidates(query);
  signal?.throwIfAborted();
  const here = stateOnScreen();
  if (counties.length)
    return [
      ...counties.filter(({ region }) => region === here),
      ...counties.filter(({ region }) => region !== here),
    ].map(adminPlace);
  // A short word is a state only when written as its code ("GA", not "ga").
  const short = parsed.name.replace(/ /g, '').length <= 3;
  const strict = short ? await findAdminArea(query) : null;
  const areas = short
    ? strict
      ? [strict]
      : []
    : await findAdminCandidates(query);
  signal?.throwIfAborted();
  const isState = (area) =>
    area.kind === 'state' && area.country === UNITED_STATES;
  let city = await bundledPlace(query, signal);
  // A state's own namesake city: New York, New York.
  if (!city && !query.includes(',') && areas.some(isState))
    city = await bundledPlace(`${query}, ${query}`, signal);
  return [
    ...areas.filter(isState).map(adminPlace),
    ...(await countiesHere(query, here)).map(adminPlace),
    // Countries include the US territories: Puerto Rico, Guam.
    ...areas.filter(({ kind }) => kind === 'country').map(adminPlace),
    ...(city ? [city] : []),
    ...areas
      .filter((area) => area.kind !== 'country' && !isState(area))
      .map(adminPlace),
  ];
}

/** The likeliest bundled place for a wording, or null. Asks no online search. */
export const bundledPlaceFor = async (query) =>
  (await bundledMatches(query))[0] ?? null;

/** The wording that finds one of several matches again. */
function askFor(place, query, count) {
  if (place.searchQuery) return place.searchQuery;
  // "New York" alone means the state; the city is asked for as one.
  return count > 1 && place.source === 'us-census'
    ? `City of ${place.label.replace(/, United States$/, '')}`
    : count > 1
      ? place.label
      : query;
}

const bundledPlaces = {
  async geocode(query, { signal } = {}) {
    signal?.throwIfAborted();
    try {
      const place = await requestWithDeadline(
        async (localSignal) =>
          (await bundledMatches(query, localSignal))[0] ?? null,
        { signal, timeoutMs: BUNDLED_LOOKUP_TIMEOUT_MS },
      );
      return { place, answered: true };
    } catch {
      signal?.throwIfAborted();
      // A bundled asset failure must leave online geocoding available.
      return { place: null, answered: false };
    }
  },
};

export function createHealthScopePlaceSearch(options = {}) {
  const search = {
    ...createDefaultPlaceSearch({ ...options, localPlaces: bundledPlaces }),
    onArrive: showSearchedArea,
  };
  if (options.geocoding || options.providers?.geocode) return search;
  return {
    ...search,
    async suggestLocalPlace(query, { signal } = {}) {
      let places;
      try {
        places = await requestWithDeadline(
          (localSignal) => bundledMatches(query, localSignal),
          { signal, timeoutMs: BUNDLED_LOOKUP_TIMEOUT_MS },
        );
      } catch {
        signal?.throwIfAborted();
        return null;
      }
      if (!places.length) return null;
      return places.map((place) => ({
        name: place.name,
        detail: place.detail ?? place.label.slice(place.name.length + 2),
        searchQuery: askFor(place, query, places.length),
        source: place.source,
      }));
    },
  };
}
