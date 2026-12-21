import { shallowReactive } from 'vue';

export const FRA_LIMITATIONS =
  'Reference infrastructure, not live operations, cargo, track condition or accident information. Coverage of every private industrial spur and siding is not established. Rail lines include shared passenger/freight infrastructure; yard lines are not facility boundaries.';
export const FRA_LAYERS = Object.freeze([
  {
    id: 'fra-rail-lines',
    kind: 'lines',
    name: 'FRA U.S. rail lines',
    color: '#EECC66',
  },
  {
    id: 'fra-rail-yards',
    kind: 'yards',
    name: 'FRA U.S. rail yards',
    color: '#AA3377',
  },
]);
export const fraRailState = shallowReactive({
  lines: { enabled: false, status: 'Off', snapshot: null },
  yards: { enabled: false, status: 'Off', snapshot: null },
  selection: null,
});
export function railFeatureName(feature, kind) {
  const p = feature.properties;
  return (
    p.YARDNAME ||
    p.SUBDIV ||
    p.BRANCH ||
    `${kind === 'yards' ? 'Rail yard' : 'Rail segment'} ${p.FRAARCID ?? feature.id}`
  );
}
