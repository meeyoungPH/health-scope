import { eventGlyph, eventTopic, EVENT_TOPICS } from './topics.js';

export const PILOT_LAYER_GROUPS = [
  {
    label: 'Events',
    ids: [
      'WAHIS',
      'GDACS',
      'earthquakes',
      'local-firms',
      'fire-perimeters',
      'rocket-launches',
      'shipwrecks',
      'news',
    ],
  },
  {
    label: 'Advisories & forecasts',
    ids: [
      'cdc-travel-notices',
      'weather-cyclones',
      'wind',
      'gnss-integrity',
      'drone-airspace',
    ],
  },
  {
    label: 'Observations & activity',
    ids: [
      'air-quality',
      'weather-radar',
      'weather-satellite',
      'weather-lightning',
      'flights',
      'military',
      'local-adsb',
      'ais-live-vessels',
      'transit',
      'rail',
      'bikeshare',
      'satellites',
      'cctv',
      'recent-imagery',
      'street-level',
      's2-ghostmaps',
      'wildlife-sightings',
      'radio',
    ],
    fallback: true,
  },
  {
    label: 'Infrastructure',
    ids: [
      'traffic',
      'fra-rail-lines',
      'fra-rail-yards',
      'alpr-cameras',
      'military-installations',
      'local-datacenters',
      'telegeography-submarine-cables',
      'local-dams',
      'sea-marks',
      'ski-pistes',
    ],
  },
  {
    label: 'Reference geography',
    ids: ['state-boundaries'],
    library: true,
  },
];

// Public-health events, hazards and reference areas. Every other layer sits
// behind More layers until it is on.
const PRIMARY_LAYER_IDS = new Set([
  'WAHIS',
  'GDACS',
  'earthquakes',
  'local-firms',
  'fire-perimeters',
  'cdc-travel-notices',
  'weather-cyclones',
  'air-quality',
  'weather-radar',
  'state-boundaries',
]);
export const isSecondaryLayer = (id) => !PRIMARY_LAYER_IDS.has(id);

const layerTypes = new Map([
  ['earthquakes', 'Earthquake'],
  ['local-firms', 'Wildfire'],
  ['fire-perimeters', 'Wildfire'],
  ['weather-cyclones', 'Cyclone'],
  ['wind', 'Weather'],
  ['weather-radar', 'Weather'],
  ['weather-satellite', 'Weather'],
  ['weather-lightning', 'Weather'],
  ['flights', 'Flight'],
  ['military', 'Flight'],
  ['local-adsb', 'Flight'],
  ['ais-live-vessels', 'Vessel'],
  ['traffic', 'Road'],
  ['transit', 'Transport'],
  ['rail', 'Rail'],
  ['fra-rail-lines', 'Rail'],
  ['fra-rail-yards', 'Rail'],
  ['shipwrecks', 'Vessel'],
  ['sea-marks', 'Maritime'],
  ['bikeshare', 'Transport'],
]);

export function layerTopics(layerId) {
  if (layerId === 'GDACS') return EVENT_TOPICS.slice(0, 2);
  if (layerId === 'WAHIS') return [eventTopic({ source: 'WAHIS' })];
  const title = layerTypes.get(layerId);
  return title ? [eventTopic({ title })] : [];
}

const neutralGlyphs = new Map([
  ['cctv', 'M4 7h12v10H4zM16 11l4-3v8l-4-3'],
  ['alpr-cameras', 'M4 7h12v10H4zM16 11l4-3v8l-4-3'],
  ['street-level', 'M4 7h12v10H4zM16 11l4-3v8l-4-3'],
  ['local-dams', 'M3 19h18M7 19l4-13h3l3 13M4 11h5m-6 4h5'],
  ['state-boundaries', 'M5 4l6 2 4-2 4 3v13l-6-2-5 2-3-3V4Zm6 2v11m4-13v13'],
  ['news', 'M5 5h14v14H5zM8 9h8m-8 3h8m-8 3h5'],
  ['radio', 'M6 9L17 4m-13 6h16v9H4zm3 3h5m-5 3h5m5-3h.1'],
  ['cdc-travel-notices', 'M6 20V4m0 1h12l-3 4 3 4H6'],
]);

export function layerGlyph(layerId) {
  const title = layerTypes.get(layerId);
  if (layerId === 'WAHIS') return eventTopic({ source: 'WAHIS' });
  if (title) return eventGlyph({ title });
  return {
    id: 'other',
    color: '#BBBBBB',
    path:
      neutralGlyphs.get(layerId) ??
      'M4 8l8-4 8 4-8 4-8-4Zm0 5 8 4 8-4m-16 5 8 4 8-4',
  };
}
