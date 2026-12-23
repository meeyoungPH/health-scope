import { shallowReactive } from 'vue';

// Keep one set of layer controls when another dashboard hosts the panel.
export const mapLayerPanelOutlet = shallowReactive({
  actions: null,
  content: null,
  eventSources: null,
  // How that dashboard groups, names (`nameFor`) and finds (`wordsFor`) rows.
  grouping: null,
  // Rows the grouping calls secondary stay tucked away until asked for.
  showMore: false,
  moreCount: 0,
});

/**
 * Layers with the plain name (`plainName`) and everyday words (`words`) the
 * hosting dashboard gives them; as they are when none does.
 */
export function withPlainNames(layers) {
  const { nameFor, wordsFor } = mapLayerPanelOutlet.grouping ?? {};
  if (!nameFor) return layers;
  return layers.map((layer) => ({
    ...layer,
    plainName: nameFor(layer.id),
    words: wordsFor?.(layer.id),
  }));
}
