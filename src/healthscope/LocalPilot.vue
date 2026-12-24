<script setup>
import UiButton from '../ui/kit/UiButton.vue';
import UiCheckbox from '../ui/kit/UiCheckbox.vue';
import UiIcon from '../ui/kit/UiIcon.vue';
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import FraRailDetails from './FraRailDetails.vue';
import TravelNotices from './TravelNotices.vue';
import LinkedFeatures from './LinkedFeatures.vue';
import MapKey from './MapKey.vue';
import TopicGlyph from './TopicGlyph.vue';
import { markerChoiceId } from './eventClusters.js';
import { EVENT_TOPICS, eventGlyph, eventTopic } from './topics.js';
import { layerKeyFor } from './layerKeys.js';
import {
  isSecondaryLayer,
  layerGlyph,
  layerTopics,
  PILOT_LAYER_GROUPS,
} from './layerGroups.js';
import {
  LEVELS,
  TRAVEL_ID,
  TRAVEL_LIMITATIONS,
  travelNoticeExtent,
  visibleTravelReferences,
} from './travelNoticesModel.js';
import { layerWords, plainLayerName } from './layerNames.js';
import { travelNoticesState } from './travelNoticesState.js';
import { fraRailState } from './fraRailState.js';
import { linkedFeaturesState } from './linkedFeaturesState.js';
import { searchedAreaState, showSearchedArea } from './searchedAreaState.js';
import { eventScopes } from './eventScope.js';
import { stateBoundariesState } from './stateBoundariesState.js';
import { geoFileImportOutlet } from '../ui/geoFileImportOutlet.js';
import { mapLayerPanelOutlet } from '../ui/mapLayerPanelOutlet.js';
import { useEntityCardStore } from '../ui/stores/entityCard.js';
import { applicationPinia } from '../ui/vueRuntime.js';
import {
  filterEvents,
  gdacsRecentlyUpdated,
  wahisRecentlyUpdated,
  WAHIS_RECENT_DAYS,
  CDC_UNLISTED,
  gdacsScoreLabel,
  GDACS_ENDPOINT,
  GDACS_POLL_MS,
  locationNames,
  locationUnknown,
  normalizePilot,
  officialUrl,
  passesEventScoreFilter,
  PILOT_ENDPOINT,
  PILOT_HEADERS,
  SOURCE_LAYERS,
  SOURCE_STATUSES,
  sourceUpdatedAt,
  travelEventRecords,
  TRAVEL_SOURCE,
  TRAVEL_SOURCE_LABEL,
  UNKNOWN_LOCATION,
  utcTime,
  wahisEventActivityUncertain,
  wahisMappedOutbreaks,
  wahisOutbreakActivity,
  wahisPointFacts,
  wahisVisibleOutbreaks,
  WAHIS_POLL_MS,
  WAHIS_STATUS_ENDPOINT,
  wahisNotice,
  withLiveGdacs,
  withNewSnapshot,
  WAHIS_UNKNOWN_STATUS,
} from './model.js';

const props = defineProps({ mapContext: Object, mapUnavailable: Boolean });
const entityCard = useEntityCardStore(applicationPinia());
const snapshot = shallowRef(null);
const loadStatus = ref('loading');
const loadError = ref('');
const gdacsError = ref(null);
const wahisStatus = ref(null);
let gdacsTimer;
let wahisTimer;
const open = ref(true);
const mapLayersOpen = ref(false);
const desktopMedia = window.matchMedia('(min-width: 721px)');
const desktop = ref(desktopMedia.matches);
const tabs = [
  { id: 'layers', label: 'Layers' },
  { id: 'events', label: 'Events' },
  { id: 'details', label: 'Details' },
];
const activeTab = ref('events');
const detailKind = ref(null);
const detailOutlet = ref(null);
const views = ref(null);
const tabsElement = ref(null);
const layers = ref(SOURCE_LAYERS.map(({ id }) => id));
const includeHistorical = ref(false);
const includeUnlisted = ref(false);
const filtersOpen = ref(false);
const filtersToggle = ref(null);
const travelLevel = ref('');
const eventType = ref('');
const eventTopicId = ref('');
const geography = ref('');
const sourceStatus = ref('');
const query = ref('');
const selectedKey = ref(null);
const mapSummary = shallowRef(null);
const mapError = ref(false);
const focusError = ref(false);
const locationIndex = ref(0);
const selectedOutbreakId = ref('');
const details = ref(null);
const list = ref(null);
const dashboard = ref(null);
const markerChooser = ref(null);
const dashboardToggle = ref(null);
const markerChoices = shallowRef([]);
const clusterCounts = shallowRef([]);
const clusterKeys = shallowRef(null);
const abort = new AbortController();
const railInDetails = computed(
  () =>
    desktop.value &&
    activeTab.value === 'details' &&
    detailKind.value === 'rail',
);
const hasDetails = computed(
  () =>
    (detailKind.value === 'event' &&
      (selected.value || markerChoices.value.length)) ||
    (detailKind.value === 'linked' &&
      (linkedFeaturesState.selected || entityCard.card)) ||
    (detailKind.value === 'rail' && fraRailState.selection) ||
    (detailKind.value === 'travel' && travelNoticesState.selection),
);

function updateDesktop(event) {
  desktop.value = event.matches;
}

function showTab(tab, moveFocus = false) {
  if (activeTab.value !== tab && views.value) views.value.scrollTop = 0;
  activeTab.value = tab;
  if (moveFocus) tabsElement.value?.querySelector(`#hs-tab-${tab}`)?.focus();
}

function navigateTabs(event) {
  const index = tabs.findIndex(({ id }) => id === activeTab.value);
  const keys = {
    ArrowLeft: (index + tabs.length - 1) % tabs.length,
    ArrowRight: (index + 1) % tabs.length,
    Home: 0,
    End: tabs.length - 1,
  };
  if (!Object.hasOwn(keys, event.key)) return;
  event.preventDefault();
  showTab(tabs[keys[event.key]].id, true);
}

function openDetails(kind) {
  open.value = true;
  detailKind.value = kind;
  showTab('details');
}

async function focusFeatureDetails(kind, selector) {
  openDetails(kind);
  mapLayersOpen.value = true;
  await nextTick();
  if (
    desktop.value &&
    (activeTab.value !== 'details' || detailKind.value !== kind)
  )
    return;
  const panel = dashboard.value?.querySelector(selector);
  panel?.scrollIntoView({ block: 'nearest' });
  panel?.focus({ preventScroll: true });
}

watch(
  () => fraRailState.selection,
  (selection, previous) => {
    if (!selection) return;
    // Viewport refreshes replace a retained feature's source snapshot.
    if (
      desktop.value &&
      selection.kind === previous?.kind &&
      selection.feature.id === previous.feature.id &&
      selection.snapshot !== previous.snapshot
    )
      return;
    focusFeatureDetails('rail', '.hs-fra-selected');
  },
);
watch(
  () => travelNoticesState.selection,
  (selection) => {
    if (selection) focusFeatureDetails('travel', '.hs-travel-selected');
  },
);

const events = computed(() =>
  (snapshot.value?.records ?? []).filter(
    (row) =>
      passesEventScoreFilter(row) &&
      (row.source !== 'WAHIS' || wahisRecentlyUpdated(row)) &&
      (row.source !== 'GDACS' || gdacsRecentlyUpdated(row)),
  ),
);
const travelRecords = computed(() =>
  travelEventRecords(travelNoticesState.records),
);
const eventSources = computed(() =>
  travelNoticesState.enabled ? [...layers.value, TRAVEL_SOURCE] : layers.value,
);
const layerRows = computed(() =>
  filterEvents([...events.value, ...travelRecords.value], {
    layers: eventSources.value,
    includeHistorical: includeHistorical.value,
    includeUnlisted: includeUnlisted.value,
  }),
);
const compareLabels = (a, b) => a.localeCompare(b, 'en');
const eventTypes = computed(() =>
  [...new Set(layerRows.value.map(({ title, type }) => type ?? title))].sort(
    compareLabels,
  ),
);
const locations = computed(() =>
  [
    ...new Set(
      layerRows.value
        .filter((row) => !locationUnknown(row))
        .flatMap(({ countryLabels }) => countryLabels),
    ),
  ].sort(compareLabels),
);
const statuses = computed(() =>
  SOURCE_STATUSES.filter((status) =>
    layerRows.value.some((row) => row.status === status),
  ),
);
// Each source's row counts what the source can show now, whether it is on or not.
const sourceTotals = computed(() => {
  const shown = filterEvents(events.value, {
    includeHistorical: includeHistorical.value,
  });
  return Object.fromEntries(
    SOURCE_LAYERS.map(({ id }) => [
      id,
      shown.filter((row) => row.source === id).length,
    ]),
  );
});
const wahisWarning = computed(() =>
  snapshot.value
    ? wahisNotice(wahisStatus.value, snapshot.value.sources.WAHIS?.exportDate)
    : null,
);
const pilotLayerSources = computed(() =>
  SOURCE_LAYERS.map((layer) => ({
    ...layer,
    enabled: layers.value.includes(layer.id),
    loading: loadStatus.value === 'loading',
    error:
      loadStatus.value === 'error'
        ? loadError.value
        : layer.id === 'GDACS'
          ? gdacsError.value
          : wahisWarning.value,
    count: snapshot.value ? sourceTotals.value[layer.id] : null,
    lastUpdate: sourceUpdatedAt(snapshot.value, layer.id),
    toggle() {
      layers.value = layers.value.includes(layer.id)
        ? layers.value.filter((id) => id !== layer.id)
        : [...layers.value, layer.id];
    },
  })),
);
watch(
  pilotLayerSources,
  (value) => {
    mapLayerPanelOutlet.eventSources = value;
  },
  { immediate: true },
);
mapLayerPanelOutlet.grouping = {
  groups: PILOT_LAYER_GROUPS,
  topicsFor(id) {
    if (id !== TRAVEL_ID) return layerTopics(id);
    const observed = new Set(
      travelRecords.value.map((row) => eventTopic(row).id),
    );
    return EVENT_TOPICS.filter((topic) => observed.has(topic.id));
  },
  glyphFor: layerGlyph,
  nameFor: plainLayerName,
  wordsFor: layerWords,
  keyFor: layerKeyFor,
  isSecondary: isSecondaryLayer,
  groupText: {
    count: ({ on, total }) =>
      on ? `${on} of ${total} on` : `${total} layer${total === 1 ? '' : 's'}`,
    more: ({ more, showMore }) =>
      showMore ? 'Show fewer' : `Show ${more} more`,
  },
  // The layers the search offers before anything is typed.
  popular: ['lib-nws-severe-alerts', 'lib-hrsa-cms-hospitals'],
  glyphComponent: TopicGlyph,
};
mapLayerPanelOutlet.searchHint = 'Find a place or a layer';
const historicalCount = computed(
  () =>
    events.value.filter(
      (row) =>
        row.historical ||
        (row.source === 'WAHIS' &&
          row.sourcePoints.some(
            (point) => point.activityState === 'historical',
          )),
    ).length,
);
const otherFilters = computed(() => ({
  layers: eventSources.value,
  eventType: eventType.value,
  topic: eventTopicId.value,
  sourceStatus: sourceStatus.value,
  includeHistorical: includeHistorical.value,
  includeUnlisted: includeUnlisted.value,
  travelLevel: travelLevel.value,
  query: query.value,
  keys: clusterKeys.value,
}));
// A place search limits events to that place until the reader widens it.
const scopes = shallowRef([]);
const scopeId = ref('');
watch(
  () => searchedAreaState.place,
  async (place, _, onCleanup) => {
    let current = true;
    onCleanup(() => (current = false));
    const found = await eventScopes(place);
    if (!current) return;
    scopes.value = found;
    scopeId.value = found[0]?.id ?? '';
  },
  { immediate: true },
);
const scopeKeys = computed(
  () =>
    new Map(
      scopes.value.map(({ id, has }) => [
        id,
        new Set(
          layerRows.value
            .filter((row) =>
              has(row, { includeHistorical: includeHistorical.value }),
            )
            .map(({ key }) => key),
        ),
      ]),
    ),
);
function inScope(records, id = scopeId.value) {
  const keys = scopeKeys.value.get(id);
  return keys ? records.filter(({ key }) => keys.has(key)) : records;
}
const unscopedRows = computed(() =>
  filterEvents(layerRows.value, {
    ...otherFilters.value,
    geography: geography.value,
  }),
);
const rows = computed(() => inScope(unscopedRows.value));
const scopeChoices = computed(() =>
  scopes.value.length
    ? [...scopes.value, { id: '', label: 'Worldwide' }].map(
        ({ id, label }) => ({
          id,
          label,
          count: inScope(unscopedRows.value, id).length,
        }),
      )
    : [],
);
const scopeLabel = computed(
  () => scopes.value.find(({ id }) => id === scopeId.value)?.label ?? '',
);
// The nearest wider choice that has events, offered when this one has none.
const widerScope = computed(() => {
  if (rows.value.length || !scopeId.value) return null;
  const index = scopeChoices.value.findIndex(({ id }) => id === scopeId.value);
  return scopeChoices.value.slice(index + 1).find(({ count }) => count) ?? null;
});
const unknownCount = computed(
  () =>
    inScope(
      filterEvents(layerRows.value, {
        ...otherFilters.value,
        geography: UNKNOWN_LOCATION,
      }),
    ).length,
);
const selected = computed(() =>
  rows.value.find(({ key, notice }) => key === selectedKey.value && !notice),
);
const mapRows = computed((previous) => {
  const next = rows.value.filter(({ notice }) => !notice);
  if (
    previous?.length === next.length &&
    next.every((row, index) => row === previous[index])
  )
    return previous;
  return next;
});
const travelRows = computed(() =>
  rows.value.flatMap(({ notice }) => (notice ? [notice] : [])),
);
const travelDestination = computed(() =>
  geography.value === UNKNOWN_LOCATION ? '' : geography.value,
);
const travelMappedCount = computed(
  () =>
    travelRows.value.filter(
      (notice) =>
        visibleTravelReferences(notice, travelDestination.value).length,
    ).length,
);
watch(
  [travelRows, travelDestination],
  ([records, destination]) => {
    const current = travelNoticesState.eventView;
    if (
      current?.destination === destination &&
      records.length === current.records.length &&
      records.every((record, index) => record === current.records[index])
    )
      return;
    travelNoticesState.eventView = { records, destination };
  },
  { immediate: true },
);
const selectedTravelId = computed(() =>
  travelNoticesState.selection?.records.length === 1
    ? travelNoticesState.selection.records[0].id
    : null,
);
const visibleByKey = computed(
  () => new Map(rows.value.map((row) => [row.key, row])),
);
const sourceInfo = computed(
  () => snapshot.value?.sources[selected.value?.source] ?? {},
);
const mappedLocations = computed(
  () => mapSummary.value?.byEvent.get(selectedKey.value) ?? [],
);
const selectedWahis = computed(() => selected.value?.source === 'WAHIS');
const sourceCoverageWarnings = computed(() => {
  const warnings = selectedWahis.value
    ? selected.value.sourceCoverage?.warnings
    : null;
  return Array.isArray(warnings)
    ? [
        ...new Set(
          warnings
            .filter((value) => typeof value === 'string')
            .map((value) => value.trim())
            .filter(Boolean),
        ),
      ]
    : [];
});
const wahisStatusAsOf = computed(() => {
  if (!selectedWahis.value) return '';
  const observedAt = utcTime(selected.value.sourceCoverage?.statusObservedAt);
  if (observedAt !== 'Unknown') return observedAt;
  const baselineDate = sourceInfo.value.baselineStatusExportDate;
  return selected.value.status !== WAHIS_UNKNOWN_STATUS &&
    typeof baselineDate === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(baselineDate)
    ? `${baselineDate} (baseline export)`
    : '';
});
const visibleOutbreaks = computed(() =>
  selectedWahis.value
    ? wahisVisibleOutbreaks(selected.value, includeHistorical.value)
    : [],
);
const selectedOutbreak = computed(() =>
  visibleOutbreaks.value.find(
    ({ outbreakId }) => outbreakId === selectedOutbreakId.value,
  ),
);
const selectedOutbreakFacts = computed(() =>
  selectedOutbreak.value
    ? wahisPointFacts(selected.value, selectedOutbreak.value)
    : [],
);
const mapLocation = computed(() =>
  selectedWahis.value
    ? mappedLocations.value.find(
        ({ outbreakId }) => outbreakId === selectedOutbreakId.value,
      )
    : mappedLocations.value[locationIndex.value],
);
const wahisRows = computed(() =>
  mapRows.value.filter(({ source }) => source === 'WAHIS'),
);
const activeWahisPointCount = computed(() =>
  wahisRows.value.reduce(
    (count, row) =>
      count +
      wahisMappedOutbreaks(row).filter(
        (point) => wahisOutbreakActivity(row, point) === 'active',
      ).length,
    0,
  ),
);
const uncertainWahisCount = computed(
  () =>
    wahisRows.value.filter((row) => wahisEventActivityUncertain(row)).length,
);
const wahisCoverage = computed(() => snapshot.value?.sources.WAHIS);
const wahisCutoff = computed(
  () => wahisCoverage.value?.cutoff ?? wahisCoverage.value?.eligibilityCutoff,
);
const wahisHistoryHidden = computed(
  () =>
    selectedWahis.value &&
    !includeHistorical.value &&
    selected.value.sourcePoints.some(
      ({ activityState }) => activityState === 'historical',
    ),
);
const markerOutbreakCount = computed(
  () => markerChoices.value.filter(({ outbreakId }) => outbreakId).length,
);
const markerEventCount = computed(
  () => new Set(markerChoices.value.map(({ key }) => key)).size,
);
const unmappedCount = computed(() =>
  Math.max(
    0,
    mapRows.value.length -
      (mapSummary.value?.pointEvents ?? 0) -
      (mapSummary.value?.boundaryEvents ?? 0) +
      travelRows.value.length -
      travelMappedCount.value,
  ),
);
const mappedCount = computed(() => rows.value.length - unmappedCount.value);
// The key explains what the map shows now, not every symbol it could show.
const mapKeyUse = computed(() => {
  const symbols = new Map();
  let boundaries = false;
  for (const row of mapRows.value) {
    const places = mapSummary.value?.byEvent.get(row.key);
    if (!places?.length) continue;
    if (places.some(({ kind }) => kind === 'boundary')) boundaries = true;
    else {
      const glyph = eventGlyph(row);
      symbols.set(glyph.label, glyph);
    }
  }
  const mapped = mapRows.value.filter(({ key }) =>
    mapSummary.value?.byEvent.get(key)?.some(({ kind }) => kind !== 'boundary'),
  );
  return {
    glyphs: [...symbols.values()],
    wahis: mapped.some(({ source }) => source === 'WAHIS'),
    gdacs: mapped.some(({ source }) => source === 'GDACS'),
    boundaries,
    travel: travelNoticesState.enabled && travelMappedCount.value > 0,
    // Travel notices and reference boundaries have key entries of their own.
    layers: mapLayerPanelOutlet.layerKeys.filter(
      ({ id }) => id !== TRAVEL_ID && id !== 'state-boundaries',
    ),
  };
});
const sourceNames = computed(() =>
  eventSources.value
    .map((id) => (id === TRAVEL_SOURCE ? TRAVEL_SOURCE_LABEL : id))
    .join(', '),
);
// Filters sit behind a button, so each one in force is named by the results.
const activeFilters = computed(() =>
  [
    eventType.value && {
      id: 'type',
      label: eventType.value,
      clear: () => (eventType.value = ''),
    },
    sourceStatus.value && {
      id: 'status',
      label: sourceStatus.value,
      clear: () => (sourceStatus.value = ''),
    },
    eventTopicId.value && {
      id: 'topic',
      label: EVENT_TOPICS.find(({ id }) => id === eventTopicId.value).label,
      clear: () => (eventTopicId.value = ''),
    },
    geography.value && {
      id: 'location',
      label:
        geography.value === UNKNOWN_LOCATION
          ? 'Unknown location'
          : geography.value,
      clear: () => (geography.value = ''),
    },
    travelNoticesState.enabled &&
      travelLevel.value && {
        id: 'level',
        label: `CDC level ${travelLevel.value}`,
        clear: () => (travelLevel.value = ''),
      },
    includeHistorical.value && {
      id: 'historical',
      label: 'Historical included',
      clear: () => (includeHistorical.value = false),
    },
    travelNoticesState.enabled &&
      includeUnlisted.value && {
        id: 'unlisted',
        label: 'Unlisted notices included',
        clear: () => (includeUnlisted.value = false),
      },
  ].filter(Boolean),
);
const canClear = computed(
  () =>
    activeFilters.value.length ||
    query.value ||
    clusterKeys.value ||
    scopeId.value,
);

const filteredCount = computed(
  () =>
    `${rows.value.length} ${rows.value.length === 1 ? 'event record' : 'event records'}`,
);

// The control that was pressed goes away with its filter.
function clearFilter(filter) {
  filter.clear();
  filtersToggle.value?.$el?.focus();
}

// The search field is the shell's own, below the map.
function findPlace() {
  document.getElementById('gev-omnibar-input')?.focus();
}

async function showSources() {
  mapLayersOpen.value = true;
  if (desktop.value) return showTab('layers', true);
  await nextTick();
  dashboard.value?.querySelector('#hs-map-layer-toggle')?.focus();
}

function resetEventFilters() {
  filtersToggle.value?.$el?.focus();
  query.value = '';
  eventType.value = '';
  eventTopicId.value = '';
  sourceStatus.value = '';
  geography.value = '';
  includeHistorical.value = false;
  travelLevel.value = '';
  includeUnlisted.value = false;
  clusterKeys.value = null;
  scopeId.value = '';
}

const GDACS_FAILED =
  'The latest GDACS refresh failed. Showing the last retrieved events.';

async function load() {
  loadStatus.value = 'loading';
  loadError.value = '';
  try {
    snapshot.value = await fetchSnapshot();
    loadStatus.value = 'ready';
  } catch (error) {
    if (abort.signal.aborted) return;
    loadError.value = error.message;
    loadStatus.value = snapshot.value ? 'ready' : 'error';
    return;
  }
  clearInterval(gdacsTimer);
  gdacsTimer = setInterval(loadGdacs, GDACS_POLL_MS);
  clearInterval(wahisTimer);
  wahisTimer = setInterval(checkWahis, WAHIS_POLL_MS);
  await Promise.all([loadGdacs(), checkWahis()]);
}

async function fetchSnapshot() {
  const response = await fetch(PILOT_ENDPOINT, {
    cache: 'no-store',
    headers: PILOT_HEADERS,
    signal: abort.signal,
  });
  if (!response.ok)
    throw new Error(
      'Select Retry. If that does not help, restart HealthScope.',
    );
  return normalizePilot(await response.json());
}

// The server imports new WAHIS files by itself; this picks up the result.
async function checkWahis() {
  try {
    const response = await fetch(WAHIS_STATUS_ENDPOINT, {
      cache: 'no-store',
      headers: PILOT_HEADERS,
      signal: abort.signal,
    });
    // A server without the import script has no status to give.
    if (!response.ok) return;
    const status = await response.json();
    const shown = snapshot.value.sources.WAHIS?.exportDate ?? '';
    if (status.exportDate > shown) {
      const next = await fetchSnapshot();
      snapshot.value = withNewSnapshot(snapshot.value, next);
    }
    wahisStatus.value = status;
  } catch {
    // The next check tries again. The export date on screen stays correct.
  }
}

// The snapshot's GDACS events stand in until live ones arrive.
async function loadGdacs() {
  try {
    const response = await fetch(GDACS_ENDPOINT, {
      cache: 'no-store',
      headers: PILOT_HEADERS,
      signal: abort.signal,
    });
    if (!response.ok) throw new Error('GDACS events could not be retrieved.');
    const live = await response.json();
    const shown = sourceUpdatedAt(snapshot.value, 'GDACS') ?? 0;
    if (!(Date.parse(live.source?.retrievedAt) <= shown))
      snapshot.value = withLiveGdacs(snapshot.value, live);
    gdacsError.value = live.stale ? GDACS_FAILED : null;
  } catch {
    if (!abort.signal.aborted) gdacsError.value = GDACS_FAILED;
  }
}

async function select(key, marker = null) {
  const record = visibleByKey.value.get(key);
  if (!record) return;
  markerChoices.value = [];
  if (record.notice) {
    selectedKey.value = null;
    travelNoticesState.selection = {
      destination: locationNames(record),
      records: [record.notice],
    };
    const extent = travelNoticeExtent(record.notice, travelDestination.value);
    if (extent) props.mapContext?.focus?.(extent);
    return;
  }
  travelNoticesState.selection = null;
  selectedKey.value = key;
  openDetails('event');
  await nextTick();
  if (selectedKey.value !== key) return;
  if (marker) {
    if (
      marker.outbreakId &&
      visibleOutbreaks.value.some(
        ({ outbreakId }) => outbreakId === marker.outbreakId,
      )
    )
      selectedOutbreakId.value = marker.outbreakId;
    else if (
      Number.isInteger(marker.index) &&
      mappedLocations.value[marker.index]?.kind === 'point'
    )
      locationIndex.value = marker.index;
    for (const row of (!desktop.value &&
      list.value?.querySelectorAll('[data-event-key]')) ||
      []) {
      if (row.dataset.eventKey === key) {
        row.scrollIntoView?.({ block: 'nearest', container: 'nearest' });
        break;
      }
    }
  }
  if (!marker && mapLocation.value) focusOnMap();
  details.value?.focus();
}

async function onMapInteraction(event) {
  if (event.type !== 'activate') return;
  const choices = event.choices.filter(({ key }) =>
    visibleByKey.value.has(key),
  );
  markerChoices.value = choices.length > 1 ? choices : [];
  const counts = new Map();
  if (event.cluster) {
    for (const { key } of choices) {
      const topic = eventTopic(visibleByKey.value.get(key));
      if (!counts.has(topic.id)) counts.set(topic.id, { topic, count: 0 });
      counts.get(topic.id).count++;
    }
  }
  clusterCounts.value = [...counts.values()];
  if (!choices.length) return;
  if (choices.length === 1) {
    await select(choices[0].key, choices[0]);
    return;
  }
  openDetails('event');
  await nextTick();
  markerChooser.value?.focus();
}

function showClusterEvents() {
  clusterKeys.value = new Set(markerChoices.value.map(({ key }) => key));
  markerChoices.value = [];
  showTab('events', true);
}

function closeMarkerChooser() {
  markerChoices.value = [];
  if (desktop.value) showTab('details', true);
  else dashboardToggle.value?.$el?.focus();
}

async function clearTravelSelection(previousId) {
  showTab('events', true);
  await nextTick();
  for (const row of list.value?.querySelectorAll('button') ?? []) {
    if (row.dataset.eventKey === `${TRAVEL_SOURCE}:${previousId}`) row.focus();
  }
}

function setGeoImportOutlet(element) {
  geoFileImportOutlet.value = element;
}

function setMapLayerActions(element) {
  mapLayerPanelOutlet.actions = element;
}

function setMapLayerContent(element) {
  mapLayerPanelOutlet.content = element;
}

async function clearSelection() {
  const previous = selectedKey.value;
  selectedKey.value = null;
  if (desktop.value) {
    showTab('events', true);
    await nextTick();
  }
  for (const row of list.value?.querySelectorAll('button') ?? []) {
    if (row.dataset.eventKey === previous) {
      row.focus();
      break;
    }
  }
}

function focusOnMap() {
  focusError.value = !props.mapContext?.focus?.(mapLocation.value?.extent);
}

watch(layerRows, () => {
  if (!eventTypes.value.includes(eventType.value)) eventType.value = '';
  if (!statuses.value.includes(sourceStatus.value)) sourceStatus.value = '';
  if (
    geography.value !== UNKNOWN_LOCATION &&
    !locations.value.includes(geography.value)
  )
    geography.value = '';
});

watch(rows, (visible, previous) => {
  // A background refresh that changes nothing leaves the reader's place.
  if (
    visible.length === previous.length &&
    visible.every((row, index) => row === previous[index])
  )
    return;
  markerChoices.value = [];
  if (!visible.some(({ key }) => key === selectedKey.value))
    selectedKey.value = null;
  if (list.value) list.value.scrollTop = 0;
});

watch(
  () => props.mapContext,
  (map, _, onCleanup) => {
    markerChoices.value = [];
    const off = map?.subscribeInteractions?.(onMapInteraction);
    onCleanup(() => off?.());
  },
  { immediate: true },
);

watch(
  [selectedKey, selectedOutbreakId, () => props.mapContext],
  ([key, outbreakId, map]) => map?.setSelection?.(key, outbreakId || null),
);

watch([selectedKey, mapSummary], () => {
  locationIndex.value = 0;
  focusError.value = false;
});

watch(selectedKey, () => {
  selectedOutbreakId.value = '';
});
watch([visibleOutbreaks, mappedLocations], ([outbreaks, mapped]) => {
  if (
    outbreaks.some(({ outbreakId }) => outbreakId === selectedOutbreakId.value)
  )
    return;
  selectedOutbreakId.value =
    mapped[0]?.outbreakId ?? outbreaks[0]?.outbreakId ?? '';
});

watch(
  [mapRows, includeHistorical, () => props.mapContext],
  async ([visible, includeHistorical, map], _, onCleanup) => {
    mapSummary.value = null;
    mapError.value = false;
    if (!map) return;
    let current = true;
    onCleanup(() => {
      current = false;
    });
    try {
      const summary = await map.setRecords(visible, { includeHistorical });
      if (current) mapSummary.value = summary;
    } catch {
      if (current) mapError.value = true;
    }
  },
  { immediate: true },
);

onMounted(() => {
  desktopMedia.addEventListener('change', updateDesktop);
  load();
});
onUnmounted(() => {
  desktopMedia.removeEventListener('change', updateDesktop);
  abort.abort();
  clearInterval(gdacsTimer);
  clearInterval(wahisTimer);
  mapLayerPanelOutlet.grouping = null;
  mapLayerPanelOutlet.eventSources = null;
  mapLayerPanelOutlet.layerKeys = [];
  mapLayerPanelOutlet.groups = null;
  mapLayerPanelOutlet.groupChoices = {};
  mapLayerPanelOutlet.searchHint = null;
  travelNoticesState.eventView = null;
});
</script>

<template>
  <aside
    ref="dashboard"
    class="healthscope"
    aria-labelledby="healthscope-title"
    data-layer-finder-boundary
  >
    <header class="hs-header">
      <div class="hs-heading">
        <div>
          <h1 id="healthscope-title"
            ><img
              class="hs-brand-mark"
              src="/logo.svg"
              alt=""
              width="28"
              height="28"
            />HealthScope</h1
          >
          <p class="hs-muted">Current conditions for any place</p>
        </div>
        <div :ref="setGeoImportOutlet" class="hs-map-files"></div>
        <UiButton
          ref="dashboardToggle"
          type="button"
          class="hs-action"
          :aria-expanded="open"
          aria-controls="healthscope-dashboard"
          @click="open = !open"
        >
          {{ open ? 'Hide' : 'Show' }}<span class="hs-sr"> dashboard</span>
        </UiButton>
      </div>
    </header>

    <div
      v-show="open"
      id="healthscope-dashboard"
      class="hs-body"
      :class="{ 'hs-desktop': desktop }"
    >
      <div v-if="desktop" class="hs-navigation">
        <div
          ref="tabsElement"
          class="hs-tabs"
          role="tablist"
          aria-label="HealthScope dashboard"
          @keydown="navigateTabs"
        >
          <UiButton
            v-for="tab in tabs"
            :id="`hs-tab-${tab.id}`"
            :key="tab.id"
            type="button"
            role="tab"
            :aria-selected="activeTab === tab.id"
            :aria-controls="`hs-panel-${tab.id}`"
            :tabindex="activeTab === tab.id ? 0 : -1"
            @click="showTab(tab.id)"
            >{{ tab.label }}</UiButton
          >
        </div>
        <details class="hs-map-guide">
          <summary>Map key</summary>
          <MapKey :use="mapKeyUse" />
        </details>
      </div>

      <div
        v-if="searchedAreaState.area || scopes.length"
        class="hs-searched-area"
      >
        <div class="hs-searched-place">
          <span role="status"
            ><span class="hs-muted">{{
              searchedAreaState.area ? 'Outlined area' : 'Searched place'
            }}</span>
            <strong>{{ searchedAreaState.label }}</strong></span
          >
          <UiButton
            type="button"
            class="hs-link"
            @click="showSearchedArea(null)"
            >Clear<span class="hs-sr"> searched place</span></UiButton
          >
        </div>
        <div
          v-if="scopeChoices.length && (!desktop || activeTab === 'events')"
          class="hs-scopes"
          role="group"
          aria-label="Show events in"
        >
          <span class="hs-muted" aria-hidden="true">Show events in</span>
          <UiButton
            v-for="choice in scopeChoices"
            :key="choice.id"
            type="button"
            :data-scope="choice.id || 'all'"
            :pressed="scopeId === choice.id"
            @click="scopeId = choice.id"
            >{{ choice.label }} ({{ choice.count }})</UiButton
          >
        </div>
        <p v-else-if="scopeChoices.length" class="hs-scope-note hs-muted"
          >Events shown: {{ scopeLabel || 'Worldwide' }} ({{ rows.length }})
          <UiButton
            type="button"
            class="hs-link"
            @click="showTab('events', true)"
            >Change<span class="hs-sr"> which events are shown</span></UiButton
          ></p
        >
      </div>
      <div v-else class="hs-searched-area">
        <UiButton type="button" class="hs-find-place" @click="findPlace"
          ><UiIcon name="search" :size="18" /><span
            ><strong>Start with a place</strong
            ><span class="hs-muted">Find a county, state or country</span></span
          ></UiButton
        >
      </div>

      <div ref="views" class="hs-views">
        <section
          v-show="!desktop || activeTab === 'layers'"
          id="hs-panel-layers"
          class="hs-section hs-map-layers"
          :role="desktop ? 'tabpanel' : null"
          :aria-labelledby="desktop ? 'hs-tab-layers' : 'hs-map-layer-toggle'"
        >
          <div class="hs-map-layer-heading">
            <h2 v-if="desktop" class="hs-layer-title">Map layers</h2>
            <h2 v-else>
              <UiButton
                id="hs-map-layer-toggle"
                type="button"
                class="hs-map-layer-toggle"
                :aria-expanded="mapLayersOpen"
                aria-controls="hs-map-layer-content"
                @click="mapLayersOpen = !mapLayersOpen"
              >
                Map layers
              </UiButton>
            </h2>
            <div
              v-show="desktop || mapLayersOpen"
              :ref="setMapLayerActions"
              class="hs-map-layer-actions"
            ></div>
          </div>
          <p
            v-if="
              (desktop || mapLayersOpen) &&
              stateBoundariesState.temporaryBasemap
            "
            class="hs-muted"
            >Esri Satellite is active while State Department boundaries are
            on.</p
          >
          <div
            v-show="desktop || mapLayersOpen"
            id="hs-map-layer-content"
            :ref="setMapLayerContent"
            class="hs-map-layer-content"
          ></div>
          <Teleport
            :to="detailOutlet || 'body'"
            :disabled="!desktop || !detailOutlet"
          >
            <div v-show="!desktop || detailKind === 'linked'">
              <LinkedFeatures
                :focus-extent="mapContext?.focus"
                @selected="openDetails('linked')"
                @cleared="desktop && showTab('details', true)"
              />
            </div>
          </Teleport>
          <Teleport
            :to="detailOutlet || 'body'"
            :disabled="!railInDetails || !detailOutlet"
          >
            <FraRailDetails
              v-show="desktop || mapLayersOpen"
              :focus-extent="mapContext?.focus"
              :selection-only="railInDetails"
              @cleared="desktop && showTab('layers', true)"
            />
          </Teleport>
        </section>

        <section
          v-show="!desktop || activeTab === 'events'"
          id="hs-panel-events"
          class="hs-events-panel"
          :role="desktop ? 'tabpanel' : null"
          :aria-labelledby="desktop ? 'hs-tab-events' : null"
        >
          <p v-if="loadStatus === 'loading'" class="hs-section" role="status"
            >Loading events…</p
          >
          <div v-else-if="loadStatus === 'error'" class="hs-section">
            <p role="alert"
              >Events could not load. Map layers still work. {{ loadError }}</p
            >
            <UiButton type="button" class="hs-action" @click="load"
              >Retry</UiButton
            >
          </div>

          <template v-if="loadStatus === 'ready' || travelNoticesState.enabled">
            <div class="hs-section hs-controls">
              <div class="hs-search">
                <input
                  v-model="query"
                  type="search"
                  aria-label="Search events"
                  placeholder="Disease, hazard, place, or ID"
                />
                <UiButton
                  ref="filtersToggle"
                  type="button"
                  class="hs-action"
                  aria-controls="hs-event-filters"
                  :aria-expanded="filtersOpen"
                  @click="filtersOpen = !filtersOpen"
                  >Filters<span v-if="activeFilters.length">
                    ({{ activeFilters.length }})</span
                  ></UiButton
                >
              </div>

              <div
                v-show="filtersOpen"
                id="hs-event-filters"
                class="hs-filters"
                role="group"
                aria-label="Event filters"
              >
                <label
                  >Event type
                  <select v-model="eventType">
                    <option value="">All event types</option>
                    <option
                      v-for="type in eventTypes"
                      :key="type"
                      :value="type"
                      >{{ type }}</option
                    >
                  </select>
                </label>
                <label
                  >Source status
                  <select v-model="sourceStatus">
                    <option value="">All source statuses</option>
                    <option
                      v-for="status in statuses"
                      :key="status"
                      :value="status"
                      >{{ status }}</option
                    >
                  </select>
                </label>
                <label>
                  Topic
                  <select v-model="eventTopicId">
                    <option value="">All topics</option>
                    <option
                      v-for="topic in EVENT_TOPICS"
                      :key="topic.id"
                      :value="topic.id"
                      >{{ topic.label }}</option
                    >
                  </select>
                </label>
                <label
                  >Location
                  <select v-model="geography">
                    <option value="">All locations</option>
                    <option :value="UNKNOWN_LOCATION"
                      >Unknown location ({{ unknownCount }})</option
                    >
                    <option
                      v-for="location in locations"
                      :key="location"
                      :value="location"
                      >{{ location }}</option
                    >
                  </select>
                </label>
                <label v-if="travelNoticesState.enabled" class="hs-wide">
                  CDC notice level
                  <select id="hs-travel-level" v-model="travelLevel">
                    <option value="">All levels</option>
                    <option
                      v-for="(level, number) in LEVELS"
                      :key="number"
                      :value="number"
                    >
                      Level {{ number }} · {{ level.label }}
                    </option>
                  </select>
                </label>
                <UiCheckbox
                  v-model="includeHistorical"
                  class="hs-history-filter hs-wide"
                >
                  Include historical (resolved or ended)
                </UiCheckbox>
                <UiCheckbox
                  v-if="travelNoticesState.enabled"
                  v-model="includeUnlisted"
                  class="hs-history-filter hs-wide"
                >
                  Include notices {{ CDC_UNLISTED.toLowerCase() }}
                </UiCheckbox>
              </div>
              <p v-if="includeHistorical && !historicalCount" class="hs-muted">
                This snapshot has no eligible resolved events or ended
                outbreaks.
              </p>
              <UiButton
                v-if="clusterKeys"
                type="button"
                class="hs-action hs-cluster-scope"
                @click="clusterKeys = null"
              >
                Clear map selection ({{ clusterKeys.size }} records)
              </UiButton>
              <div class="hs-results">
                <p
                  v-if="layers.includes('GDACS') && gdacsError"
                  class="hs-muted"
                  role="status"
                  >{{ gdacsError }}</p
                >
                <p
                  v-if="layers.includes('WAHIS') && wahisWarning"
                  class="hs-muted"
                  role="status"
                  >{{ wahisWarning }}</p
                >
                <p v-if="loadError" class="hs-muted" role="status"
                  >The current snapshot could not load. Showing the last loaded
                  results.</p
                >
                <div class="hs-result-line">
                  <p role="status"
                    ><strong>{{ filteredCount }}</strong></p
                  >
                  <UiButton
                    v-if="canClear"
                    type="button"
                    class="hs-link"
                    @click="resetEventFilters"
                  >
                    Clear event filters
                  </UiButton>
                </div>
                <div role="status">
                  <p v-if="props.mapUnavailable || mapError" class="hs-muted"
                    >The globe is unavailable. The event list is still
                    available.</p
                  >
                  <p v-else-if="mapSummary && unmappedCount" class="hs-muted">
                    {{ mappedCount }} on map · {{ unmappedCount }} list only
                  </p>
                  <p v-if="wahisRows.length" class="hs-muted">
                    Animal disease events have a WAHIS report from the last
                    {{ WAHIS_RECENT_DAYS }} days.<template
                      v-if="uncertainWahisCount"
                    >
                      For {{ uncertainWahisCount }} of {{ wahisRows.length }},
                      evidence of an active outbreak is uncertain or missing.
                      Dotted markers have no reported end date.</template
                    >
                  </p>
                  <p
                    v-if="
                      mapSummary &&
                      wahisRows.length &&
                      !activeWahisPointCount &&
                      uncertainWahisCount < wahisRows.length
                    "
                    class="hs-muted"
                    >No locations in these results have source evidence of
                    active outbreaks.</p
                  >
                  <p
                    v-if="
                      stateBoundariesState.enabled && mapSummary?.boundaryEvents
                    "
                    class="hs-muted"
                    >Event jurisdiction outlines are hidden while State
                    Department boundaries are on. Source points and Focus map
                    remain available.</p
                  >
                  <p
                    v-if="
                      !mapSummary &&
                      !props.mapUnavailable &&
                      !mapError &&
                      mapRows.length
                    "
                    class="hs-muted"
                    >Preparing map layers…</p
                  >
                  <p v-if="mapSummary?.boundaryUnavailable" class="hs-muted"
                    >Some reference boundaries could not load.</p
                  >
                </div>
                <p
                  v-if="
                    travelNoticesState.enabled && !travelNoticesState.snapshot
                  "
                  class="hs-muted"
                  role="status"
                  >{{ TRAVEL_SOURCE_LABEL }}: {{ travelNoticesState.status }}</p
                >
                <ul
                  v-if="activeFilters.length"
                  class="hs-active-filters"
                  aria-label="Active filters"
                >
                  <li v-for="filter in activeFilters" :key="filter.id">
                    <UiButton type="button" @click="clearFilter(filter)"
                      ><span class="hs-sr">Remove filter: </span
                      >{{ filter.label
                      }}<span aria-hidden="true"> ×</span></UiButton
                    >
                  </li>
                </ul>
                <p class="hs-muted hs-sources"
                  >Sources: {{ sourceNames || 'none' }}
                  <UiButton type="button" class="hs-link" @click="showSources"
                    >Change sources</UiButton
                  ></p
                >
              </div>
              <details class="hs-coverage">
                <summary>About these results</summary>
                <p v-if="scopeLabel"
                  >A county, state or city lists events whose source gives a
                  point there. A wide hazard, such as a drought, can affect a
                  place its point lies outside, so check the country too. A
                  country also lists every event whose source names it.</p
                >
                <p
                  >Each result is a source record, not a unique incident.
                  Different sources may describe the same incident. Source
                  totals in Layers include resolved or ended events only when
                  Include historical is on. Other event filters do not change
                  them.</p
                >
                <p v-if="mapSummary">
                  {{ mapSummary.pointEvents }} with source points ·
                  {{ mapSummary.boundaryEvents }} with
                  {{
                    stateBoundariesState.enabled
                      ? 'jurisdiction references'
                      : 'boundaries'
                  }}
                  ·
                  <template v-if="travelNoticesState.enabled"
                    >{{ travelMappedCount }} with destination flags ·
                  </template>
                  {{ unmappedCount }} list only
                </p>
                <p v-if="mapSummary && wahisRows.length"
                  >{{ mapSummary.wahisOutbreakPoints ?? 0 }} WAHIS outbreak
                  points on map.</p
                >
                <p v-if="layers.includes('GDACS') && snapshot"
                  >GDACS updated
                  {{ utcTime(snapshot.sources.GDACS?.retrievedAt)
                  }}<template v-if="snapshot.sources.GDACS?.unreadableEvents">
                    · {{ snapshot.sources.GDACS.unreadableEvents }} events could
                    not be read</template
                  ></p
                >
                <p v-if="layers.includes('GDACS')"
                  >GDACS scores of 1 or less are hidden. Unknown scores remain
                  visible.</p
                >
                <p
                  v-if="
                    travelNoticesState.snapshot && travelNoticesState.enabled
                  "
                  >{{ TRAVEL_SOURCE_LABEL }}: {{ travelNoticesState.status
                  }}<template v-if="travelNoticesState.snapshot.retrievedAt">
                    · Retrieved
                    {{
                      utcTime(travelNoticesState.snapshot.retrievedAt)
                    }}</template
                  ></p
                >
                <template v-if="wahisCoverage">
                  <h3>WAHIS</h3>
                  <p
                    >{{
                      wahisCoverage.attribution ||
                      'World Organisation for Animal Health (WOAH)'
                    }}.</p
                  >
                  <p>
                    {{
                      wahisCutoff
                        ? 'Structured public export'
                        : 'Public source export'
                    }}
                    dated {{ wahisCoverage.exportDate || 'unknown' }}.
                    <template v-if="wahisCutoff"
                      >Outbreak date cutoff {{ wahisCutoff }}.</template
                    >
                  </p>
                  <p
                    >Coverage is partial. HealthScope filters the export to the
                    approved zoonoses and infestations, matches outbreak and
                    report IDs, and uses source-reported coordinates.</p
                  >
                  <p v-if="wahisStatus?.unknownDiseases?.length"
                    >Not shown, because HealthScope does not recognize the
                    disease name:
                    {{ wahisStatus.unknownDiseases.join(', ') }}.</p
                  >
                  <p v-if="wahisCoverage.latestAssociatedReportDate"
                    >Latest associated report in scope
                    {{ wahisCoverage.latestAssociatedReportDate }}.</p
                  >
                  <dl v-if="wahisCoverage.coverageSummary">
                    <dt>Outbreaks held for eligibility</dt
                    ><dd>{{
                      wahisCoverage.coverageSummary.stagedEligibilityHolds ??
                      'Unknown'
                    }}</dd>
                    <dt>Location records held</dt
                    ><dd>{{
                      wahisCoverage.coverageSummary.geometryHolds ?? 'Unknown'
                    }}</dd>
                    <dt>Known outbreak gaps in export</dt
                    ><dd>{{
                      wahisCoverage.coverageSummary.browserOnlyOutbreakGaps ??
                      'Unknown'
                    }}</dd>
                  </dl>
                  <p
                    >The default map shows outbreaks with no reported end date.
                    WAHIS does not state whether they are still active, so their
                    markers are dotted. The history option adds eligible ended
                    outbreaks and outbreaks from resolved events.</p
                  >
                  <p v-if="typeof wahisCoverage.provenance === 'string'">{{
                    wahisCoverage.provenance
                  }}</p>
                  <p
                    v-if="typeof wahisCoverage.activityEvidence === 'string'"
                    >{{ wahisCoverage.activityEvidence }}</p
                  >
                  <p v-if="typeof wahisCoverage.reuseNote === 'string'">{{
                    wahisCoverage.reuseNote
                  }}</p>
                  <p>
                    The World Organisation for Animal Health (WOAH) bears no
                    responsibility for the integrity or accuracy of the data
                    contained herein, in particular due, but not limited to, any
                    deletion, manipulation, or reformatting of data that may
                    have occurred beyond its control
                  </p>
                  <a
                    v-if="officialUrl(wahisCoverage.termsUrl)"
                    :href="officialUrl(wahisCoverage.termsUrl)"
                    target="_blank"
                    rel="noopener noreferrer"
                    >WAHIS terms of use</a
                  >
                </template>
                <template v-if="snapshot?.sources.GDACS">
                  <h3>GDACS</h3>
                  <p>{{ snapshot.sources.GDACS.attribution }}.</p>
                  <p>
                    Query window
                    {{ snapshot.sources.GDACS.fromDate || 'unknown' }} through
                    {{ snapshot.sources.GDACS.toDate || 'unknown' }},
                    {{
                      snapshot.sources.GDACS.alertLevelsQueried?.join(
                        ' and ',
                      ) || 'all'
                    }}
                    alert levels. Coverage may omit ongoing events. Lifecycle
                    remains unconfirmed.
                  </p>
                  <p v-if="snapshot.sources.GDACS.hazardsQueried?.length">{{
                    snapshot.sources.GDACS.hazardsQueried.join(' · ')
                  }}</p>
                  <p v-if="snapshot.sources.GDACS.metadataRetrievedAt"
                    >Scores retrieved
                    {{ utcTime(snapshot.sources.GDACS.metadataRetrievedAt) }}
                    for matching event and episode revisions.</p
                  >
                  <p
                    >GDACS representative points use source coordinates for
                    matching event and episode revisions. Geometry retrieved
                    {{ utcTime(snapshot.sources.GDACS.pointRetrievedAt) }}.</p
                  >
                </template>
                <template v-if="travelNoticesState.enabled">
                  <h3>{{ TRAVEL_SOURCE_LABEL }}</h3>
                  <p>{{ TRAVEL_LIMITATIONS }}</p>
                  <a
                    href="https://wwwnc.cdc.gov/travel/notices"
                    target="_blank"
                    rel="noopener noreferrer"
                    >Official CDC notices</a
                  >
                </template>
                <template v-if="!desktop">
                  <h3>Map key</h3>
                  <MapKey :use="mapKeyUse" />
                </template>
                <p>Events without supported map geometry remain in the list.</p>
                <p v-if="!stateBoundariesState.enabled"
                  >GDACS events in the same jurisdiction share its outline.</p
                >
                <p
                  >Simplified Natural Earth de facto boundaries, published in
                  2022. Bundled source files matched upstream on Dec 4, 2026.
                  These reference outlines do not define legal borders.</p
                >
                <a
                  href="https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-0-countries/"
                  target="_blank"
                  rel="noopener noreferrer"
                  >Natural Earth boundary documentation</a
                >
              </details>
            </div>

            <Teleport
              :to="detailOutlet || 'body'"
              :disabled="!desktop || !detailOutlet"
            >
              <section
                v-if="markerChoices.length"
                v-show="!desktop || detailKind === 'event'"
                ref="markerChooser"
                class="hs-section hs-marker-chooser"
                tabindex="-1"
                aria-labelledby="hs-marker-chooser-title"
                @keydown.esc.stop="closeMarkerChooser"
              >
                <div class="hs-detail-header">
                  <h2 id="hs-marker-chooser-title">{{
                    markerOutbreakCount
                      ? `${markerChoices.length} map entries from ${markerEventCount} source events`
                      : clusterCounts.length
                        ? `${markerChoices.length} source records at this zoom`
                        : 'Choose an overlapping event'
                  }}</h2>
                  <UiButton
                    type="button"
                    class="hs-action"
                    @click="closeMarkerChooser"
                    >Dismiss</UiButton
                  >
                </div>
                <ul
                  v-if="clusterCounts.length"
                  class="hs-cluster-topics"
                  :aria-label="
                    markerOutbreakCount
                      ? 'Map entries by topic'
                      : 'Records by topic'
                  "
                >
                  <li v-for="{ topic, count } in clusterCounts" :key="topic.id">
                    <TopicGlyph :topic="topic" />
                    <span>{{ topic.label }}</span>
                    <span class="hs-count">{{ count }}</span>
                  </li>
                </ul>
                <UiButton
                  v-if="clusterCounts.length"
                  type="button"
                  class="hs-action hs-cluster-scope"
                  @click="showClusterEvents"
                  >Show records in Events</UiButton
                >
                <ul
                  class="hs-records"
                  :aria-label="
                    markerOutbreakCount
                      ? 'Map entries on this marker'
                      : 'Source records on this marker'
                  "
                >
                  <li
                    v-for="marker in markerChoices"
                    :key="markerChoiceId(marker)"
                  >
                    <UiButton type="button" @click="select(marker.key, marker)">
                      <TopicGlyph
                        :topic="eventGlyph(visibleByKey.get(marker.key))"
                      />
                      <span class="hs-row-title"
                        >{{ visibleByKey.get(marker.key).title
                        }}<template v-if="marker.outbreakId">
                          · Outbreak {{ marker.outbreakId }}</template
                        ></span
                      >
                      <span class="hs-row-meta"
                        >{{ marker.key }} ·
                        {{ visibleByKey.get(marker.key).status }}</span
                      >
                      <span class="hs-muted">{{
                        locationNames(visibleByKey.get(marker.key))
                      }}</span>
                    </UiButton>
                  </li>
                </ul>
              </section>
            </Teleport>

            <ul
              v-if="rows.length"
              ref="list"
              class="hs-records"
              aria-label="HealthScope event source records"
            >
              <li v-for="row in rows" :key="row.key">
                <UiButton
                  type="button"
                  :data-event-key="row.key"
                  :pressed="
                    row.notice
                      ? selectedTravelId === row.notice.id
                      : selectedKey === row.key
                  "
                  @click="select(row.key)"
                >
                  <TopicGlyph :topic="eventGlyph(row)" />
                  <span class="hs-row-title"
                    >{{ row.title
                    }}<span v-if="row.subtype"> · {{ row.subtype }}</span></span
                  >
                  <span class="hs-row-meta"
                    >{{
                      row.notice
                        ? TRAVEL_SOURCE_LABEL
                        : `${row.source} ${row.eventId}`
                    }}
                    · {{ row.status
                    }}<span v-if="row.historical"> · Historical</span
                    ><span v-if="row.source === 'GDACS'">
                      · {{ gdacsScoreLabel(row) }}</span
                    ><span
                      v-if="row.notice"
                      class="hs-event-level"
                      :style="{
                        '--level-color': LEVELS[row.notice.level].color,
                      }"
                    >
                      · Level {{ row.notice.level }}</span
                    ></span
                  >
                  <span class="hs-muted">{{ locationNames(row) }}</span>
                </UiButton>
              </li>
            </ul>
            <div v-else class="hs-section" role="status">
              <p>{{
                !eventSources.length
                  ? 'Select a source layer to view events.'
                  : scopeLabel
                    ? `No events listed for: ${scopeLabel}.`
                    : 'No events match these filters.'
              }}</p>
              <UiButton
                v-if="widerScope"
                type="button"
                class="hs-action hs-wider-scope"
                @click="scopeId = widerScope.id"
                >Show {{ widerScope.label }} ({{ widerScope.count }})</UiButton
              >
            </div>

            <Teleport
              :to="detailOutlet || 'body'"
              :disabled="!desktop || !detailOutlet"
            >
              <TravelNotices
                v-if="detailKind === 'travel' && travelNoticesState.selection"
                :focus-extent="mapContext?.focus"
                @cleared="clearTravelSelection"
              />
              <section
                v-if="selected"
                v-show="
                  !desktop || (detailKind === 'event' && !markerChoices.length)
                "
                ref="details"
                tabindex="-1"
                class="hs-section hs-details"
                aria-labelledby="hs-detail-title"
              >
                <div class="hs-detail-header">
                  <h2 id="hs-detail-title"
                    >{{ selected.title
                    }}<span v-if="selected.subtype">
                      · {{ selected.subtype }}</span
                    ></h2
                  >
                  <UiButton
                    type="button"
                    class="hs-action"
                    @click="clearSelection"
                    >Clear selection</UiButton
                  >
                </div>
                <p class="hs-detail-topic"
                  ><TopicGlyph :topic="eventGlyph(selected)" />{{
                    eventTopic(selected).label
                  }}</p
                >
                <p class="hs-row-meta"
                  >{{ selected.key }} · {{ selected.status
                  }}<span v-if="selected.historical"> · Historical</span></p
                >

                <h3>Location</h3>
                <p>{{ locationNames(selected) }}</p>
                <template v-if="selectedWahis">
                  <p v-if="wahisHistoryHidden" class="hs-muted"
                    >Use Include historical to see ended outbreaks.</p
                  >
                  <p v-if="!visibleOutbreaks.length" class="hs-muted"
                    >This view has no displayable source-reported coordinates
                    for this event.</p
                  >
                  <label
                    v-if="visibleOutbreaks.length > 1"
                    class="hs-location-picker"
                    >WAHIS outbreak
                    <select v-model="selectedOutbreakId">
                      <option
                        v-for="point in visibleOutbreaks"
                        :key="point.outbreakId"
                        :value="point.outbreakId"
                      >
                        Outbreak {{ point.outbreakId }} ·
                        {{ wahisOutbreakActivity(selected, point) }}
                      </option>
                    </select>
                  </label>
                  <template v-if="selectedOutbreak">
                    <p
                      v-if="selectedOutbreak.activityState === 'uncertain'"
                      class="hs-muted"
                      >WAHIS reports no end date for this outbreak and does not
                      confirm that it is still active.</p
                    >
                    <p
                      v-if="selectedOutbreak.observedInLatestExport === false"
                      class="hs-muted"
                      >This outbreak was last seen in an earlier export. Current
                      coverage is incomplete.</p
                    >
                    <dl>
                      <template
                        v-for="fact in selectedOutbreakFacts"
                        :key="fact.label"
                      >
                        <dt>{{ fact.label }}</dt
                        ><dd>{{ fact.value }}</dd>
                      </template>
                      <template
                        v-if="
                          Array.isArray(selectedOutbreak.reportedSpecies) &&
                          selectedOutbreak.reportedSpecies.length
                        "
                      >
                        <dt>Reported species</dt
                        ><dd>{{
                          selectedOutbreak.reportedSpecies.join(' · ')
                        }}</dd>
                      </template>
                    </dl>
                    <details
                      v-if="
                        Array.isArray(selectedOutbreak.reportAssociations) &&
                        selectedOutbreak.reportAssociations.length
                      "
                    >
                      <summary
                        >Associated WAHIS reports ({{
                          selectedOutbreak.reportAssociations.length
                        }})</summary
                      >
                      <ul>
                        <li
                          v-for="(
                            report, index
                          ) in selectedOutbreak.reportAssociations"
                          :key="report?.reportId ?? index"
                        >
                          Report {{ report?.reportId ?? 'unknown'
                          }}<span v-if="report?.reportType">
                            · {{ report.reportType }}</span
                          ><span v-if="report?.reportingDate">
                            · {{ report.reportingDate }}</span
                          >
                          <span v-if="report?.eventClosingDate">
                            · Reported closure date
                            {{ report.eventClosingDate }}</span
                          >
                          <span
                            v-if="
                              Array.isArray(report?.sourceExcelRows) &&
                              report.sourceExcelRows.length
                            "
                          >
                            · Export rows
                            {{ report.sourceExcelRows.join(', ') }}</span
                          >
                        </li>
                      </ul>
                    </details>
                  </template>
                </template>
                <template v-else-if="selected.sourcePoints.length">
                  <p v-if="selected.source === 'GDACS'" class="hs-muted"
                    >GDACS uses centroids to represent locations. The points do
                    not show the area affected.</p
                  >
                  <details
                    v-for="(point, index) in selected.sourcePoints"
                    :key="index"
                    :open="selected.sourcePoints.length === 1"
                  >
                    <summary
                      >Source point<span v-if="point.episodeId">
                        · Episode {{ point.episodeId }}</span
                      ></summary
                    >
                    <dl>
                      <dt>Latitude, longitude</dt
                      ><dd>{{ point.latitude }}, {{ point.longitude }}</dd>
                      <dt>Source geometry</dt
                      ><dd>{{
                        point.sourceGeometryLabel ||
                        point.sourceGeometryClass ||
                        'Point'
                      }}</dd>
                      <dt>Geometry retrieved</dt
                      ><dd>{{
                        utcTime(
                          point.retrievedAt ?? sourceInfo.pointRetrievedAt,
                        )
                      }}</dd>
                    </dl>
                    <ul v-if="point.retrievalUrls?.length">
                      <li
                        v-for="(url, page) in point.retrievalUrls"
                        :key="page"
                      >
                        <a
                          v-if="officialUrl(url)"
                          :href="officialUrl(url)"
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          GDACS geometry response<span
                            v-if="point.retrievalUrls.length > 1"
                          >
                            {{ page + 1 }}</span
                          >
                        </a>
                      </li>
                    </ul>
                  </details>
                </template>
                <p v-else-if="mapLocation" class="hs-muted"
                  >The boundary shows the reported jurisdiction. The event
                  location within it is unknown.</p
                >
                <p
                  v-else-if="mapSummary && !locationUnknown(selected)"
                  class="hs-muted"
                  >This source location has no supported map geometry in the
                  snapshot.</p
                >
                <label
                  v-if="!selectedWahis && mappedLocations.length > 1"
                  class="hs-location-picker"
                  >Map location
                  <select v-model.number="locationIndex">
                    <option
                      v-for="(item, index) in mappedLocations"
                      :key="index"
                      :value="index"
                      >{{ item.name }}</option
                    >
                  </select>
                </label>
                <UiButton
                  v-if="mapLocation"
                  type="button"
                  class="hs-action"
                  @click="focusOnMap"
                  >Focus map</UiButton
                >
                <p v-if="focusError" class="hs-muted" role="status"
                  >Map navigation is unavailable in the current globe mode.</p
                >

                <h3>Source details</h3>
                <dl>
                  <dt>Source</dt
                  ><dd>{{ sourceInfo.attribution || selected.source }}</dd>
                  <dt>Source status evidence</dt
                  ><dd>{{ selected.statusEvidence || 'Unknown' }}</dd>
                  <template v-if="selected.source === 'GDACS'">
                    <dt>Event alert score</dt>
                    <dd>{{ gdacsScoreLabel(selected) }}</dd>
                  </template>
                  <dt>Publication or update</dt
                  ><dd>{{ utcTime(selected.publicationUpdateTime) }}</dd>
                  <dt>Snapshot retrieved</dt
                  ><dd>{{ utcTime(sourceInfo.retrievedAt) }}</dd>
                  <template v-if="selected.source === 'WAHIS'">
                    <dt>WAHIS event ID</dt
                    ><dd>{{ selected.eventId ?? 'Unknown' }}</dd>
                    <template v-if="wahisStatusAsOf">
                      <dt>Source status as of</dt><dd>{{ wahisStatusAsOf }}</dd>
                    </template>
                    <template v-if="selected.sourceCoverage">
                      <dt>Structured export date</dt
                      ><dd>{{
                        selected.sourceCoverage.exportDate || 'Unknown'
                      }}</dd>
                      <dt>Outbreak date cutoff</dt
                      ><dd>{{
                        selected.sourceCoverage.eligibilityCutoff || 'Unknown'
                      }}</dd>
                      <dt>Eligible outbreaks</dt
                      ><dd>{{
                        selected.sourceCoverage.eligibleOutbreakCount ??
                        'Unknown'
                      }}</dd>
                      <template
                        v-if="selected.sourceCoverage.eligibilityHoldCount"
                      >
                        <dt>Eligibility holds</dt
                        ><dd>{{
                          selected.sourceCoverage.eligibilityHoldCount
                        }}</dd>
                      </template>
                      <template v-if="selected.sourceCoverage.heldPointCount">
                        <dt>Location holds</dt
                        ><dd>{{ selected.sourceCoverage.heldPointCount }}</dd>
                      </template>
                      <template
                        v-if="
                          selected.sourceCoverage.missingBrowserOutbreakCount
                        "
                      >
                        <dt>Outbreaks missing from the export</dt
                        ><dd>{{
                          selected.sourceCoverage.missingBrowserOutbreakCount
                        }}</dd>
                      </template>
                    </template>
                    <dt>Report</dt
                    ><dd
                      >{{ selected.reportId ?? 'Unknown' }} ·
                      {{ selected.reportStatus || 'Unknown' }}</dd
                    >
                    <dt>Event start, export</dt
                    ><dd>{{ selected.onsetRaw || 'Unknown' }}</dd>
                    <template v-if="selected.onsetUi">
                      <dt>Event start, source UI</dt
                      ><dd>{{ selected.onsetUi }}</dd>
                    </template>
                    <dt>Submission, export</dt
                    ><dd>{{ selected.submissionRaw || 'Unknown' }}</dd>
                  </template>
                </dl>
                <p
                  v-if="
                    selectedWahis &&
                    !sourceCoverageWarnings.length &&
                    selected.sourceCoverage?.observedInLatestExport === false
                  "
                  class="hs-muted"
                  >This event was last seen in an earlier source view. Its
                  current outbreak coverage is unconfirmed.</p
                >
                <ul
                  v-if="sourceCoverageWarnings.length"
                  class="hs-muted"
                  aria-label="WAHIS coverage warnings"
                >
                  <li
                    v-for="warning in sourceCoverageWarnings"
                    :key="warning"
                    >{{ warning }}</li
                  >
                </ul>
                <p v-if="selected.dateDiscrepancy" class="hs-muted"
                  >The source UI and export report different start dates. Both
                  values are shown.</p
                >
                <a
                  v-if="
                    selected.source === 'WAHIS' &&
                    officialUrl(selected.sourceLink)
                  "
                  :href="officialUrl(selected.sourceLink)"
                  target="_blank"
                  rel="noopener noreferrer"
                  >Open official WAHIS source record</a
                >
                <a
                  v-else-if="selectedWahis"
                  href="https://wahis.woah.org/#/event-management"
                  target="_blank"
                  rel="noopener noreferrer"
                  >Browse official WAHIS events</a
                >

                <template
                  v-if="
                    selected.source === 'GDACS' && selected.observations.length
                  "
                >
                  <p class="hs-muted"
                    ><span v-if="!selected.historical"
                      >GDACS lifecycle is unconfirmed. </span
                    >Episode dates and flags are shown as reported.</p
                  >
                  <details
                    v-for="(item, index) in selected.observations"
                    :key="index"
                    :open="selected.observations.length === 1"
                  >
                    <summary
                      >GDACS episode {{ item.episodeId ?? 'Unknown' }}</summary
                    >
                    <dl>
                      <dt>Alert, event / episode</dt
                      ><dd
                        >{{ item.sourceAlertLevel ?? 'Unknown' }} /
                        {{ item.sourceEpisodeAlertLevel ?? 'Unknown' }}</dd
                      >
                      <dt>Source agency</dt
                      ><dd>{{ item.sourceAgency ?? 'Unknown' }}</dd>
                      <dt>Provider ID</dt
                      ><dd>{{ item.sourceProviderId ?? 'Unknown' }}</dd>
                      <dt>Country label, raw</dt
                      ><dd>{{ item.countryLabelRaw || 'Unknown' }}</dd>
                      <dt>From date, raw</dt
                      ><dd>{{ item.fromDateRaw ?? 'Unknown' }}</dd>
                      <dt>To date, raw</dt
                      ><dd>{{ item.toDateRaw ?? 'Unknown' }}</dd>
                      <dt>Modified date, raw</dt
                      ><dd>{{ item.modifiedDateRaw ?? 'Unknown' }}</dd>
                      <dt>Current flag, raw</dt
                      ><dd>{{ item.sourceCurrentFlag ?? 'Unknown' }}</dd>
                      <dt>Temporary flag, raw</dt
                      ><dd>{{ item.sourceTemporaryFlag ?? 'Unknown' }}</dd>
                    </dl>
                    <a
                      v-if="officialUrl(item.sourceLink)"
                      :href="officialUrl(item.sourceLink)"
                      target="_blank"
                      rel="noopener noreferrer"
                      >Open official GDACS report</a
                    >
                  </details>
                </template>
              </section>
            </Teleport>
          </template>
        </section>

        <section
          v-show="desktop && activeTab === 'details'"
          id="hs-panel-details"
          role="tabpanel"
          aria-labelledby="hs-tab-details"
        >
          <div ref="detailOutlet" class="hs-detail-outlet"></div>
          <div v-if="!hasDetails" class="hs-section hs-no-details">
            <p>Nothing is selected yet.</p>
            <p class="hs-muted"
              >Select a symbol on the map, or choose an event from the list, to
              see its facts and source here.</p
            >
            <UiButton
              type="button"
              class="hs-action"
              @click="showTab('events', true)"
              >See events</UiButton
            >
          </div>
        </section>
      </div>
    </div>
  </aside>
</template>

<style scoped src="./local-pilot.css"></style>
