<script setup>
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue';
import UiButton from '../ui/kit/UiButton.vue';
import UiIcon from '../ui/kit/UiIcon.vue';
import { mapLayerPanelOutlet } from '../ui/mapLayerPanelOutlet.js';
import { useOmnibarStore } from '../ui/stores/omnibar.js';
import { applicationPinia } from '../ui/vueRuntime.js';
import {
  createPlaceFacts,
  FACT_GROUPS,
  factsArea,
  sourceText,
} from './placeFacts.js';
import { searchedAreaState } from './searchedAreaState.js';
import { threatText } from './threats.js';

/**
 * What current sources say about one place, in five parts: the searched place,
 * or the area around an opened threat.
 */
const props = defineProps({
  /** Lines from the event list: `{ id, title, detail, source, at, scope }`. */
  eventLines: { type: Array, default: () => [] },
  /** What the event list holds nothing of for this place, as short phrases. */
  eventsNone: { type: Array, default: () => [] },
  eventsLoading: Boolean,
  eventsFailed: Boolean,
  /** The threat this place is looked at for, or null for a searched place. */
  threat: { type: Object, default: null },
  /** The areas the threat's source puts it in: `{ id, label }`. */
  areas: { type: Array, default: () => [] },
  areaId: { type: String, default: '' },
  areasLoading: Boolean,
  areasFailed: Boolean,
  backLabel: { type: String, default: '' },
  sourceUrl: { type: String, default: '' },
  /** How many layers the reader has added to the map. */
  layersOn: { type: Number, default: 0 },
  facts: { type: Object, default: () => createPlaceFacts() },
});
const emit = defineEmits(['events', 'layers', 'back', 'area', 'records']);

const REFRESH_MS = 5 * 60_000;
const omnibar = useOmnibarStore(applicationPinia());
const answer = shallowRef(null);
const area = shallowRef(null);
const looking = ref(true);
const now = ref(Date.now());
const layerError = ref(false);
/** The layer this sheet turned on, which the next line replaces. */
const shown = ref('');
const turningOn = ref('');
let reading = null;

async function read({ quiet = false } = {}) {
  reading?.abort();
  const current = (reading = new AbortController());
  const { signal } = current;
  const place = props.threat && !props.areaId ? null : searchedAreaState.place;
  if (!quiet) {
    answer.value = null;
    area.value = null;
    looking.value = true;
    layerError.value = false;
  }
  let found = null;
  try {
    found = await factsArea(place);
  } catch {
    // Without the county outlines only the event lines are left.
  }
  if (signal.aborted) return;
  area.value = found;
  looking.value = false;
  // A place without an outline of its own shows the county it is read for.
  searchedAreaState.countedArea = found?.around ? found : null;
  now.value = Date.now();
  if (!found) return;
  await props.facts.read(found, {
    signal,
    publish(next) {
      // A refresh swaps the lines at the end, so none jump while it is read.
      if (quiet && next.waiting) return;
      now.value = Date.now();
      answer.value = next;
    },
  });
}
watch(
  [() => searchedAreaState.place, () => props.threat, () => props.areaId],
  () => read(),
  { immediate: true },
);
const refresh = setInterval(() => {
  if (searchedAreaState.place && !document.hidden) read({ quiet: true });
}, REFRESH_MS);
const tick = setInterval(() => (now.value = Date.now()), 60_000);
onUnmounted(() => {
  reading?.abort();
  clearInterval(refresh);
  clearInterval(tick);
  searchedAreaState.countedArea = null;
});

const onMap = computed(
  () => new Set(mapLayerPanelOutlet.layerKeys.map(({ id }) => id)),
);
const place = computed(() => {
  const { place: found, label } = searchedAreaState;
  const name = found?.name || label;
  return {
    name,
    inside: label.startsWith(`${name}, `) ? label.slice(name.length + 2) : '',
  };
});
// The threat's own alert is the sheet's title, not another event near it.
const isThreat = ({ id, names }) =>
  id === 'warnings' &&
  Boolean(props.threat?.alerts) &&
  names.every((name) => name === props.threat.title);
const inEvents = (texts) => texts.map((text) => ({ group: 'events', text }));
const groups = computed(() => {
  const parts = {
    lines: [
      ...props.eventLines.map((line) => ({ ...line, group: 'events' })),
      ...(answer.value?.lines ?? []).filter((line) => !isThreat(line)),
    ],
    none: [...inEvents(props.eventsNone), ...(answer.value?.none ?? [])],
    gaps: answer.value?.gaps ?? [],
    failed: [
      ...inEvents(
        props.eventsFailed
          ? ['animal disease outbreaks and disaster alerts']
          : [],
      ),
      ...(answer.value?.failed ?? []),
    ],
  };
  return FACT_GROUPS.map((group) => {
    const own = (items) => items.filter((item) => item.group === group.id);
    const text = (items) => own(items).map((item) => item.text);
    return {
      ...group,
      label:
        group.id === 'events' && props.threat ? 'Other events' : group.label,
      lines: own(parts.lines),
      none: text(parts.none),
      gaps: text(parts.gaps),
      failed: text(parts.failed),
    };
  }).filter(
    ({ lines, none, gaps, failed }) =>
      lines.length || none.length || gaps.length || failed.length,
  );
});
const waiting = computed(
  () => looking.value || answer.value?.waiting > 0 || props.eventsLoading,
);
const failedAny = computed(() =>
  groups.value.some(({ failed }) => failed.length),
);
/** Why a place has no figures of its own. */
const noFigures = computed(() => {
  if (area.value || looking.value || props.areasLoading) return '';
  if (props.areasFailed)
    return 'The areas of this threat could not be read just now. Go back and open it again.';
  if (props.threat && !props.areaId)
    return 'The source names no area that HealthScope can outline, so what is around this threat cannot be shown.';
  return /United States/.test(searchedAreaState.label)
    ? 'Weather warnings, hospitals and shelters are listed by county and state. Search one to see them.'
    : 'Search the whole country to see what HealthScope has there. Hospitals and shelters cover US counties and states only.';
});

const list = (items) =>
  items.length > 1
    ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`
    : (items[0] ?? '');

async function setLayer(id, on) {
  const result = await omnibar.controls?.setLayer(id, on);
  if (result === false) throw new Error('layer refused');
}

/** Show a line on the map in place of the last one, or take it off. */
async function showOnMap({ layer }) {
  if (turningOn.value) return;
  layerError.value = false;
  const on = onMap.value.has(layer);
  turningOn.value = layer;
  try {
    if (
      !on &&
      shown.value &&
      shown.value !== layer &&
      onMap.value.has(shown.value)
    )
      await setLayer(shown.value, false);
    await setLayer(layer, !on);
    shown.value = on ? '' : layer;
  } catch {
    layerError.value = true;
  } finally {
    turningOn.value = '';
  }
}

function act(line) {
  if (line.layer) showOnMap(line);
  else if (line.scope) emit('events', line);
}

const mapWord = ({ layer }) =>
  turningOn.value === layer
    ? 'Loading'
    : onMap.value.has(layer)
      ? 'On map'
      : 'Show';
const isOnMap = ({ layer }) => onMap.value.has(layer);
</script>

<template>
  <section class="hs-sheet hs-answer" aria-labelledby="hs-answer-title">
    <header class="hs-sheet-head">
      <UiButton
        v-if="threat"
        type="button"
        class="hs-back"
        @click="emit('back')"
        ><UiIcon name="chevron_left" :size="18" />{{ backLabel }}</UiButton
      >
      <h1 id="hs-answer-title" tabindex="-1">{{
        threat ? threat.title : place.name
      }}</h1>
      <template v-if="threat">
        <p class="hs-sheet-intro"
          ><strong v-if="threat.level">{{ threat.level }}. </strong
          >{{ threatText(threat) }}.</p
        >
        <p class="hs-sheet-links">
          <UiButton
            v-if="threat.records.length"
            type="button"
            class="hs-link"
            @click="emit('records')"
            >{{
              threat.records.length > 1
                ? `See all ${threat.records.length} records`
                : 'See the full record'
            }}</UiButton
          >
          <a
            v-if="sourceUrl"
            :href="sourceUrl"
            target="_blank"
            rel="noopener noreferrer"
            >Open at the source</a
          >
        </p>
      </template>
      <p v-else-if="place.inside" class="hs-sheet-intro">{{ place.inside }}</p>
    </header>

    <div class="hs-sheet-body">
      <div v-if="threat && areaId" class="hs-around">
        <h2>Around it</h2>
        <label v-if="areas.length > 1"
          ><span class="hs-sr">Area to look at</span
          ><select :value="areaId" @change="emit('area', $event.target.value)">
            <option v-for="item in areas" :key="item.id" :value="item.id">{{
              item.label
            }}</option>
          </select></label
        >
        <p v-else>{{ areas[0]?.label }}</p>
      </div>
      <p v-if="area?.around" class="hs-sheet-note"
        >Figures are for {{ area.name }}, which contains this place.</p
      >
      <template v-if="!threat || areaId">
        <section
          v-for="group in groups"
          :key="group.id"
          :aria-labelledby="`hs-answer-${group.id}`"
        >
          <h2 :id="`hs-answer-${group.id}`">{{ group.label }}</h2>
          <ul v-if="group.lines.length">
            <li v-for="line in group.lines" :key="line.id">
              <component
                :is="line.layer || line.scope ? UiButton : 'div'"
                :type="line.layer || line.scope ? 'button' : undefined"
                class="hs-line"
                :data-line="line.id"
                :pressed="line.layer ? isOnMap(line) : undefined"
                @click="act(line)"
              >
                <span class="hs-line-text"
                  ><span class="hs-line-title">{{ line.title }}</span
                  ><span class="hs-line-source">{{
                    sourceText(line, now)
                  }}</span></span
                >
                <span v-if="line.layer || line.scope" class="hs-line-act">{{
                  line.layer ? mapWord(line) : 'See list'
                }}</span>
              </component>
            </li>
          </ul>
          <p v-if="group.none.length" class="hs-sheet-note"
            >None listed: {{ list(group.none) }}.</p
          >
          <p v-if="group.failed.length" class="hs-gap"
            >Could not be read just now: {{ list(group.failed) }}.</p
          >
          <p v-for="gap in group.gaps" :key="gap" class="hs-gap">{{ gap }}</p>
        </section>
      </template>

      <p v-if="noFigures" class="hs-gap">{{ noFigures }}</p>
      <UiButton
        v-if="failedAny"
        type="button"
        class="hs-link hs-retry"
        @click="read()"
        >Try the missing sources again</UiButton
      >
      <p v-if="waiting || areasLoading" class="hs-sheet-note" role="status"
        >Reading current sources…</p
      >
      <p v-if="layerError" class="hs-sheet-note" role="alert"
        >That could not be shown on the map. Try again.</p
      >
    </div>

    <UiButton type="button" class="hs-sheet-more" @click="emit('layers')"
      >Infrastructure and other map layers<span
        v-if="layersOn"
        class="hs-on-count"
        >{{ layersOn }} on</span
      ></UiButton
    >
  </section>
</template>
