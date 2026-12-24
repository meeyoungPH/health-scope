import { shallowReactive } from 'vue';

/**
 * The place last searched for. `area` is the outline of a country, state or
 * county; a city or address has none.
 */
export const searchedAreaState = shallowReactive({
  label: '',
  area: null,
  place: null,
  /** The county a city's figures are read for, outlined in its place. */
  countedArea: null,
});

/** Mark the place the map is going to, or clear the last one. */
export function showSearchedArea(place) {
  searchedAreaState.area = place?.area ?? null;
  searchedAreaState.label = place?.label || place?.name || '';
  searchedAreaState.countedArea = null;
  searchedAreaState.place = place ?? null;
}
