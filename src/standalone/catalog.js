import { createSurfaceServices } from '../app/surfaceServices.js';
import { createApplicationRequestServices } from '../services/requests.js';
import { createApplicationCatalog } from '../app/constructCatalog.js';
import { createStandaloneLayerSources } from './layerSources.js';
export { createStandaloneReferenceSources } from './layerSources.js';

const HEALTHSCOPE_OMITTED_LAYER_IDS = Object.freeze([
  'air-quality',
  'satellites',
  'military',
  'local-adsb',
  'bikeshare',
  'transit',
  'drone-airspace',
  'local-datacenters',
  'telegeography-submarine-cables',
  'ski-pistes',
  'rocket-launches',
  's2-ghostmaps',
  'shipwrecks',
  'wildlife-sightings',
]);

/** Create fresh layer instances using the existing standalone source choices. */
export function createStandaloneCatalog({
  nepalBoundaryResolver,
  sources = {},
  streetLevelProviders,
  includeAirQuality = true,
  healthScopePilot = false,
  signal = new AbortController().signal,
  surface = createSurfaceServices({
    terrainSource: createApplicationRequestServices().terrain,
    signal,
  }),
} = {}) {
  return createApplicationCatalog({
    nepalBoundaryResolver,
    surface,
    sources: createStandaloneLayerSources(sources),
    streetLevelProviders,
    includeAirQuality,
    omittedLayerIds: healthScopePilot ? HEALTHSCOPE_OMITTED_LAYER_IDS : [],
    roadContext: healthScopePilot,
    signal,
    vesselOptions: {
      maxRows: import.meta.env?.VITE_AIS_LIVE_MAX_ROWS,
      maxLabels: import.meta.env?.VITE_AIS_LIVE_LABEL_MAX_ROWS,
    },
  });
}

// Direct compatibility callers share one catalog; application startup supplies its own.
let compatibilityCatalog;
export function getStandaloneCatalog() {
  return (compatibilityCatalog ||= createStandaloneCatalog());
}
