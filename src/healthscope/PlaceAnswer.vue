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
import LevelBadge from './LevelBadge.vue';
import PlaceTrail from './PlaceTrail.vue';
import { placeName } from './placeTrail.js';
import SearchSlot from './SearchSlot.vue';
import SourceFooter from './SourceFooter.vue';
import ThreatRow from './ThreatRow.vue';
import { threatHeading } from './threats.js';
import { aboutThreat } from './threatAnswer.js';

/**
 * One answer: a place, with what current sources say about it, or a threat,
 * with what it is first and the area around it after.
 */
const props = defineProps({
  /** Threats listed at this place, without the one that is opened. */
  threats: { type: Array, default: () => [] },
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
  /** The way back up: `{ label, ... }`, widest first. */
  trail: { type: Array, default: () => [] },
  /** The country a province is in, where more may be listed. */
  wider: { type: Object, default: null },
  sourceUrl: { type: String, default: '' },
  /** When the threat's source was last read, in milliseconds. */
  checkedAt: { type: Number, default: null },
  /** How many layers the reader has added to the map. */
  layersOn: { type: Number, default: 0 },
  facts: { type: Object, default: () => createPlaceFacts() },
});
const emit = defineEmits(['open', 'go', 'layers', 'area', 'records']);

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
const place = computed(() => ({
  name: placeName(searchedAreaState.place) || searchedAreaState.label,
}));
// The threat's own alert is the sheet's title, not another event near it.
const isThreat = ({ id, names }) =>
  id === 'warnings' &&
  Boolean(props.threat?.alerts) &&
  names.every((name) => name === props.threat.title);
const areaName = computed(() =>
  props.threat
    ? (props.areas.find(({ id }) => id === props.areaId)?.label ?? '').replace(
        / \(whole country\)$/,
        '',
      )
    : place.value.name,
);
const groups = computed(() =>
  FACT_GROUPS.map((group) => ({
    ...group,
    label:
      group.id !== 'events'
        ? group.label
        : props.threat
          ? `Also in ${areaName.value}`
          : 'Threats now',
    threats: group.id === 'events' ? props.threats : [],
    lines: (answer.value?.lines ?? []).filter(
      (line) => line.group === group.id && !isThreat(line),
    ),
  })).filter(({ lines, threats }) => lines.length || threats.length),
);
const texts = (items = []) => items.map(({ text }) => text);
const none = computed(() => [
  ...props.eventsNone,
  ...texts(answer.value?.none),
]);
const failed = computed(() => [
  ...(props.eventsFailed
    ? ['animal disease outbreaks and disaster alerts']
    : []),
  ...texts(answer.value?.failed),
]);
/** What no source reports for this kind of area, one sentence for each reason. */
const missing = computed(() => {
  const what = (reach) =>
    list(
      (answer.value?.missing ?? [])
        .filter((item) => item.reach === reach)
        .map((item) => startSmall(item.what)),
    );
  return [
    what('none') && {
      lead: `No connected source for ${areaName.value}:`,
      text: `${what('none')}.`,
    },
    what('state') && {
      lead: 'Reported for whole states only:',
      text: `${what('state')}.`,
    },
    what('county') &&
      area.value?.kind !== 'nation' && {
        lead: 'Reported by county only:',
        text: `${what('county')}. Go to a county to see them.`,
      },
    area.value?.kind === 'nation' && {
      lead: 'Reported by state or county:',
      text: 'weather, people, hospitals and water. Go to a state or county to see them.',
    },
  ].filter(Boolean);
});
/** "People aged 65" inside a sentence, but "COVID-19" and "CDC" as they are. */
const startSmall = (text) =>
  /^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text;

const waiting = computed(
  () => looking.value || answer.value?.waiting > 0 || props.eventsLoading,
);
/** Why a place has no figures of its own. */
const noFigures = computed(() => {
  if (area.value || looking.value || props.areasLoading) return '';
  if (props.areasFailed)
    return 'The areas of this threat could not be read just now. Go back and open it again.';
  if (props.threat && !props.areaId)
    return 'The source names no area that HealthScope can outline, so what is around this threat cannot be shown.';
  return /United States/.test(searchedAreaState.label)
    ? 'Weather warnings, hospitals and shelters are listed by county and state. Go to one to see them.'
    : 'No connected source reports people, infrastructure or resources for a place inside another country.';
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

const mapWord = ({ layer }) =>
  turningOn.value === layer
    ? 'Loading'
    : onMap.value.has(layer)
      ? 'On map'
      : 'Show';
const isOnMap = ({ layer }) => onMap.value.has(layer);

const about = computed(() => (props.threat ? aboutThreat(props.threat) : null));
const FIRST = 6;
const allThreats = ref(false);
const allItems = ref(new Set());
const shownItems = ({ id, items }) =>
  allItems.value.has(id) ? items : items.slice(0, FIRST);
watch([() => searchedAreaState.place, () => props.threat], () => {
  allThreats.value = false;
  allItems.value = new Set();
});
const shownThreats = (threats) =>
  allThreats.value ? threats : threats.slice(0, FIRST);
</script>

<template>
  <section class="hs-sheet hs-answer" aria-labelledby="hs-answer-title">
    <header class="hs-sheet-head">
      <PlaceTrail :steps="trail" @go="emit('go', $event)" />
      <h1 id="hs-answer-title" tabindex="-1">{{
        threat ? threatHeading(threat) : place.name
      }}</h1>
      <p v-if="about?.state" class="hs-state"
        ><LevelBadge v-if="threat.travelLevel" :level="threat.travelLevel" />{{
          about.state
        }}</p
      >
      <SearchSlot v-if="!threat" />
    </header>

    <div class="hs-sheet-body">
      <template v-if="threat">
        <section
          v-for="part in about.parts"
          :key="part.label"
          class="hs-part"
          :data-part="part.id"
        >
          <h2>{{ part.label }}</h2>
          <p v-if="part.text">{{ part.text }}</p>
          <ul v-if="part.items" class="hs-bullets">
            <li v-for="item in shownItems(part)" :key="item">{{ item }}</li>
          </ul>
          <UiButton
            v-if="part.items && shownItems(part).length < part.items.length"
            type="button"
            class="hs-link"
            @click="allItems = new Set([...allItems, part.id])"
            >Show all {{ part.items.length }}</UiButton
          >
        </section>
        <p v-if="about.gap" class="hs-gap">{{ about.gap }}</p>
        <label v-if="areaId && areas.length > 1" class="hs-around"
          ><span>Look at it in</span
          ><select :value="areaId" @change="emit('area', $event.target.value)">
            <option v-for="item in areas" :key="item.id" :value="item.id">{{
              item.label
            }}</option>
          </select></label
        >
      </template>

      <template v-if="!threat || areaId">
        <section
          v-for="group in groups"
          :key="group.id"
          :aria-labelledby="`hs-answer-${group.id}`"
        >
          <h2 :id="`hs-answer-${group.id}`">{{ group.label }}</h2>
          <ul>
            <li v-for="item in shownThreats(group.threats)" :key="item.id">
              <ThreatRow :threat="item" named @open="emit('open', $event)" />
            </li>
            <li v-if="shownThreats(group.threats).length < group.threats.length"
              ><UiButton
                type="button"
                class="hs-line hs-fold"
                @click="allThreats = true"
                >Show all {{ group.threats.length }}</UiButton
              ></li
            >
            <li v-for="line in group.lines" :key="line.id">
              <component
                :is="line.layer ? UiButton : 'div'"
                :type="line.layer ? 'button' : undefined"
                class="hs-line"
                :data-line="line.id"
                :pressed="line.layer ? isOnMap(line) : undefined"
                @click="line.layer && showOnMap(line)"
              >
                <span class="hs-line-text"
                  ><span class="hs-line-title">{{ line.title }}</span
                  ><span class="hs-line-source">{{
                    sourceText(line, now)
                  }}</span></span
                >
                <span v-if="line.layer" class="hs-line-act">{{
                  mapWord(line)
                }}</span>
              </component>
            </li>
          </ul>
        </section>

        <div class="hs-notes">
          <p v-if="area?.around"
            >Figures are for {{ area.name }}, which contains this place.</p
          >
          <p v-if="none.length">None listed: {{ list(none) }}.</p>
          <p v-if="failed.length"
            ><strong>Not available just now:</strong> {{ list(failed) }}.
            <UiButton type="button" class="hs-link hs-retry" @click="read()"
              >Try again</UiButton
            ></p
          >
          <p v-for="item in missing" :key="item.lead"
            ><strong>{{ item.lead }}</strong> {{ item.text }}</p
          >
          <p v-for="gap in texts(answer?.gaps)" :key="gap">{{ gap }}</p>
        </div>
      </template>

      <p v-if="noFigures" class="hs-gap">{{ noFigures }}</p>
      <UiButton
        v-if="wider && !threat"
        type="button"
        class="hs-line hs-fold"
        @click="emit('go', wider)"
        >See all of {{ wider.label }}</UiButton
      >
      <p v-if="waiting || areasLoading" class="hs-sheet-note" role="status"
        >Reading current sources…</p
      >
      <p v-if="layerError" class="hs-sheet-note" role="alert"
        >That could not be shown on the map. Try again.</p
      >
      <template v-if="threat">
        <UiButton
          v-if="about.records"
          type="button"
          class="hs-line hs-fold"
          @click="emit('records')"
          >{{
            threat.records.length > 1
              ? `See all ${threat.records.length} source records`
              : 'See the full source record'
          }}</UiButton
        >
        <UiButton type="button" class="hs-line hs-fold" @click="emit('layers')"
          >Infrastructure and map layers</UiButton
        >
      </template>
    </div>

    <SourceFooter
      v-if="threat"
      :url="sourceUrl"
      :action="about.action"
      :source="threat.source"
      :when="threat.when"
      :checked-at="checkedAt"
    />
    <UiButton v-else type="button" class="hs-sheet-more" @click="emit('layers')"
      ><span
        >Infrastructure and map layers<span v-if="layersOn" class="hs-on-count"
          >{{ layersOn }} on</span
        ></span
      ><UiIcon name="chevron_right" :size="20"
    /></UiButton>
  </section>
</template>
