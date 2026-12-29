<script setup>
import { ref, watch } from 'vue';
import UiButton from '../ui/kit/UiButton.vue';
import UiIcon from '../ui/kit/UiIcon.vue';
import PlaceTrail from './PlaceTrail.vue';
import ThreatRow from './ThreatRow.vue';

/** A list of threats, each a press away from its own answer. */
const props = defineProps({
  title: { type: String, required: true },
  /** What the list goes back to; the world and a view go back to nothing. */
  trail: { type: Array, default: () => [] },
  /** `{ id, label, threats, all, named }`; `all` is shown once unfolded. */
  sections: { type: Array, default: () => [] },
  empty: { type: String, default: '' },
  loading: Boolean,
  /** Sources that did not answer, as short phrases. */
  failed: { type: Array, default: () => [] },
  /** What this list cannot show, in full sentences. */
  gaps: { type: Array, default: () => [] },
  /** How many layers the reader has added to the map. */
  layersOn: { type: Number, default: 0 },
  /** How many rows show before a fold. */
  first: { type: Number, default: 3 },
  /** Whatever changes what the list is about folds it again. */
  about: { type: String, default: '' },
});
const emit = defineEmits(['open', 'go', 'layers', 'retry']);

const unfolded = ref(new Set());
watch(
  () => props.about,
  () => (unfolded.value = new Set()),
);
const total = ({ threats, all }) => (all ?? threats).length;
// Every threat at a source's highest level is shown: none is a press away.
const shown = ({ id, threats, all, named }) =>
  unfolded.value.has(id)
    ? (all ?? threats)
    : named
      ? threats
      : threats.slice(0, props.first);
function unfold(id) {
  unfolded.value = new Set([...unfolded.value, id]);
}
</script>

<template>
  <section class="hs-sheet hs-threats" aria-labelledby="hs-threats-title">
    <header class="hs-sheet-head">
      <PlaceTrail :steps="trail" @go="emit('go', $event)" />
      <h1 id="hs-threats-title" tabindex="-1">{{ title }}</h1>
      <slot></slot>
    </header>
    <div class="hs-sheet-body">
      <section
        v-for="section in sections"
        :key="section.id"
        :aria-labelledby="section.label && `hs-threats-${section.id}`"
      >
        <h2 v-if="section.label" :id="`hs-threats-${section.id}`"
          >{{ section.label
          }}<span v-if="section.all" class="hs-total">{{
            total(section)
          }}</span></h2
        >
        <ul>
          <li v-for="threat in shown(section)" :key="threat.id">
            <ThreatRow
              :threat="threat"
              :named="section.named"
              @open="emit('open', $event)"
            />
          </li>
        </ul>
        <UiButton
          v-if="shown(section).length < total(section)"
          type="button"
          class="hs-line hs-fold"
          @click="unfold(section.id)"
          >Show all {{ total(section) }}</UiButton
        >
      </section>

      <p v-if="loading" class="hs-sheet-note" role="status"
        >Reading current sources…</p
      >
      <p v-else-if="empty && !sections.length" class="hs-sheet-note">{{
        empty
      }}</p>
      <div v-if="failed.length">
        <p v-for="source in failed" :key="source" class="hs-gap"
          >Not available just now: {{ source }}.</p
        >
        <UiButton type="button" class="hs-link hs-retry" @click="emit('retry')"
          >Try again</UiButton
        >
      </div>
      <p v-for="gap in gaps" :key="gap" class="hs-sheet-note">{{ gap }}</p>
    </div>
    <UiButton type="button" class="hs-sheet-more" @click="emit('layers')"
      ><span
        >Infrastructure and map layers<span v-if="layersOn" class="hs-on-count"
          >{{ layersOn }} on</span
        ></span
      ><UiIcon name="chevron_right" :size="20"
    /></UiButton>
  </section>
</template>
