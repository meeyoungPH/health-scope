<script setup>
import { onMounted, onUnmounted, ref } from 'vue';

/**
 * Where the shell's own search field goes. The field stays in its place in
 * the page and is laid over this gap, so there is one search and not two. A
 * phone keeps it at the top of the screen.
 */
const slot = ref(null);
const NAMES = ['top', 'left', 'width'];
let watcher;

function place() {
  const { top, left, width } = slot.value.getBoundingClientRect();
  // Hidden with its sheet.
  if (!width) return;
  const { style, classList } = document.body;
  style.setProperty('--hs-slot-top', `${top}px`);
  style.setProperty('--hs-slot-left', `${left}px`);
  style.setProperty('--hs-slot-width', `${width}px`);
  classList.add('hs-has-slot');
}

onMounted(() => {
  place();
  if (typeof ResizeObserver !== 'function') return;
  watcher = new ResizeObserver(place);
  // A longer title above moves the gap without changing its size.
  watcher.observe(slot.value);
  watcher.observe(slot.value.parentElement);
  watcher.observe(document.body);
});
onUnmounted(() => {
  watcher?.disconnect();
  // Another sheet has its own.
  if (document.querySelector('.hs-search-slot')) return;
  document.body.classList.remove('hs-has-slot');
  for (const name of NAMES)
    document.body.style.removeProperty(`--hs-slot-${name}`);
});
</script>

<template>
  <div ref="slot" class="hs-search-slot"></div>
</template>
