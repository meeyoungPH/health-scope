import { shallowReactive } from 'vue';

// Keep one set of layer controls when another dashboard hosts the panel.
export const mapLayerPanelOutlet = shallowReactive({
  actions: null,
  content: null,
  eventSources: null,
  grouping: null,
  // Rows the grouping calls secondary stay tucked away until asked for.
  showMore: false,
  moreCount: 0,
});
