<script setup>
import { CASING, glyphColor } from './iconArt.js';
defineProps({ topic: { type: Object, required: true } });
</script>

<template>
  <svg
    class="hs-topic-glyph"
    viewBox="0 0 32 32"
    width="26"
    height="26"
    aria-hidden="true"
  >
    <circle
      cx="16"
      cy="16"
      r="14"
      :fill="topic.color"
      :stroke="CASING"
      stroke-width="1.5"
    />
    <path
      :d="topic.path"
      transform="translate(4 4)"
      fill="none"
      :stroke="glyphColor(topic)"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>
</template>

<style scoped>
.hs-topic-glyph {
  display: block;
  flex: none;
}
</style>
