import { shallowReactive } from 'vue';

/** The country, state or county last searched for, outlined on the map. */
export const searchedAreaState = shallowReactive({ label: '', area: null });

/** Mark the area of the place the map is going to, or clear the last one. */
export function showSearchedArea(place) {
  searchedAreaState.area = place?.area ?? null;
  searchedAreaState.label = place?.area ? place.label : '';
}
