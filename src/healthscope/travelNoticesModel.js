import { geometryOf, normalizeAdminName } from '../data/adminBoundaries.js';
import { featureExtent } from '../library/extent.js';

export const TRAVEL_ID = 'cdc-travel-notices';
/** As a line names its source. */
export const TRAVEL_SOURCE_NAME = 'CDC';
export const LEVELS = Object.freeze({
  1: { label: 'Practice Usual Precautions', color: '#228833' },
  2: { label: 'Practice Enhanced Precautions', color: '#CCBB44' },
  3: { label: 'Reconsider Nonessential Travel', color: '#EE6677' },
  4: { label: 'Avoid All Travel', color: '#AA3377' },
});
export const TRAVEL_LIMITATIONS =
  'Destination reference markers are not outbreak coordinates or affected-area boundaries. Subnational notices without verified geometry and global notices without specific destinations remain in the list. CDC travel notice levels are travel advice, not a common severity score across hazards.';
const aliases = {
  'republic of south sudan': 'south sudan',
  'democratic republic of congo': 'democratic republic of the congo',
  'cote d ivoire': 'ivory coast',
  'united kingdom': 'united kingdom',
  laos: 'laos',
};
const normalize = (name) =>
  aliases[normalizeAdminName(name)] || normalizeAdminName(name);

export function noticeType(title) {
  return String(title || 'Unknown')
    .replace(/^Global /, '')
    .split(/ in /i)[0];
}
export function findDestination(name, pack) {
  const key = normalize(name);
  const matches = pack.features.filter((feature) =>
    [feature.name, feature.nameEn, ...(feature.alt || [])].some(
      (n) => normalize(n) === key,
    ),
  );
  return matches.length === 1 ? matches[0] : null;
}
/**
 * The country a destination is, or is part of: "Ituri and Nord-Kivu Provinces
 * of the Democratic Republic of the Congo". For finding what a notice is
 * about, not for a marker, which would claim the whole country.
 * @returns {{ feature: object, part: boolean } | null}
 */
export function destinationCountry(name, pack) {
  const whole = findDestination(name, pack);
  if (whole) return { feature: whole, part: false };
  const [, holder] =
    /\b(?:provinces?|states?|regions?|departments?|districts?|parts?|areas?) (?:of|in) (.+)$/i.exec(
      name ?? '',
    ) ?? [];
  const feature = holder && findDestination(holder, pack);
  return feature ? { feature, part: true } : null;
}
function titleDestinations(scope, pack) {
  if (!scope) return [];
  const direct = findDestination(scope, pack);
  if (direct) return [{ name: scope, feature: direct }];
  return scope
    .split(/,\s*(?:and\s+)?|\s+and\s+/i)
    .filter(Boolean)
    .map((name) => ({ name, feature: findDestination(name, pack) }));
}
function destinationReference(feature, pack) {
  const geometry = geometryOf({ feature, decimals: pack.meta.decimals });
  // Center of the largest exterior ring's bounding box: destination reference only.
  const rings = geometry.polygons.map((p) => p[0]);
  const boxes = rings
    .map((ring) => {
      const xs = ring.map((p) => p[0]),
        ys = ring.map((p) => p[1]);
      return [
        Math.min(...xs),
        Math.min(...ys),
        Math.max(...xs),
        Math.max(...ys),
      ];
    })
    .filter((b) => b.every(Number.isFinite) && b[2] - b[0] < 180);
  boxes.sort(
    (a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]),
  );
  if (!boxes.length) return null;
  const [west, south, east, north] = boxes[0];
  return {
    point: { lon: (west + east) / 2, lat: (south + north) / 2 },
    bounds: { west, south, east, north },
  };
}
export function mapTravelNotices(records, pack) {
  return records.map((record) => {
    const names = record.destinationNames || [];
    const subnational =
      /\b(?:provinces?|count(?:y|ies)|regions?|health zone|areas of|northwest|northern|Bali|La Guaira|El Paraíso|Yei|Morobo|Manitoba|Nairobi)\b/i.test(
        `${record.title} ${record.geographicScope}`,
      );
    const candidates = names.length
      ? names.map((name) => ({ name, feature: findDestination(name, pack) }))
      : record.global
        ? []
        : titleDestinations(record.titleScope, pack);
    const destinationLabels = names.length
      ? names
      : !subnational && candidates.length
        ? candidates.map((c) => c.name)
        : record.titleScope
          ? [record.titleScope]
          : ['Global / location unspecified'];
    const references = [];
    const unmapped = subnational ? [...destinationLabels] : [];
    if (!subnational) {
      for (const { name, feature } of candidates) {
        const reference = feature && destinationReference(feature, pack);
        if (reference)
          references.push({ name, iso: feature.iso, ...reference });
        else unmapped.push(name);
      }
    }
    const mappingNote = subnational
      ? 'List only: subnational scope; verified affected-area geometry unavailable.'
      : !references.length
        ? 'List only: global, unknown, or unmatched destination; no precise event location is supplied.'
        : 'Destination reference only. Not an outbreak location or affected-area boundary.';
    return {
      ...record,
      type: noticeType(record.title),
      destinationLabels,
      references,
      unmapped,
      mappingNote,
    };
  });
}

export function visibleTravelReferences(record, destination) {
  const references = Array.isArray(record.references) ? record.references : [];
  return destination
    ? references.filter((reference) => reference.name === destination)
    : references;
}

export function travelNoticeExtent(record, destination) {
  const references = visibleTravelReferences(record, destination);
  return featureExtent(
    references.map(({ bounds: { west, south, east, north } }) => ({
      geometry: {
        coordinates: [
          [west, south],
          [east, north],
        ],
      },
    })),
  );
}
export function filterTravelNotices(records, filters) {
  return records.filter(
    (r) =>
      (filters.includeUnlisted || r.status === 'Currently listed by CDC') &&
      (!filters.level || r.level === Number(filters.level)) &&
      (!filters.type || r.type === filters.type) &&
      (!filters.destination ||
        r.destinationLabels.includes(filters.destination)),
  );
}
