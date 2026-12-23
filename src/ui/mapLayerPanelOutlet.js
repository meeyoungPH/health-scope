import { shallowReactive } from 'vue';

// Keep one set of layer controls when another dashboard hosts the panel.
export const mapLayerPanelOutlet = shallowReactive({
  actions: null,
  content: null,
  eventSources: null,
  // How that dashboard groups, names (`nameFor`) and finds (`wordsFor`) rows.
  grouping: null,
  // What each layer that is on looks like: `{ id, name, items, note }`, for that
  // dashboard's map key. `keyFor` in the grouping answers for a layer whose
  // row explains no colors.
  layerKeys: [],
  // Rows the grouping calls secondary stay tucked away until asked for.
  showMore: false,
  moreCount: 0,
});

/**
 * The map key of a layer that is on, from its row's controls: its legend, else
 * the colors of the chips that are on, else its one color.
 * @param {{ id: string, name: string, controls: object | null, keyFor?: Function }} row
 */
export function layerKey({ id, name, controls, keyFor }) {
  let items = (controls?.legend ?? []).map(({ label, color, blurb }) => ({
    label: String(label),
    color,
    title: blurb || undefined,
  }));
  if (!items.length)
    items = (controls?.chips ?? [])
      .filter(({ active, swatch }) => active && swatch)
      .map(({ label, swatch }) => ({ label: String(label), color: swatch }));
  if (!items.length && controls?.swatch)
    items = [{ label: '', color: controls.swatch }];
  const own = keyFor?.(id);
  if (!items.length && own?.items) items = own.items;
  return { id, name, items, note: own?.note ?? '' };
}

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
