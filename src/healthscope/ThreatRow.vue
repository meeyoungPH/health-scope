<script setup>
import UiButton from '../ui/kit/UiButton.vue';
import LevelBadge from './LevelBadge.vue';
import { rowText } from './threats.js';

/** One threat in a list; pressing it opens its answer. */
defineProps({
  threat: { type: Object, required: true },
  /** Whether the row names its source, where its heading does not. */
  named: Boolean,
});
const emit = defineEmits(['open']);
</script>

<template>
  <UiButton
    type="button"
    class="hs-line"
    :data-threat="threat.id"
    @click="emit('open', threat)"
  >
    <LevelBadge v-if="threat.travelLevel" :level="threat.travelLevel" />
    <span class="hs-line-text"
      ><span class="hs-line-title">{{ threat.title }}</span
      ><span class="hs-line-source">{{ rowText(threat, named) }}</span></span
    >
    <span v-if="threat.level && !threat.travelLevel" class="hs-line-level">{{
      threat.level
    }}</span>
  </UiButton>
</template>
