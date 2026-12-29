<script setup>
import { LEVELS } from './travelNoticesModel.js';

/** A CDC travel notice level, in the color of its flag on the map. */
defineProps({ level: { type: Number, required: true } });
</script>

<template>
  <span
    class="hs-level"
    :class="{ 'hs-level-dark': level === 2 || level === 3 }"
    :style="{ background: LEVELS[level].color }"
    role="img"
    :aria-label="`CDC Level ${level}`"
    >{{ level }}</span
  >
</template>
