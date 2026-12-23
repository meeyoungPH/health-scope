/**
 * Outlines for Data Library sources that publish figures by area code and no
 * geometry (`source.join`): US counties by FIPS code and US states by postal
 * code, from the packs the app already bundles (US Census Bureau and Natural
 * Earth, both public domain). Each pack is read once, on first use.
 */
import { loadBundledJson } from '../data/bundledJson.js';
import { decodeRing } from '../data/adminBoundaries.js';

const COUNTIES_PACK_URL = new URL(
  '../data/local_data/us_census_counties/counties.json',
  import.meta.url,
);
const STATES_PACK_URL = new URL(
  '../data/local_data/natural_earth/states_provinces.json',
  import.meta.url,
);

/** County codes some sources still use for a county that was only renamed. */
const RENAMED_COUNTIES = Object.freeze({
  '02270': '02158', // Wade Hampton, now Kusilvak Census Area, Alaska
  46113: '46102', // Shannon, now Oglala Lakota County, South Dakota
});

/**
 * Connecticut's counties gave way to planning regions with other borders, so
 * figures by its old counties have no outline here. A source's statewide row
 * for it (code 09000) draws as the state.
 */
const CONNECTICUT_STATEWIDE = '09000';

function geometryOfFeature(feature, decimals) {
  return {
    type: 'MultiPolygon',
    coordinates: feature.polygons.map((polygon) =>
      polygon.map((encoded) => {
        const ring = decodeRing(encoded, feature.d ?? decimals);
        return ring.length ? [...ring, ring[0]] : ring;
      }),
    ),
  };
}

async function loadStates(loadPack) {
  const pack = await loadPack(STATES_PACK_URL);
  const shapes = new Map();
  for (const feature of pack.features) {
    // Puerto Rico is its own country in this pack, without a postal code.
    const code =
      feature.iso2 === 'US'
        ? feature.postal
        : feature.iso === 'US-PR'
          ? 'PR'
          : null;
    if (code)
      shapes.set(code, {
        area: feature.name,
        geometry: geometryOfFeature(feature, pack.meta.decimals),
      });
  }
  return shapes;
}

async function loadCounties(loadPack, states) {
  const pack = await loadPack(COUNTIES_PACK_URL);
  const shapes = new Map();
  for (const feature of pack.features)
    shapes.set(feature.geoid, {
      area: `${feature.full}, ${feature.st}`,
      geometry: geometryOfFeature(feature, pack.meta.decimals),
    });
  for (const [old, current] of Object.entries(RENAMED_COUNTIES))
    if (shapes.has(current)) shapes.set(old, shapes.get(current));
  const connecticut = (await states()).get('CT');
  if (connecticut)
    shapes.set(CONNECTICUT_STATEWIDE, {
      ...connecticut,
      area: 'Connecticut (whole state)',
    });
  return shapes;
}

/**
 * A loader of outline sets, each kept once read; a failed read is retried on
 * the next call.
 * @param {(url: URL) => Promise<object>} [loadPack]
 * @returns {(name: 'us-counties'|'us-states') => Promise<Map<string, { area: string, geometry: object }>>}
 */
export function createShapeLoader(loadPack = loadBundledJson) {
  const sets = new Map();
  const load = (name) => {
    if (!sets.has(name)) {
      const pending =
        name === 'us-states'
          ? loadStates(loadPack)
          : loadCounties(loadPack, () => load('us-states'));
      sets.set(name, pending);
      pending.catch(() => sets.delete(name));
    }
    return sets.get(name);
  };
  return load;
}

export const loadShapes = createShapeLoader();
