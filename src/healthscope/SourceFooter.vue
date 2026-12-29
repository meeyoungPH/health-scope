<script setup>
import { computed } from 'vue';

/** The one next step of an answer: its source, and how current it is. */
const props = defineProps({
  url: { type: String, default: '' },
  action: { type: String, default: 'Open the source' },
  source: { type: String, required: true },
  /** "updated Dec 10", as far as the source says. */
  when: { type: String, default: '' },
  /** When HealthScope last read the source, in milliseconds. */
  checkedAt: { type: Number, default: null },
});
const said = computed(() =>
  [
    [props.source, props.when].filter(Boolean).join(', '),
    props.checkedAt &&
      `Checked ${new Date(props.checkedAt).toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })}`,
  ]
    .filter(Boolean)
    .join('. '),
);
</script>

<template>
  <footer class="hs-source">
    <a
      v-if="url"
      class="hs-primary"
      :href="url"
      target="_blank"
      rel="noopener noreferrer"
      >{{ action
      }}<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <path
          d="M10 5H5v14h14v-5M14 4h6v6M20 4l-9 9"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
        /></svg
    ></a>
    <p>{{ said }}</p>
  </footer>
</template>
