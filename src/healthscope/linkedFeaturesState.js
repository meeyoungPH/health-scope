import { shallowReactive } from 'vue';
import { featureExtent } from '../library/extent.js';

// Pilot-owned presentation; source layers retain their existing selection behavior.
export const linkedFeaturesState = shallowReactive({
  hosted: false,
  hover: null,
  selected: null,
  revision: 0,
});

export function geometryExtent(paths) {
  return featureExtent([{ geometry: { coordinates: paths } }]);
}
