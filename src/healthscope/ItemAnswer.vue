<script setup>
import { computed, nextTick, ref, watch } from 'vue';
import UiButton from '../ui/kit/UiButton.vue';
import { useEntityCardStore } from '../ui/stores/entityCard.js';
import EntityCard from '../ui/views/panels/EntityCard.vue';
import { applicationPinia } from '../ui/vueRuntime.js';
import FraRailDetails from './FraRailDetails.vue';
import { fraRailState } from './fraRailState.js';
import { aboutEntity, aboutFeature, alertsAt } from './itemAnswer.js';
import { plainLayerName } from './layerNames.js';
import { linkedFeaturesState } from './linkedFeaturesState.js';
import PlaceTrail from './PlaceTrail.vue';
import { ALERTS_LAYER } from './severeAlerts.js';
import SourceFooter from './SourceFooter.vue';
import { TRAVEL_ID } from './travelNoticesModel.js';

/** One answer for one symbol: an airport, a hospital, a line of rail. */
const props = defineProps({
  trail: { type: Array, default: () => [] },
  /** Weather alerts in force, or null when they were not read. */
  alerts: { type: Array, default: null },
  focusExtent: { type: Function, default: null },
});
const emit = defineEmits(['go', 'closed']);

const NEAR_KM = 10;
const store = useEntityCardStore(applicationPinia());
const card = computed(() => store.card);
const feature = computed(() => linkedFeaturesState.selected);
const rail = computed(
  () => !feature.value && !card.value && fraRailState.selection,
);
/** What moves, and cameras, keep the card made for following them. */
const live = computed(
  () =>
    !feature.value &&
    card.value &&
    (card.value.moving || card.value.layerId === 'cctv'),
);
const about = computed(() =>
  feature.value
    ? aboutFeature(feature.value)
    : card.value && !live.value
      ? aboutEntity(card.value, store.sourceOf(card.value))
      : null,
);
const layerName = computed(() =>
  card.value
    ? (plainLayerName(card.value.layerId) ?? card.value.layerName)
    : '',
);
const near = computed(() => {
  const at = card.value;
  // The list ages with the card, which is read again every few seconds.
  void store.tick;
  if (!about.value || !Number.isFinite(at?.lat) || !Number.isFinite(at?.lon))
    return null;
  const { other } = store.nearbyGroups(at.lat, at.lon, {
    radiusKm: NEAR_KM,
    limit: 6,
    excludeKey: at.key,
    // An alert covers an area; its middle says nothing about this point.
    excludeLayers: [ALERTS_LAYER, TRAVEL_ID],
  });
  return {
    alerts: props.alerts ? alertsAt(props.alerts, at.lat, at.lon) : [],
    items: other,
  };
});
const kilometres = (km) => (km < 1 ? 'Less than 1 km' : `${Math.round(km)} km`);

function showOnMap() {
  const picked = feature.value;
  const extent = picked?.getExtent ? picked.getExtent() : picked?.extent;
  if (extent) props.focusExtent?.(extent);
  else store.flyTo();
}

const root = ref(null);
watch(
  [() => card.value?.key, feature, () => fraRailState.selection?.feature?.id],
  async () => {
    await nextTick();
    const body = root.value?.querySelector('.hs-sheet-body');
    if (body) body.scrollTop = 0;
    root.value
      ?.querySelector('#hs-item-title, .hs-fra-selected, .entity-card')
      ?.focus({ preventScroll: true });
  },
  { immediate: true },
);
</script>

<template>
  <section ref="root" class="hs-sheet hs-item" aria-label="Selected on the map">
    <header class="hs-sheet-head">
      <PlaceTrail :steps="trail" @go="emit('go', $event)" />
      <template v-if="about">
        <h1 id="hs-item-title" tabindex="-1">{{ about.title }}</h1>
        <p v-if="about.state || layerName" class="hs-state">{{
          about.state || layerName
        }}</p>
      </template>
    </header>
    <div class="hs-sheet-body">
      <template v-if="about">
        <section v-if="about.figures.length" class="hs-part">
          <h2 v-if="about.figuresLabel">{{ about.figuresLabel }}</h2>
          <dl class="hs-figures">
            <div v-for="figure in about.figures" :key="figure.label">
              <dt>{{ figure.label }}</dt>
              <dd>{{ figure.number }}</dd>
            </div>
          </dl>
        </section>
        <section v-if="about.text" class="hs-part"
          ><p>{{ about.text }}</p></section
        >
        <dl v-if="about.facts.length" class="hs-facts">
          <div v-for="(fact, index) in about.facts" :key="index">
            <dt>{{ fact.label }}</dt>
            <dd>{{ fact.value }}</dd>
          </div>
        </dl>
        <section
          v-if="near && (near.alerts.length || near.items.length)"
          aria-labelledby="hs-item-near"
        >
          <h2 id="hs-item-near">Within {{ NEAR_KM }} km, on layers now on</h2>
          <ul>
            <li v-for="name in near.alerts" :key="name">
              <div class="hs-line"
                ><span class="hs-line-text"
                  ><span class="hs-line-title">{{ name }}</span
                  ><span class="hs-line-source"
                    >In force here. National Weather Service</span
                  ></span
                ></div
              >
            </li>
            <li v-for="item in near.items" :key="item.key">
              <UiButton
                type="button"
                class="hs-line"
                @click="store.select(item.identity, { fly: true })"
                ><span class="hs-line-text"
                  ><span class="hs-line-title">{{ item.title }}</span
                  ><span class="hs-line-source"
                    >{{ plainLayerName(item.layerId) ?? item.layerName }}.
                    {{ kilometres(item.distanceKm) }}</span
                  ></span
                ></UiButton
              >
            </li>
          </ul>
        </section>
        <p v-if="about.links.length" class="hs-sheet-links hs-part">
          <a
            v-for="link in about.links"
            :key="link.href"
            :href="link.href"
            target="_blank"
            rel="noopener noreferrer"
            >{{ link.label }}</a
          >
        </p>
        <UiButton
          v-if="feature?.sourceAction"
          type="button"
          class="hs-line hs-fold"
          @click="feature.sourceAction()"
          >Open original source</UiButton
        >
        <UiButton
          v-if="feature ? feature.extent : Number.isFinite(card?.lat)"
          type="button"
          class="hs-line hs-fold"
          @click="showOnMap"
          >Show on the map</UiButton
        >
      </template>
      <EntityCard v-else-if="live" interactive-title />
      <FraRailDetails
        v-else-if="rail"
        :focus-extent="focusExtent"
        selection-only
        @cleared="emit('closed')"
      />
    </div>
    <SourceFooter
      v-if="about"
      :url="about.url"
      :source="about.source"
      :when="about.when"
    />
  </section>
</template>
