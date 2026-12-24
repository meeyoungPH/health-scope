import { eventGlyph, eventTopic, EVENT_TOPICS } from './topics.js';

/** Data Library entries the dashboard lists without a trip to Browse. */
export const PILOT_LIBRARY_ENTRIES = Object.freeze([
  'wfigs-incident-locations',
  'nws-heatrisk-today',
  'epa-airnow-aqi',
  'nws-river-flood-gauges',
  'epa-radnet-monitors',
  'fema-open-shelters',
  'hrsa-cms-hospitals',
  'hrsa-cms-nursing-homes',
  'fema-dialysis-centers',
  'cdc-svi-2022-county',
  'hhs-empower-county',
  'epa-wastewater-plants',
  'faa-airports-heliports',
  'usgs-fire-ems-stations',
  'cdc-respiratory-ed-visits',
  'cdc-hospital-beds-state',
  'nws-severe-alerts',
  'noaa-wildfire-smoke',
  'epa-water-systems',
  'fema-disaster-declarations',
  'usdot-work-zones',
  'hrsa-health-centers',
  'census-emergency-context-county',
  'noaa-storm-reports',
  'nces-public-schools',
  'nces-private-schools',
  'nces-colleges',
  'ohs-head-start-centers',
  'usda-farms-county',
  'epa-superfund-sites',
]);

export const PILOT_LAYER_GROUPS = [
  {
    label: 'Outbreaks & disasters',
    ids: ['WAHIS', 'GDACS', 'lib-fema-disaster-declarations'],
  },
  {
    label: 'Health care & vulnerable people',
    ids: [
      'lib-cdc-respiratory-ed-visits',
      'lib-cdc-hospital-beds-state',
      'lib-hrsa-cms-hospitals',
      'lib-hrsa-health-centers',
      'lib-census-emergency-context-county',
      'lib-cdc-svi-2022-county',
      'lib-fema-open-shelters',
      'lib-hrsa-cms-nursing-homes',
      'lib-fema-dialysis-centers',
      'lib-hhs-empower-county',
    ],
  },
  {
    label: 'Schools & child care',
    ids: [
      'lib-ohs-head-start-centers',
      'lib-nces-public-schools',
      'lib-nces-private-schools',
      'lib-nces-colleges',
    ],
  },
  {
    label: 'Farms & hazardous sites',
    ids: ['lib-usda-farms-county', 'lib-epa-superfund-sites'],
  },
  {
    label: 'Hazards & other events',
    ids: [
      'lib-noaa-storm-reports',
      'earthquakes',
      'local-firms',
      'fire-perimeters',
      'lib-wfigs-incident-locations',
      'rocket-launches',
      'shipwrecks',
      'news',
    ],
  },
  {
    label: 'Advisories & forecasts',
    ids: [
      'lib-nws-severe-alerts',
      'cdc-travel-notices',
      'weather-cyclones',
      'lib-nws-heatrisk-today',
      'wind',
      'gnss-integrity',
      'drone-airspace',
    ],
  },
  {
    label: 'Observations & activity',
    ids: [
      'air-quality',
      'lib-epa-airnow-aqi',
      'lib-noaa-wildfire-smoke',
      'lib-nws-river-flood-gauges',
      'lib-epa-radnet-monitors',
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
      'lib-epa-water-systems',
      'lib-epa-wastewater-plants',
      'lib-faa-airports-heliports',
      'lib-usgs-fire-ems-stations',
      'lib-usdot-work-zones',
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

// Public-health events, hospitals, nursing homes, schools, shelters, water,
// farms, community vulnerability, hazards and reference areas. Every other layer sits behind More layers until it is on.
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
  'lib-nws-heatrisk-today',
  'lib-epa-airnow-aqi',
  'lib-nws-river-flood-gauges',
  'lib-fema-open-shelters',
  'lib-hrsa-cms-hospitals',
  'lib-cdc-svi-2022-county',
  'lib-cdc-respiratory-ed-visits',
  'lib-cdc-hospital-beds-state',
  'lib-nws-severe-alerts',
  'lib-fema-disaster-declarations',
  'lib-usdot-work-zones',
  'lib-census-emergency-context-county',
  'lib-hrsa-cms-nursing-homes',
  'lib-ohs-head-start-centers',
  'lib-nces-public-schools',
  'lib-nces-private-schools',
  'lib-nces-colleges',
  'lib-epa-water-systems',
  'lib-epa-wastewater-plants',
  'lib-usda-farms-county',
  'lib-epa-superfund-sites',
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
  ['lib-usdot-work-zones', 'Road'],
  ['lib-noaa-storm-reports', 'Weather'],
  ['transit', 'Transport'],
  ['rail', 'Rail'],
  ['fra-rail-lines', 'Rail'],
  ['fra-rail-yards', 'Rail'],
  ['shipwrecks', 'Vessel'],
  ['sea-marks', 'Maritime'],
  ['bikeshare', 'Transport'],
  ['lib-wfigs-incident-locations', 'Wildfire'],
  ['lib-nws-heatrisk-today', 'Weather'],
  ['lib-epa-airnow-aqi', 'Weather'],
  ['lib-noaa-wildfire-smoke', 'Wildfire'],
  ['lib-nws-severe-alerts', 'Weather'],
  ['lib-nws-river-flood-gauges', 'Flood'],
]);

export function layerTopics(layerId) {
  if (layerId === 'GDACS') return EVENT_TOPICS.slice(0, 2);
  if (layerId === 'WAHIS') return [eventTopic({ source: 'WAHIS' })];
  const title = layerTypes.get(layerId);
  return title ? [eventTopic({ title })] : [];
}

const CARE = 'M12 5v14M5 12h14';
const SCHOOL = 'M3 9l9-4 9 4-9 4-9-4Zm4 2v5c3 2 7 2 10 0v-5';
const neutralGlyphs = new Map([
  ['lib-fema-open-shelters', 'M4 19 12 5l8 14H4Zm8-6v6'],
  ['lib-hrsa-cms-hospitals', CARE],
  ['lib-hrsa-health-centers', CARE],
  ['lib-cdc-respiratory-ed-visits', CARE],
  ['lib-cdc-hospital-beds-state', CARE],
  ['lib-hrsa-cms-nursing-homes', CARE],
  ['lib-fema-dialysis-centers', CARE],
  [
    'lib-epa-wastewater-plants',
    'M12 4c4 5 6 7 6 10a6 6 0 0 1-12 0c0-3 2-5 6-10Z',
  ],
  ['lib-ohs-head-start-centers', SCHOOL],
  ['lib-nces-public-schools', SCHOOL],
  ['lib-nces-private-schools', SCHOOL],
  ['lib-nces-colleges', SCHOOL],
  ['lib-usda-farms-county', 'M4 20V10l8-6 8 6v10H4Zm5 0v-6h6v6'],
  ['lib-epa-superfund-sites', 'M12 4 3 20h18L12 4Zm0 6v5m0 2.5v.1'],
  ['lib-faa-airports-heliports', 'M12 3v18M3 13l9-5 9 5M8 20l4-3 4 3'],
  ['lib-usgs-fire-ems-stations', 'M12 4v16M5 8l14 8M19 8 5 16'],
  ['cctv', 'M4 7h12v10H4zM16 11l4-3v8l-4-3'],
  ['alpr-cameras', 'M4 7h12v10H4zM16 11l4-3v8l-4-3'],
  ['street-level', 'M4 7h12v10H4zM16 11l4-3v8l-4-3'],
  ['local-dams', 'M3 19h18M7 19l4-13h3l3 13M4 11h5m-6 4h5'],
  ['state-boundaries', 'M5 4l6 2 4-2 4 3v13l-6-2-5 2-3-3V4Zm6 2v11m4-13v13'],
  ['news', 'M5 5h14v14H5zM8 9h8m-8 3h8m-8 3h5'],
  ['radio', 'M6 9L17 4m-13 6h16v9H4zm3 3h5m-5 3h5m5-3h.1'],
  ['cdc-travel-notices', 'M6 20V4m0 1h12l-3 4 3 4H6'],
  ['lib-fema-disaster-declarations', 'M6 20V4m0 1h12l-3 4 3 4H6'],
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
