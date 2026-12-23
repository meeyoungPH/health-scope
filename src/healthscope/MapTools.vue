<script setup>
import UiButton from '../ui/kit/UiButton.vue';
import UiIcon from '../ui/kit/UiIcon.vue';
import { mapToolsState } from './mapTools.js';
</script>

<template>
  <nav v-if="mapToolsState.zoom" class="hs-map-tools" aria-label="Map tools">
    <div class="hs-zoom">
      <UiButton
        type="button"
        aria-label="Zoom in"
        title="Zoom in"
        @click="mapToolsState.zoom('in')"
        ><span class="hs-zoom-sign" aria-hidden="true">+</span></UiButton
      >
      <UiButton
        type="button"
        aria-label="Zoom out"
        title="Zoom out"
        @click="mapToolsState.zoom('out')"
        ><span class="hs-zoom-sign" aria-hidden="true">−</span></UiButton
      >
    </div>
    <UiButton
      v-if="mapToolsState.placeNames !== null"
      type="button"
      class="hs-place-names"
      :pressed="mapToolsState.placeNames"
      title="Show or hide place names and borders"
      @click="mapToolsState.togglePlaceNames()"
      ><UiIcon name="label" :size="18" />Names</UiButton
    >
  </nav>
</template>

<style scoped>
.hs-map-tools {
  position: fixed;
  z-index: 100;
  inset-block-start: calc(var(--hs-top, 0.75rem) + 3.75rem);
  inset-inline-end: var(--hs-edge, 0.75rem);
  display: grid;
  gap: 0.5rem;
  width: 4rem;
}

:global(
  body:is(.ui-clean-view, .recording-mode, .scene-playback-mode, .cockpit-mode)
    .hs-map-tools
) {
  display: none;
}

.hs-zoom {
  display: grid;
}

.hs-map-tools button {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.15rem;
  width: 100%;
  min-height: 2.75rem;
  padding: 0.25rem;
  border: 1px solid #354252;
  border-radius: 0.6rem;
  background: var(--hs-map-button, #15212de6);
  color: #f2f5f7;
  font: 600 0.6875rem / 1 var(--font-sans);
  cursor: pointer;
}

.hs-zoom button:first-child {
  border-end-start-radius: 0;
  border-end-end-radius: 0;
}

.hs-zoom button:last-child {
  border-block-start: 0;
  border-start-start-radius: 0;
  border-start-end-radius: 0;
}

.hs-map-tools button:hover {
  border-color: #66ccee;
  background: #223140;
}

.hs-map-tools button:focus-visible {
  outline: 2px solid #66ccee;
  outline-offset: 2px;
}

.hs-map-tools button[aria-pressed='true'] {
  border-color: #66ccee;
  color: #66ccee;
}

.hs-zoom-sign {
  font-size: 1.375rem;
  font-weight: 500;
}
</style>
