import { FRP_RAMP } from '../data/firmsIntensity.js';
import { VESSEL_KIND_STYLES } from '../data/vesselTypes.js';
import { depthAccent } from '../layers/earthquakes/model.js';
import { COLOR_BY_CLASS } from '../layers/installations/policy.js';
import { NEWS_SEVERITY } from '../layers/news/model.js';
import { RADIO_CATEGORY_COLORS } from '../layers/radio/policy.js';
import { PROVIDER_COLORS } from '../layers/streetLevel/policy.js';
import {
  BASE_CABLE_COLOR,
  BASE_LANDING_COLOR,
} from '../layers/submarineCables/policy.js';
import { TRANSIT_MODE_COLORS } from '../layers/transit/policy.js';
import { FRA_LAYERS } from './fraRailState.js';

/**
 * The map key of layers whose own row explains no colors. Colors come from
 * the code that draws them wherever it names them. `note` says what colors
 * alone do not, also beside the colors of a layer's own row.
 */
const items = (pairs) => pairs.map(([label, color]) => ({ label, color }));
const labelled = (labels, colors) =>
  items(Object.entries(labels).map(([key, label]) => [label, colors[key]]));

const LAYER_KEYS = {
  earthquakes: {
    items: items([
      ['Less than 70 km deep', depthAccent(0)],
      ['70 to 300 km deep', depthAccent(70)],
      ['300 km deep or more', depthAccent(300)],
    ]),
  },
  'local-firms': {
    items: FRP_RAMP.map(({ minFrp, hex }, index) => ({
      label: FRP_RAMP[index + 1]
        ? `${minFrp} to ${FRP_RAMP[index + 1].minFrp} MW`
        : `${minFrp} MW or more`,
      color: hex,
    })),
    note: 'Heat given off by each fire, in megawatts (MW).',
  },
  news: { items: NEWS_SEVERITY.map(({ label, color }) => ({ label, color })) },
  'rocket-launches': { note: 'Colors tell launch operators apart.' },
  'weather-radar': {
    note: 'Radar echo in dBZ. Higher numbers usually mean heavier rain.',
  },
  'weather-lightning': {
    note: 'Lightning strikes in the last 15 minutes. Higher numbers mean more.',
  },
  'weather-satellite': { note: 'Cloud cover, drawn over the map.' },
  'weather-cyclones': {
    note: 'Storm positions and forecast areas. None show when no storm is active.',
  },
  wind: {
    note: 'Lines follow the forecast wind. Colors and numbers, when shown, give its scale.',
  },
  rail: { note: 'Colors tell the kinds of train apart.' },
  flights: {
    items: items([
      ['Aircraft', '#FFFFFF'],
      ['Military aircraft', '#FFB800'],
    ]),
  },
  military: { items: items([['Military aircraft', '#FFB800']]) },
  'ais-live-vessels': {
    items: labelled(
      {
        cargo: 'Cargo or other',
        tanker: 'Tanker',
        passenger: 'Passenger',
        highspeed: 'High-speed craft',
        fishing: 'Fishing',
        tug: 'Tug or service',
        sailing: 'Sailing',
        pleasure: 'Pleasure craft',
        military: 'Military, police or rescue',
      },
      Object.fromEntries(
        Object.entries(VESSEL_KIND_STYLES).map(([kind, { css }]) => [
          kind,
          css,
        ]),
      ),
    ),
  },
  transit: {
    items: labelled(
      {
        bus: 'Bus',
        trolleybus: 'Trolleybus',
        tram: 'Tram',
        cable_tram: 'Cable car',
        subway: 'Subway',
        monorail: 'Monorail',
        rail: 'Rail',
        funicular: 'Funicular',
        aerial_lift: 'Aerial lift',
        ferry: 'Ferry',
        unknown: 'Unknown',
      },
      TRANSIT_MODE_COLORS,
    ),
  },
  cctv: {
    note: 'Camera symbols mark public cameras. Select one to see its picture.',
  },
  radio: {
    items: labelled(
      {
        news: 'News',
        talk: 'Talk',
        weather: 'Weather',
        'public-safety': 'Public safety',
        'aviation-marine': 'Aviation and marine',
        'traffic-transit': 'Traffic and transit',
        music: 'Music',
        other: 'Other',
      },
      RADIO_CATEGORY_COLORS,
    ),
  },
  'street-level': {
    items: labelled(
      {
        mapillary: 'Mapillary',
        google: 'Google',
        kartaview: 'KartaView',
        panoramax: 'Panoramax',
      },
      PROVIDER_COLORS,
    ),
    note: 'Colors tell the photo sources apart.',
  },
  'recent-imagery': {
    note: 'Shows the satellite picture you choose, drawn over the map.',
  },
  traffic: {
    note: 'Where live traffic data is available, roads run from green (moving freely) to red (jammed).',
  },
  'military-installations': {
    items: labelled(
      {
        airfield: 'Airfield',
        naval_base: 'Naval base',
        range: 'Training range',
        military_land: 'Military land',
        places_candidate: 'Unconfirmed, from a name search',
      },
      COLOR_BY_CLASS,
    ),
  },
  'local-datacenters': { items: items([['Data center', '#00ffff']]) },
  'local-dams': { items: items([['Dam', '#0088ff']]) },
  'telegeography-submarine-cables': {
    items: items([
      ['Cable', BASE_CABLE_COLOR],
      ['Landing point', BASE_LANDING_COLOR],
    ]),
  },
  'sea-marks': { note: 'Standard sea chart symbols from OpenSeaMap.' },
  'ski-pistes': { note: 'Ski run colors from OpenSnowMap.' },
  'fra-rail-lines': {
    items: items([['Rail line', FRA_LAYERS[0].color]]),
  },
  'fra-rail-yards': {
    items: items([['Rail yard', FRA_LAYERS[1].color]]),
  },
};

/** What a layer looks like on the map, or undefined where nothing is known. */
export const layerKeyFor = (id) =>
  Object.hasOwn(LAYER_KEYS, id) ? LAYER_KEYS[id] : undefined;

/** Every layer id described here. */
export const KEYED_LAYER_IDS = Object.freeze(Object.keys(LAYER_KEYS));
