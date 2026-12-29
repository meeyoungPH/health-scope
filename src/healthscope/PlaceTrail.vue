<script setup>
import UiButton from '../ui/kit/UiButton.vue';
import UiIcon from '../ui/kit/UiIcon.vue';

/** The way back up, widest first. One step alone is a plain way back. */
defineProps({
  /** `{ label, ... }`; the chosen one is handed back whole. */
  steps: { type: Array, required: true },
});
const emit = defineEmits(['go']);
</script>

<template>
  <nav v-if="steps.length" class="hs-trail" aria-label="Where you are">
    <ol>
      <li v-for="(step, index) in steps" :key="index">
        <UiIcon
          v-if="index || steps.length === 1"
          :name="index ? 'chevron_right' : 'chevron_left'"
          :size="18"
        />
        <UiButton type="button" class="hs-back" @click="emit('go', step)">{{
          step.label
        }}</UiButton>
      </li>
    </ol>
  </nav>
</template>
