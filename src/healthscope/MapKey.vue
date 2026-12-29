<script setup>
import { SOURCE_LAYERS } from './model.js';
import TopicGlyph from './TopicGlyph.vue';
import { travelNoticeFlag } from './travelNoticesFlag.js';
import {
  STATE_BOUNDARY_DATE,
  STATE_BOUNDARY_EDITION,
  STATE_BOUNDARY_RANKS,
  STATE_GUIDANCE_URL,
  STATE_LSIB_URL,
  STATE_WORLD_POLYGONS_URL,
  stateBoundariesState,
} from './stateBoundariesState.js';

/** `use`: what the map shows now, so the key names nothing else. */
defineProps({ use: { type: Object, required: true } });
const gdacs = SOURCE_LAYERS.find(({ id }) => id === 'GDACS');
const example = travelNoticeFlag(2, 3);
const flagImage = `data:image/svg+xml,${encodeURIComponent(example.image.svg)}`;
</script>

<template>
  <p
    v-if="
      !use.glyphs.length &&
      !use.boundaries &&
      !use.travel &&
      !use.layers.length &&
      !stateBoundariesState.enabled
    "
    class="hs-key-explanation"
    >Nothing is on the map yet. Turn on a layer to see what its symbols and
    colors mean.</p
  >
  <ul v-if="use.glyphs.length" class="hs-map-key hs-key-topics">
    <li v-for="glyph in use.glyphs" :key="glyph.label">
      <TopicGlyph :topic="glyph" />{{ glyph.label }}
    </li>
  </ul>
  <p v-if="use.glyphs.length" class="hs-key-explanation">
    Topic symbols label representative source points. The color identifies their
    topic.
  </p>
  <ul class="hs-map-key">
    <li v-if="use.glyphs.length"
      ><span class="hs-key-count" aria-hidden="true">3</span> Nearby map
      entries</li
    >
    <li v-if="use.boundaries && !stateBoundariesState.enabled">
      <span
        class="hs-key-line hs-key-dashed"
        :style="{ '--layer-color': gdacs.color }"
        aria-hidden="true"
      ></span>
      GDACS reference boundary
    </li>
    <template v-if="stateBoundariesState.enabled">
      <li v-for="item in STATE_BOUNDARY_RANKS" :key="item.rank">
        <span
          class="hs-key-line"
          :style="{
            '--layer-color': item.color,
            borderBlockStartStyle: item.stroke,
            borderBlockStartWidth: `${item.width}px`,
          }"
          aria-hidden="true"
        ></span>
        {{ item.label }} (Rank {{ item.rank }})
      </li>
      <li>
        <span class="hs-key-fill" aria-hidden="true"></span>
        Country and territory reference area
      </li>
      <li>
        <span class="hs-key-shoreline" aria-hidden="true"></span>
        Matching shoreline
      </li>
    </template>
  </ul>
  <p v-if="use.wahis" class="hs-key-explanation"
    >WAHIS outbreak points show source coordinates. WAHIS does not confirm that
    an open outbreak is still active. A dashed marker border indicates
    history.</p
  >
  <template v-if="stateBoundariesState.enabled">
    <p class="hs-key-explanation">
      U.S. Department of State, Office of the Geographer and Global Issues.
      <a :href="STATE_LSIB_URL" target="_blank" rel="noopener noreferrer"
        >LSIB {{ STATE_BOUNDARY_EDITION }}</a
      >
      and
      <a
        :href="STATE_WORLD_POLYGONS_URL"
        target="_blank"
        rel="noopener noreferrer"
        >World Polygons {{ STATE_BOUNDARY_EDITION }} beta</a
      >, published {{ STATE_BOUNDARY_DATE }}. The beta polygons are for
      reference. LSIB represents U.S. policy and may differ from de facto
      control.
      <a :href="STATE_GUIDANCE_URL" target="_blank" rel="noopener noreferrer"
        >Cartographic guidance</a
      >
    </p>
  </template>
  <p v-if="use.boundaries" class="hs-key-explanation">
    Boundaries show reported jurisdictions. The event location within them is
    unknown.
  </p>
  <p v-if="use.gdacs" class="hs-key-explanation">
    GDACS source points show representative locations.
  </p>
  <p v-if="use.travel" class="hs-key-travel">
    <img
      :src="flagImage"
      :width="example.size[0]"
      :height="example.size[1]"
      alt=""
    />
    <span
      >CDC destination flag. The number shows the highest visible CDC travel
      advice level at that destination. A ×3 badge shows three visible
      notices.</span
    >
  </p>
  <section v-for="layer in use.layers" :key="layer.id" class="hs-key-layer">
    <h4>
      <span
        v-if="layer.items.length === 1"
        class="hs-key-swatch"
        :style="{ background: layer.items[0].color }"
        aria-hidden="true"
      ></span
      >{{ layer.name }}
    </h4>
    <ul v-if="layer.items.length > 1" class="hs-map-key hs-key-topics">
      <li
        v-for="item in layer.items"
        :key="`${item.label} ${item.color}`"
        :title="item.title"
      >
        <span
          class="hs-key-swatch"
          :style="{ background: item.color }"
          aria-hidden="true"
        ></span
        >{{ item.label }}
      </li>
    </ul>
    <p v-if="layer.note || !layer.items.length" class="hs-key-note">{{
      layer.note || 'Select a symbol on the map to see what it is.'
    }}</p>
  </section>
</template>

<style scoped>
.hs-map-key {
  display: grid;
  gap: 0.2rem;
  padding: 0;
  margin: 0;
  list-style: none;
}

.hs-map-key li,
.hs-key-travel {
  display: flex;
  gap: 0.5rem;
  align-items: center;
}

.hs-key-line {
  width: 1.25rem;
  flex: none;
  border-block-start: 3px solid var(--layer-color);
}

.hs-key-dashed {
  border-block-start-style: dashed;
}

.hs-key-topics {
  grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr));
}

.hs-key-count {
  display: grid;
  place-items: center;
  width: 1.5rem;
  height: 1.5rem;
  border: 1px solid #f2f5f7;
  border-radius: 50%;
  background: #0c131b;
  color: #f2f5f7;
}

.hs-key-fill {
  width: 1.25rem;
  height: 0.5rem;
  flex: none;
  background: #f4f7f91a;
}

.hs-key-shoreline {
  width: 1.25rem;
  flex: none;
  border-block-start: 1px solid #a8b1b7;
}

.hs-key-explanation,
.hs-key-travel {
  margin-block-start: 0.45rem;
  color: var(--hs-muted);
}

.hs-key-layer {
  margin-block-start: 0.6rem;
}

.hs-key-layer h4 {
  display: flex;
  gap: 0.5rem;
  align-items: center;
  margin: 0 0 0.2rem;
  font-size: inherit;
  font-weight: 600;
}

/* The outline keeps pale and dark colors visible on the panel. */
.hs-key-swatch {
  width: 0.75rem;
  height: 0.75rem;
  flex: none;
  border: 1px solid #f2f5f780;
  border-radius: 50%;
}

.hs-key-note {
  margin: 0;
  color: var(--hs-muted);
}

.hs-key-travel img {
  flex: none;
  align-self: start;
}
</style>
