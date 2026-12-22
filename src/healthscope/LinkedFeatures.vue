<script setup>
import UiButton from '../ui/kit/UiButton.vue';
import { computed, ref, watch, nextTick } from 'vue';
import { linkedFeaturesState as state } from './linkedFeaturesState.js';
import { useEntityCardStore } from '../ui/stores/entityCard.js';
import { applicationPinia } from '../ui/vueRuntime.js';
import EntityCard from '../ui/views/panels/EntityCard.vue';
import TopicGlyph from './TopicGlyph.vue';
const props = defineProps({ focusExtent: Function });
const emit = defineEmits(['selected', 'cleared']);
const store = useEntityCardStore(applicationPinia());
const panel = ref(null);
watch([() => state.revision, () => store.card?.key], async () => {
  if (!state.selected && !store.card) return;
  emit('selected');
  await nextTick();
  panel.value?.scrollIntoView({ block: 'nearest' });
  panel.value?.focus({ preventScroll: true });
});
const safeUrl = computed(() => {
  try {
    const url = new URL(state.selected?.url);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
});
const position = computed(() => {
  const { descriptor, x, y } = state.hover ?? {};
  const left = `${Math.max(8, Math.min(x + 12, innerWidth - 292))}px`;
  if (!descriptor?.previewFacts?.length)
    return {
      left,
      top: `${Math.max(8, Math.min(y + 12, innerHeight - 190))}px`,
    };
  const below = innerHeight - y;
  const showAbove = below < Math.min(300, y);
  return {
    left,
    ...(showAbove ? { bottom: `${below + 12}px` } : { top: `${y + 12}px` }),
    maxHeight: `${Math.min(300, (showAbove ? y : below) - 20)}px`,
  };
});
function dismissHover(event) {
  if (!event.currentTarget.contains(document.activeElement)) state.hover = null;
}
function focusSelected() {
  const feature = state.selected;
  if (!feature || feature.isCurrent?.() === false) return;
  const extent = feature.getExtent ? feature.getExtent() : feature.extent;
  if (extent) props.focusExtent?.(extent);
}

function clearDescription() {
  state.selected = null;
  emit('cleared');
}
</script>
<template>
  <section
    v-if="state.selected || store.card"
    ref="panel"
    tabindex="-1"
    class="hs-linked-description"
    aria-label="Selected map feature"
  >
    <template v-if="state.selected">
      <h3
        ><UiButton
          v-if="state.selected.extent"
          type="button"
          @click="focusSelected"
          >{{ state.selected.title }}</UiButton
        ><template v-else>{{ state.selected.title }}</template></h3
      >
      <p>{{ state.selected.source }}</p>
      <p v-if="state.selected.description">{{ state.selected.description }}</p>
      <dl
        ><template
          v-for="(fact, index) in state.selected.facts ?? []"
          :key="index"
          ><dt>{{ fact.label }}</dt
          ><dd>{{ fact.value ?? 'Unknown' }}</dd></template
        ></dl
      >
      <p v-if="!state.selected.extent"
        >Map zoom unavailable: no source location extent is available.</p
      >
      <a
        v-if="safeUrl"
        :href="safeUrl"
        target="_blank"
        rel="noopener noreferrer"
        >Original source</a
      >
      <UiButton type="button" @click="clearDescription"
        >Close description</UiButton
      >
      <UiButton
        v-if="state.selected.sourceAction"
        type="button"
        @click="state.selected.sourceAction()"
        >Open original source</UiButton
      >
    </template>
    <template v-else>
      <EntityCard interactive-title />
    </template>
  </section>
  <Teleport to="body">
    <section
      v-if="state.hover"
      class="hs-feature-popover"
      :style="position"
      aria-label="Map feature preview"
      @mouseleave="dismissHover"
      @keydown.esc.stop="state.hover = null"
    >
      <strong class="hs-feature-title">
        <TopicGlyph
          v-if="state.hover.descriptor.glyph"
          :topic="state.hover.descriptor.glyph"
        />
        {{ state.hover.descriptor.title }}
      </strong>
      <span>{{ state.hover.descriptor.source }}</span>
      <span v-if="state.hover.descriptor.description">{{
        state.hover.descriptor.description
      }}</span>
      <dl
        v-if="state.hover.descriptor.previewFacts?.length"
        class="hs-feature-facts"
      >
        <template
          v-for="fact in state.hover.descriptor.previewFacts"
          :key="fact.label"
        >
          <dt>{{ fact.label }}</dt>
          <dd>{{ fact.value }}</dd>
        </template>
      </dl>
      <UiButton type="button" @click="state.open?.(state.hover.descriptor)"
        >Open description in left pane</UiButton
      >
    </section>
  </Teleport>
</template>
<style scoped>
.hs-linked-description {
  margin: 0.75rem 0;
  padding: 0.75rem;
  border: 1px solid #647785;
  border-radius: 0.3rem;
  overflow-wrap: anywhere;
}
.hs-linked-description h3 {
  font-size: 1rem;
  margin: 0 0 0.5rem;
}
.hs-linked-description :is(h3, :deep(.entity-card__title)) :deep(button),
.hs-linked-description h3 button {
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  letter-spacing: inherit;
  text-align: start;
  cursor: pointer;
}
.hs-linked-description dl {
  font-size: 0.8125rem;
}
.hs-linked-description dd {
  margin: 0 0 0.5rem;
}
.hs-feature-popover {
  position: fixed;
  z-index: 170;
  display: grid;
  gap: 0.35rem;
  width: 280px;
  padding: 0.75rem;
  background: #15212d;
  color: #f2f5f7;
  border: 1px solid #647785;
  border-radius: 0.3rem;
  font: 13px/1.4 sans-serif;
  box-sizing: border-box;
  overflow-wrap: anywhere;
  max-height: min(180px, calc(100vh - 16px));
  overflow: auto;
  max-width: calc(100vw - 16px);
}
.hs-feature-title {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.hs-feature-facts {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
  gap: 0.25rem 0.5rem;
  margin: 0;
}
.hs-feature-facts dt {
  color: #b8c9d6;
}
.hs-feature-facts dd {
  margin: 0;
}
button {
  font: inherit;
  color: #f4f7f9;
  background: #1f2b35;
  border: 1px solid #647785;
  border-radius: 0.25rem;
  padding: 0.45rem;
  cursor: pointer;
  text-align: left;
}
a {
  color: #88ccee;
}
button:focus-visible,
a:focus-visible {
  outline: 2px solid #eecc66;
  outline-offset: 2px;
}
</style>
