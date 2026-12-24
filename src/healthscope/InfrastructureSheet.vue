<script setup>
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue';
import UiButton from '../ui/kit/UiButton.vue';
import UiIcon from '../ui/kit/UiIcon.vue';
import { mapLayerPanelOutlet } from '../ui/mapLayerPanelOutlet.js';
import { useOmnibarStore } from '../ui/stores/omnibar.js';
import { applicationPinia } from '../ui/vueRuntime.js';
import { LIFELINE_FACTS, LIFELINES, NO_STATUS_ABROAD } from './lifelines.js';
import { createPlaceFacts, factsArea } from './placeFacts.js';

/**
 * Infrastructure around whatever the view shows, by FEMA lifeline. The view's
 * threats and place stay on the map; rows add layers to them.
 */
const props = defineProps({
  backLabel: { type: String, required: true },
  /** The place looked at, or null when the view covers the world. */
  place: { type: Object, default: null },
  /** What stays on the map, in a few words. */
  keeps: { type: String, default: '' },
  /** A view of other countries lists only what covers them. */
  abroad: Boolean,
  facts: { type: Object, default: () => createPlaceFacts() },
});
const emit = defineEmits(['back', 'layers']);

const omnibar = useOmnibarStore(applicationPinia());
const area = shallowRef(null);
const answer = shallowRef(null);
const reading = ref(false);
const failedLayer = ref('');
const turning = ref(new Set());
let current = null;

async function read() {
  current?.abort();
  const own = (current = new AbortController());
  const { signal } = own;
  area.value = null;
  answer.value = null;
  if (!props.place) return;
  reading.value = true;
  try {
    const found = await factsArea(props.place);
    if (signal.aborted) return;
    area.value = found;
    if (found && found.kind !== 'country')
      await props.facts.read(found, {
        signal,
        ids: LIFELINE_FACTS,
        publish: (next) => (answer.value = next),
      });
  } catch {
    // The rows still turn their layers on; only the counts are missing.
  } finally {
    if (current === own) reading.value = false;
  }
}
watch(() => props.place, read, { immediate: true });
onUnmounted(() => current?.abort());

const foreign = computed(() => props.abroad || area.value?.kind === 'country');
const onMap = computed(
  () => new Set(mapLayerPanelOutlet.layerKeys.map(({ id }) => id)),
);

const lifelines = computed(() =>
  LIFELINES.map((lifeline) => {
    const rows = lifeline.rows.filter((row) =>
      foreign.value ? row.world : !row.abroadOnly,
    );
    return {
      ...lifeline,
      rows: rows.map((row) => ({ ...row, count: countOf(row) })),
      status: foreign.value
        ? {
            text: rows.length
              ? NO_STATUS_ABROAD
              : 'No connected source outside the US',
          }
        : lifeline.status,
    };
  }),
);

/** How many the source lists in this area, or why that is not said. */
function countOf({ fact }) {
  const facts = answer.value;
  if (!fact || !facts) return '';
  const line = facts.lines.find(({ id }) => id === fact);
  if (line) return line.title;
  if (facts.failed.some(({ id }) => id === fact))
    return 'Could not be read just now';
  return facts.none.some(({ id }) => id === fact) ? 'None listed here' : '';
}

const rowText = ({ count, source }) =>
  [count, source].filter(Boolean).join('. ');

async function toggle({ layer }) {
  if (turning.value.has(layer)) return;
  failedLayer.value = '';
  turning.value = new Set([...turning.value, layer]);
  try {
    const done = await omnibar.controls?.setLayer(
      layer,
      !onMap.value.has(layer),
    );
    if (done === false) throw new Error('layer refused');
  } catch {
    failedLayer.value = layer;
  } finally {
    turning.value = new Set([...turning.value].filter((id) => id !== layer));
  }
}

const act = ({ layer }) =>
  turning.value.has(layer)
    ? 'Loading'
    : onMap.value.has(layer)
      ? 'On map'
      : 'Show';
</script>

<template>
  <section class="hs-sheet" aria-labelledby="hs-infrastructure-title">
    <header class="hs-sheet-head">
      <UiButton type="button" class="hs-back" @click="emit('back')"
        ><UiIcon name="chevron_left" :size="18" />{{ backLabel }}</UiButton
      >
      <h1 id="hs-infrastructure-title" tabindex="-1">Infrastructure</h1>
      <p class="hs-sheet-intro">{{ keeps }}</p>
    </header>
    <div class="hs-sheet-body">
      <section
        v-for="lifeline in lifelines"
        :key="lifeline.id"
        :aria-labelledby="`hs-lifeline-${lifeline.id}`"
      >
        <h2 :id="`hs-lifeline-${lifeline.id}`">{{ lifeline.label }}</h2>
        <ul v-if="lifeline.rows.length">
          <li v-for="row in lifeline.rows" :key="row.layer">
            <UiButton
              type="button"
              class="hs-line"
              :data-layer="row.layer"
              :pressed="onMap.has(row.layer)"
              @click="toggle(row)"
            >
              <span class="hs-line-text"
                ><span class="hs-line-title">{{ row.title }}</span
                ><span class="hs-line-source">{{ rowText(row) }}</span></span
              >
              <span class="hs-line-act">{{ act(row) }}</span>
            </UiButton>
            <p v-if="failedLayer === row.layer" class="hs-gap" role="alert"
              >That could not be shown on the map. Try again.</p
            >
          </li>
        </ul>
        <p :class="lifeline.status.known ? 'hs-status' : 'hs-gap'">{{
          lifeline.status.text
        }}</p>
      </section>
      <p v-if="reading" class="hs-sheet-note" role="status"
        >Counting what is listed here…</p
      >
    </div>
    <UiButton type="button" class="hs-sheet-more" @click="emit('layers')"
      >All map layers</UiButton
    >
  </section>
</template>
