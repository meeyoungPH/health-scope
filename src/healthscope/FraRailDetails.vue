<script setup>
import UiButton from '../ui/kit/UiButton.vue';
import { computed } from 'vue';
import { geometryExtent } from './linkedFeaturesState.js';
const props = defineProps({ focusExtent: Function, selectionOnly: Boolean });
const emit = defineEmits(['cleared']);
function zoom(feature) {
  props.focusExtent?.(geometryExtent(feature?.paths));
}
import {
  FRA_LAYERS,
  FRA_LIMITATIONS,
  fraRailState as state,
  railFeatureName,
} from './fraRailState.js';
const enabled = computed(() =>
  FRA_LAYERS.filter((layer) => state[layer.kind].enabled),
);
const selection = computed(() => state.selection);
const displayTime = (value) =>
  value
    ? new Date(value).toISOString().replace('T', ' ').replace('.000Z', ' UTC')
    : 'Unknown';
function choose(kind, id) {
  const snapshot = state[kind].snapshot;
  const feature = snapshot?.features.find((row) => row.id === id);
  state.selection = feature
    ? {
        kind,
        name: FRA_LAYERS.find((row) => row.kind === kind).name,
        feature,
        snapshot,
      }
    : null;
  if (feature) zoom(feature);
}
function clearSelection() {
  state.selection = null;
  emit('cleared');
}
</script>

<template>
  <div
    v-if="enabled.length"
    class="hs-fra-reference"
    :class="{ 'hs-fra-detail-only': selectionOnly }"
  >
    <template v-if="!selectionOnly">
      <h3>FRA rail infrastructure</h3>
      <p class="hs-muted">{{ FRA_LIMITATIONS }}</p>
      <section
        v-for="layer in enabled"
        :key="layer.id"
        :aria-label="layer.name"
      >
        <h4>{{ layer.name }}</h4>
        <p role="status">{{ state[layer.kind].status }}</p>
        <template v-if="state[layer.kind].snapshot">
          <p>
            Source date: {{ state[layer.kind].snapshot.sourceDate || 'Unknown'
            }}<br />
            Retrieved: {{ displayTime(state[layer.kind].snapshot.retrievedAt) }}
          </p>
          <a
            :href="state[layer.kind].snapshot.sourceUrl"
            target="_blank"
            rel="noopener noreferrer"
            >Official FRA/BTS source</a
          >
          <label
            v-if="state[layer.kind].snapshot.features.length"
            :for="`hs-${layer.id}-feature`"
            >Inspect a mapped feature
            <select
              :id="`hs-${layer.id}-feature`"
              :value="
                selection?.kind === layer.kind ? selection.feature.id : ''
              "
              @change="choose(layer.kind, $event.target.value)"
            >
              <option value="">Choose a feature, or click its map line</option>
              <option
                v-for="feature in state[layer.kind].snapshot.features"
                :key="feature.id"
                :value="feature.id"
              >
                {{ railFeatureName(feature, layer.kind) }} · {{ feature.id }}
              </option>
            </select>
          </label>
        </template>
      </section>
    </template>
    <section
      v-if="selection"
      class="hs-fra-selected"
      tabindex="-1"
      aria-label="Selected rail feature"
      aria-live="polite"
    >
      <div class="hs-detail-header">
        <h3
          ><UiButton type="button" @click="zoom(selection.feature)">{{
            railFeatureName(selection.feature, selection.kind)
          }}</UiButton></h3
        >
        <UiButton type="button" class="hs-action" @click="clearSelection">
          Clear rail selection
        </UiButton>
      </div>
      <dl>
        <dt>Layer</dt>
        <dd>{{ selection.name }}</dd>
        <dt>Source feature ID</dt>
        <dd>
          {{ selection.feature.properties.FRAARCID ?? selection.feature.id }}
        </dd>
        <dt>Railroad responsibility / owner code</dt>
        <dd>
          {{
            selection.feature.properties.RROWNER1_NAME ||
            selection.feature.properties.RROWNER1 ||
            'Unknown'
          }}
        </dd>
        <dt>State / county FIPS</dt>
        <dd>{{ selection.feature.properties.STCNTYFIPS || 'Unknown' }}</dd>
        <dt>Source network code</dt>
        <dd>{{ selection.feature.properties.NET || 'Unknown' }}</dd>
        <dt>Source date</dt>
        <dd>{{ selection.snapshot.sourceDate || 'Unknown' }}</dd>
        <dt>Service data edited</dt>
        <dd>{{ displayTime(selection.snapshot.serviceEditedAt) }}</dd>
      </dl>
      <template v-if="selectionOnly">
        <p>Retrieved: {{ displayTime(selection.snapshot.retrievedAt) }}</p>
        <a
          :href="selection.snapshot.sourceUrl"
          target="_blank"
          rel="noopener noreferrer"
          >Official FRA/BTS source</a
        >
        <p class="hs-muted">{{ FRA_LIMITATIONS }}</p>
      </template>
      <p class="hs-muted">
        Source codes are preserved without inferring current operating status or
        cargo. Railroad responsibility may indicate ownership, maintenance, or
        operational control.
      </p>
    </section>
  </div>
</template>

<style scoped>
.hs-fra-reference {
  border-top: 1px solid #47535e;
  margin-top: 1rem;
  padding-top: 0.75rem;
  font-size: 0.8125rem;
  line-height: 1.5;
}
.hs-fra-detail-only {
  border: 0;
  margin: 0;
  padding: 0.75rem 1rem;
}
section + section {
  margin-top: 1rem;
}
h3,
h4 {
  margin: 0.5rem 0;
  font-size: 0.875rem;
}
p {
  margin: 0.5rem 0;
  overflow-wrap: anywhere;
}
label {
  display: grid;
  gap: 0.375rem;
  margin-top: 0.75rem;
}
select {
  width: 100%;
  min-width: 0;
  padding: 0.5rem;
  border: 1px solid #647785;
  border-radius: 0.25rem;
  background: #101820;
  color: #f4f7f9;
  font: inherit;
}
a {
  color: #88ccee;
  text-decoration: underline;
  text-underline-offset: 0.15em;
}
button {
  font: inherit;
  color: inherit;
  background: #1f2b35;
  border: 1px solid #647785;
  padding: 0.4rem;
  border-radius: 0.25rem;
}
:is(button, select, a):focus-visible {
  outline: 2px solid #eecc66;
  outline-offset: 2px;
}
.hs-detail-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}
dl {
  margin: 0.5rem 0;
}
dt {
  color: #c7d3dc;
  margin-top: 0.5rem;
}
dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.hs-muted {
  color: #c7d3dc;
}
</style>
