<script setup>
import { ref, watch } from 'vue';
import UiButton from '../ui/kit/UiButton.vue';
import UiIcon from '../ui/kit/UiIcon.vue';
import { threatText } from './threats.js';

/** A list of threats: the sheet of every view that is not about one place. */
const props = defineProps({
  title: { type: String, required: true },
  intro: { type: String, default: '' },
  /** `{ id, label, threats, first }`; `first` rows show before a fold. */
  sections: { type: Array, default: () => [] },
  empty: { type: String, default: '' },
  loading: Boolean,
  /** Sources that did not answer, as short phrases. */
  failed: { type: Array, default: () => [] },
  /** What this view cannot show, in full sentences. */
  gaps: { type: Array, default: () => [] },
  /** How many layers the reader has added to the map. */
  layersOn: { type: Number, default: 0 },
});
const emit = defineEmits(['open', 'layers', 'retry']);

const FIRST = 6;
const unfolded = ref(new Set());
watch(
  () => props.title,
  () => (unfolded.value = new Set()),
);
const shown = ({ id, threats, first = FIRST }) =>
  unfolded.value.has(id) ? threats : threats.slice(0, first);
const hidden = (section) => section.threats.length - shown(section).length;
function unfold(id) {
  unfolded.value = new Set([...unfolded.value, id]);
}
</script>

<template>
  <section class="hs-sheet hs-threats" aria-labelledby="hs-threats-title">
    <header class="hs-sheet-head">
      <h1 id="hs-threats-title" tabindex="-1">{{ title }}</h1>
      <p v-if="intro" class="hs-sheet-intro">{{ intro }}</p>
    </header>
    <div class="hs-sheet-body">
      <slot></slot>
      <section
        v-for="section in sections"
        :key="section.id"
        :aria-labelledby="`hs-threats-${section.id}`"
      >
        <h2 :id="`hs-threats-${section.id}`">{{ section.label }}</h2>
        <ul>
          <li v-for="threat in shown(section)" :key="threat.id">
            <UiButton
              type="button"
              class="hs-line"
              :data-threat="threat.id"
              @click="emit('open', threat)"
            >
              <span class="hs-line-text"
                ><span class="hs-line-title">{{ threat.title }}</span
                ><span class="hs-line-source">{{
                  threatText(threat)
                }}</span></span
              >
              <span v-if="threat.level" class="hs-line-level">{{
                threat.level
              }}</span>
              <UiIcon v-else name="chevron_right" :size="20" />
            </UiButton>
          </li>
        </ul>
        <UiButton
          v-if="hidden(section)"
          type="button"
          class="hs-line hs-fold"
          @click="unfold(section.id)"
          >Show {{ hidden(section)
          }}{{ shown(section).length ? ' more' : '' }}</UiButton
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
          >Could not be read just now: {{ source }}.</p
        >
        <UiButton type="button" class="hs-link hs-retry" @click="emit('retry')"
          >Try again</UiButton
        >
      </div>
      <p v-for="gap in gaps" :key="gap" class="hs-sheet-note">{{ gap }}</p>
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
