/**
 * The larger places a place is in, widest first: the United States and
 * Florida for Lee County. Each has the wording that finds it again.
 */
import { countryAt } from './eventScope.js';
import { countyAt } from './placeFacts.js';
import { bundledPlaceFor, countryQuery } from './placeSearch.js';

const UNITED_STATES = 'United States of America';

const country = (name) => ({
  label: name === UNITED_STATES ? 'United States' : name,
  query: countryQuery(name),
});
const state = (name) => ({
  label: name,
  query:
    name === 'District of Columbia'
      ? name
      : `State of ${name}, ${UNITED_STATES}`,
});

/** The areas an outlined place is in. */
function around({ kind, country: holder, region }) {
  if (kind === 'country') return [];
  return [
    country(holder),
    ...(kind === 'county' && region ? [state(region)] : []),
  ];
}

/**
 * @param {{ lat?: number, lng?: number, area?: object } | null} place
 * @returns {Promise<{ label: string, query: string }[]>} Empty at sea.
 */
export async function placeTrail(place) {
  if (!place) return [];
  if (place.area) return around(place.area);
  const { lat, lng } = place;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return [];
  const [, found] = (await countyAt(lat, lng)) ?? [];
  const county = found && (await bundledPlaceFor(found.area));
  if (county?.area?.kind === 'county')
    return [
      ...around(county.area),
      { label: county.name, query: county.searchQuery },
    ];
  const feature = await countryAt(lat, lng);
  return feature
    ? [
        {
          ...country(feature.name),
          ...(feature.name !== UNITED_STATES && {
            label: feature.nameEn || feature.name,
          }),
        },
      ]
    : [];
}

/** What a place is called on screen. */
export const placeName = (place) => {
  const name = place?.name || place?.label || '';
  return name === UNITED_STATES ? 'United States' : name;
};
