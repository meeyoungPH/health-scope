import { createDefaultPlaceSearch } from '../search/defaults.js';
import {
  exactPlaceName,
  findPlaceArea,
  findPlaceAreaAt,
} from '../data/placeBoundaries.js';
import { foldPlaceText } from '../data/placeNames.js';
import { countryName, foldName, loadCities } from '../data/wikidataCities.js';
import { requestWithDeadline } from '../sources/requestDeadline.js';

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

const bundledPlaces = {
  async geocode(query, { signal } = {}) {
    signal?.throwIfAborted();
    try {
      const place = await requestWithDeadline(
        (localSignal) => bundledPlace(query, localSignal),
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
  const search = createDefaultPlaceSearch({
    ...options,
    localPlaces: bundledPlaces,
  });
  if (options.geocoding || options.providers?.geocode) return search;
  return {
    ...search,
    async suggestLocalPlace(query, { signal } = {}) {
      const { place } = await bundledPlaces.geocode(query, { signal });
      if (!place) return null;
      return {
        name: place.name,
        detail: place.label.slice(place.name.length + 2),
        searchQuery: query,
        source: place.source,
      };
    },
  };
}
