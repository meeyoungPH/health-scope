<script setup>
import UiButton from '../ui/kit/UiButton.vue';
import { computed, nextTick, ref } from 'vue';
import { travelNoticesState as state } from './travelNoticesState.js';
import TopicGlyph from './TopicGlyph.vue';
import { eventGlyph } from './topics.js';
import { officialUrl } from './model.js';
import { LEVELS, travelNoticeExtent } from './travelNoticesModel.js';
const props = defineProps({ focusExtent: Function });
const emit = defineEmits(['cleared']);
const focusError = ref(null);
const visibleRows = computed(() => state.selection?.records ?? []);
const destination = computed(
  () => state.eventView?.destination || state.selection?.reference || '',
);
const mapExtents = computed(
  () =>
    new Map(
      visibleRows.value.map((record) => [
        record.id,
        travelNoticeExtent(record, destination.value),
      ]),
    ),
);
function focusNotice(record) {
  const extent = mapExtents.value.get(record.id);
  focusError.value = extent && !props.focusExtent?.(extent) ? record.id : null;
}
function clearSelection() {
  const previousId =
    visibleRows.value.length === 1 ? visibleRows.value[0].id : null;
  state.selection = null;
  emit('cleared', previousId);
}

async function chooseNotice(record) {
  state.selection = {
    ...state.selection,
    records: [record],
  };
  focusNotice(record);
  await nextTick();
  document
    .getElementById(`hs-thn-${record.id}`)
    ?.scrollIntoView({ block: 'nearest' });
}
</script>

<template>
  <section
    v-if="state.enabled && state.selection"
    class="hs-travel-notices"
    aria-label="CDC Travel Health Notices"
  >
    <h3>CDC Travel Health Notices</h3>
    <section
      v-if="state.selection"
      class="hs-travel-selected"
      tabindex="-1"
      aria-label="Selected travel notices"
      aria-live="polite"
    >
      <h4>{{ state.selection.destination }}</h4>
      <p v-if="state.selection.reference"
        >The flag represents a travel destination.</p
      >
      <UiButton type="button" @click="clearSelection"
        >Clear travel selection</UiButton
      >
      <ul v-if="visibleRows.length > 1"
        ><li v-for="record in state.selection.records" :key="record.id"
          ><UiButton type="button" @click="chooseNotice(record)"
            >Level {{ record.level }} · {{ record.title }}</UiButton
          ></li
        ></ul
      >
    </section>
    <div class="hs-travel-list">
      <details
        v-for="record in visibleRows"
        :key="record.id"
        :id="`hs-thn-${record.id}`"
        :open="state.selection?.records.some((r) => r.id === record.id)"
      >
        <summary
          @click="
            !$event.currentTarget.parentElement.open && focusNotice(record)
          "
          ><TopicGlyph :topic="eventGlyph(record)" /><span
            class="hs-travel-level"
            :style="{ '--level-color': LEVELS[record.level].color }"
            >Level {{ record.level }}</span
          >
          {{ record.title }}</summary
        >
        <p>{{ LEVELS[record.level].label }}</p>
        <p>{{ record.summary }}</p>
        <p
          ><strong>Destinations:</strong>
          {{ record.destinationLabels?.join('; ') || 'Unknown' }}</p
        >
        <p>{{ record.mappingNote }}</p>
        <UiButton
          type="button"
          :disabled="!mapExtents.get(record.id)"
          :aria-describedby="
            !mapExtents.get(record.id) ? `hs-thn-focus-${record.id}` : undefined
          "
          @click="focusNotice(record)"
          >Focus map</UiButton
        >
        <p v-if="!mapExtents.get(record.id)" :id="`hs-thn-focus-${record.id}`">
          {{
            record.references?.length
              ? 'The selected destination has no mapped reference.'
              : 'No mapped destination is available for this notice.'
          }}
        </p>
        <p v-else-if="focusError === record.id" role="status"
          >Map focus is unavailable.</p
        >
        <p v-if="record.unmapped?.length"
          >Not mapped: {{ record.unmapped.join('; ') }}</p
        >
        <p
          >Source publication/update date: {{ record.sourceDate || 'Unknown'
          }}<br />CDC page reviewed: {{ record.reviewDate || 'Unknown'
          }}<br />{{ record.status }}</p
        >
        <p v-if="state.snapshot?.stale" role="status">{{ state.status }}</p>
        <p v-if="record.status !== 'Currently listed by CDC'"
          >Removal from the listing does not establish that the health risk has
          resolved.</p
        >
        <a
          v-if="officialUrl(record.sourceUrl)"
          :href="officialUrl(record.sourceUrl)"
          target="_blank"
          rel="noopener noreferrer"
          >Read the original CDC notice and recommendations</a
        >
      </details>
    </div>
  </section>
</template>

<style scoped>
.hs-travel-notices {
  padding: 0.75rem 1rem;
  font-size: 0.8125rem;
  line-height: 1.5;
}
h3,
h4 {
  margin: 0.5rem 0;
  font-size: 0.875rem;
}
p {
  margin: 0.5rem 0;
  overflow-wrap: anywhere;
}
.hs-muted {
  color: #c7d3dc;
}
a {
  color: var(--hs-accent);
  text-decoration: underline;
  text-underline-offset: 0.15em;
}
button {
  font: inherit;
  color: inherit;
  background: #1f2b35;
  border: 1px solid #647785;
  padding: 0.4rem;
  border-radius: 0.25rem;
}
button:disabled {
  color: #c7d3dc;
  background: transparent;
}
:is(button, select, a, summary):focus-visible {
  outline: 2px solid var(--hs-accent);
  outline-offset: 2px;
}
details {
  padding: 0.65rem 0;
  border-top: 1px solid #47535e;
  scroll-margin-top: 1rem;
}
summary {
  cursor: pointer;
}
summary :deep(.hs-topic-glyph) {
  display: inline-block;
  vertical-align: middle;
  margin-inline: 0.25rem 0.45rem;
}
.hs-travel-level {
  color: #f4f7f9;
  text-decoration: underline;
  text-decoration-color: var(--level-color);
  text-decoration-thickness: 3px;
  text-underline-offset: 4px;
}
.hs-travel-selected {
  border: 1px solid #647785;
  padding: 0.5rem;
  margin: 0.75rem 0;
}
</style>
