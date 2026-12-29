<script setup>
import UiButton from '../ui/kit/UiButton.vue';
import { computed, watch } from 'vue';
import { linkedFeaturesState as state } from './linkedFeaturesState.js';
import { useEntityCardStore } from '../ui/stores/entityCard.js';
import { applicationPinia } from '../ui/vueRuntime.js';
import TopicGlyph from './TopicGlyph.vue';
const emit = defineEmits(['selected']);
const store = useEntityCardStore(applicationPinia());
watch([() => state.revision, () => store.card?.key], () => {
  if (state.selected || store.card) emit('selected');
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
</script>
<template>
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
        >See details</UiButton
      >
    </section>
  </Teleport>
</template>
<style scoped>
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
button:focus-visible {
  outline: 2px solid #eecc66;
  outline-offset: 2px;
}
</style>
