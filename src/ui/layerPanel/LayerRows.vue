<script setup>
import RailChips from '../rail/RailChips.vue';
import RailRowList from '../rail/RailRowList.vue';
import RowRange from './RowRange.vue';
import RowSlider from './RowSlider.vue';
import RowSwitch from './RowSwitch.vue';
import RowText from './RowText.vue';
import UiButton from '../kit/UiButton.vue';
import { vClassToggle } from '../rail/classToggle.js';
import { chooseGroup, mapLayerPanelOutlet } from '../mapLayerPanelOutlet.js';

// The data layer rows under their group headings. LayerPanel presents every
// value; clicks reach it with the layer id, and it re-reads the live
// descriptor before acting.
defineProps({
  items: { type: Array, required: true },
  onToggle: { type: Function, default: () => {} },
  onChip: { type: Function, default: () => {} },
  onListItem: { type: Function, default: () => {} },
  onSlider: { type: Function, default: () => {} },
  onRange: { type: Function, default: () => {} },
});

// A hosting dashboard's groups fold; without one, or during a search, the
// headings are plain. The dashboard words the buttons (`groupText`).
const folding = (key) => mapLayerPanelOutlet.groups?.[key];
</script>

<template>
  <template v-for="item in items" :key="item.key"
    ><h3
      v-if="item.heading"
      class="data-layer-group-heading"
      :data-group="item.key"
      :data-group-label="item.heading"
      ><UiButton
        v-if="folding(item.key)"
        class="data-layer-group-toggle"
        :aria-expanded="String(folding(item.key).open)"
        @click="chooseGroup(item.key, { open: !folding(item.key).open })"
        ><span class="data-layer-group-name">{{ item.heading }}</span
        ><span
          :class="[
            'data-layer-group-count',
            { 'data-layer-group-count--on': folding(item.key).on },
          ]"
          >{{
            mapLayerPanelOutlet.grouping?.groupText.count(folding(item.key))
          }}</span
        ></UiButton
      ><template v-else>{{ item.heading }}</template></h3
    ><template v-else-if="item.moreOf"
      ><UiButton
        v-if="folding(item.moreOf)?.open && folding(item.moreOf).more"
        class="data-layer-group-more"
        :aria-expanded="String(folding(item.moreOf).showMore)"
        @click="
          chooseGroup(item.moreOf, { showMore: !folding(item.moreOf).showMore })
        "
        >{{
          mapLayerPanelOutlet.grouping?.groupText.more(folding(item.moreOf))
        }}</UiButton
      ></template
    ><div
      v-else
      class="data-toggle-row"
      v-class-toggle="{
        'data-toggle-row--count-line': item.count?.countLine,
      }"
      :data-layer-id="item.id"
      :data-layer-name="item.englishName"
      :data-layer-topics="
        item.topics?.map(({ id, label }) => `${id}:${label}`).join('|') ||
        undefined
      "
      :data-layer-words="item.words?.join('|') || undefined"
      :data-layer-secondary="item.secondary || undefined"
      :data-library-entry="item.libraryEntry || undefined"
      ><div class="data-toggle-top"
        ><div class="data-toggle-left"
          ><component
            v-if="item.glyph"
            :is="item.glyphComponent"
            :topic="item.glyph" />
          <span v-else class="data-icon" aria-hidden="true">{{
            item.icon
          }}</span
          ><RowText class="data-name" :text="item.name" /></div
        ><div class="data-toggle-right"
          ><RowText
            v-if="item.count"
            :class="['data-count', { 'data-count-empty': item.count.empty }]"
            :text="item.count.text"
          /><UiButton
            :class="['data-toggle-btn', item.toggle.classes]"
            :data-feed-state="item.toggle.feedState"
            :aria-disabled="String(item.toggle.ariaDisabled)"
            :aria-busy="String(item.toggle.ariaBusy)"
            :title="item.toggle.title"
            :aria-label="item.toggle.ariaLabel"
            @click="item.toggleSource ? item.toggleSource() : onToggle(item.id)"
            >{{ item.toggle.text }}</UiButton
          ></div
        ></div
      ><RowText tag="div" class="data-toggle-meta" :text="item.meta" /><template
        v-if="item.controls"
        ><div class="data-toggle-controls" :hidden="item.controls.hidden"
          ><RailChips
            :chips="item.controls.chips"
            :on-select="(chip) => onChip(item.id, chip.id)"
          /><RowSwitch
            v-if="item.controls.segmented"
            :segmented="item.controls.segmented"
            :on-select="(optionId) => onChip(item.id, optionId)"
          /><RowSlider
            v-if="item.controls.slider"
            :slider="item.controls.slider"
            :on-input="
              (value) => onSlider(item.id, item.controls.slider.id, value)
            "
          /><RowRange
            v-if="item.controls.range"
            :range="item.controls.range"
            :on-select="
              (end, value) =>
                onRange(item.id, item.controls.range.id, end, value)
            "
          /><span
            v-for="(entry, index) in item.controls.legend"
            :key="index"
            class="data-toggle-legend-item"
            :title="entry.blurb || undefined"
            ><span
              class="data-toggle-legend-swatch"
              :style="{ background: entry.color }"
            ></span
            ><span>{{ entry.text }}</span></span
          ><div
            v-if="item.controls.info"
            class="data-toggle-controls-info"
            :title="item.controls.info.title"
            :hidden="!item.controls.info.text"
            >{{ item.controls.info.text }}</div
          ></div
        ><RailRowList
          :list="item.controls.list"
          :on-select="
            (entry) => onListItem(item.id, entry.id)
          " /></template></div
  ></template>
</template>
