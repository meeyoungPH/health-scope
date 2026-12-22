import { shallowReactive } from 'vue';

export const STATE_BOUNDARY_ID = 'state-boundaries';
export const STATE_BOUNDARY_NAME = 'State Department boundaries';
export const STATE_BOUNDARY_PUBLISHER =
  'U.S. Department of State, Office of the Geographer and Global Issues';
export const STATE_BOUNDARY_EDITION = '11.4';
export const STATE_BOUNDARY_DATE = '2025-02-24';
export const STATE_LSIB_URL =
  'https://geodata.state.gov/geonetwork/srv/api/records/3bdb81a0-c1b9-439a-a0b1-85dac30c59b2';
export const STATE_WORLD_POLYGONS_URL =
  'https://data.geodata.state.gov/waf/iso/worldpolygons.xml';
export const STATE_GUIDANCE_URL =
  'https://data.geodata.state.gov/guidance/index.html';

// The source style uses a solid, dashed, then subordinate thin solid line.
// Width and pattern carry the meaning, with neutral ink over imagery.
export const STATE_BOUNDARY_RANKS = Object.freeze([
  {
    rank: 1,
    label: 'International Boundary',
    stroke: 'solid',
    width: 2.4,
    color: '#F4F7F9',
  },
  {
    rank: 2,
    label: 'Other Line of International Separation',
    stroke: 'dashed',
    width: 1.8,
    color: '#F4F7F9',
  },
  {
    rank: 3,
    label: 'Special Line',
    stroke: 'solid',
    width: 0.9,
    color: '#F4F7F9',
  },
]);

export const stateBoundariesState = shallowReactive({
  enabled: false,
  phase: 'off',
  message: '',
  temporaryBasemap: false,
});
