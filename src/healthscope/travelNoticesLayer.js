import { watch } from 'vue';
import { drawOf } from '../render/rendererOf.js';
import { governorRequestRender } from '../renderGovernor.js';
import { inputFor } from '../input/dispatcher.js';
import {
  clickCard,
  registerPickOwner,
  unregisterPickOwner,
  resolvePickId,
} from '../data/pickRegistry.js';
import { loadBundledJson } from '../data/bundledJson.js';
import {
  TRAVEL_ID,
  mapTravelNotices,
  filterTravelNotices,
  visibleTravelReferences,
} from './travelNoticesModel.js';
import { travelNoticeFlag } from './travelNoticesFlag.js';
import { travelNoticesState } from './travelNoticesState.js';
import { isTrackingSelectionGesture } from '../data/trackingClickGesture.js';

const COUNTRIES = new URL(
  '../data/local_data/natural_earth/countries.json',
  import.meta.url,
);
export function createTravelNoticesLayer({
  fetchImpl = fetch,
  state = travelNoticesState,
  loadCountries = () => loadBundledJson(COUNTRIES),
  renderer = { drawOf, inputFor },
  render = governorRequestRender,
} = {}) {
  let flags,
    viewer,
    manager,
    active = false,
    request = null,
    listeners = [];
  const markers = new Map();
  const publish = () => manager?.refreshLayerStats(TRAVEL_ID);
  const visibleRecords = () =>
    state.eventView?.records ?? filterTravelNotices(state.records, state);

  function describeHealthScopePick(hit) {
    if (hit?.set !== TRAVEL_ID) return null;
    const id = resolvePickId(hit);
    const marker = markers.get(id);
    if (!marker) return null;
    const count = marker.records.length;
    return {
      id,
      title: marker.name,
      at: marker.point,
      source: 'CDC Travel Health Notices',
      description: `Highest visible CDC level ${marker.level} · ${count} ${count === 1 ? 'notice' : 'notices'}`,
      open() {
        if (markers.get(id) !== marker) return;
        state.selection = {
          destination: marker.name,
          reference: marker.name,
          iso: marker.iso,
          records: marker.records,
        };
      },
    };
  }

  function repaint() {
    state.selection = null;
    markers.clear();
    for (const record of visibleRecords()) {
      for (const reference of visibleTravelReferences(
        record,
        state.eventView?.destination ?? state.destination,
      )) {
        const id = `${TRAVEL_ID}:${reference.iso}`;
        if (!markers.has(id))
          markers.set(id, { ...reference, records: [], level: record.level });
        const marker = markers.get(id);
        if (!marker.records.includes(record)) marker.records.push(record);
        marker.level = Math.max(marker.level, record.level);
      }
    }
    flags?.set(
      [...markers].map(([id, marker]) => ({
        id,
        pos: marker.point,
        height: 'clampGround',
        ...travelNoticeFlag(marker.level, marker.records.length),
        anchor: 'bottom',
        disableDepthTest: 2500,
      })),
    );
    publish();
    render('cdc-travel-notices');
  }
  async function load() {
    if (!active) return;
    request?.abort();
    const controller = new AbortController();
    request = controller;
    state.loading = true;
    state.status = 'Loading CDC Travel Health Notices';
    publish();
    try {
      const [response, countries] = await Promise.all([
        fetchImpl('/api/healthscope/travel-notices', {
          headers: { 'X-HealthScope-Local-Pilot': '1' },
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(90_000),
          ]),
        }),
        loadCountries(),
      ]);
      const snapshot = await response.json();
      if (request !== controller || !active) return;
      if (
        !response.ok ||
        snapshot.complete !== true ||
        !Array.isArray(snapshot.records)
      )
        throw new Error('CDC notice retrieval unavailable or incomplete');
      const records = mapTravelNotices(snapshot.records, countries);
      state.snapshot = snapshot;
      state.records = records;
      state.status = snapshot.stale
        ? snapshot.warning
        : 'Current CDC listing retrieved';
      repaint();
    } catch (error) {
      if (request !== controller || !active) return;
      if (state.snapshot) state.snapshot = { ...state.snapshot, stale: true };
      state.status = state.snapshot
        ? 'Refresh failed; showing previously retrieved notices. Current listing is unconfirmed.'
        : 'CDC notices unavailable; no complete retrieval is available. Toggle the layer to retry.';
    } finally {
      if (request === controller && active) {
        state.loading = false;
        publish();
      }
    }
  }
  return {
    id: TRAVEL_ID,
    name: 'CDC Travel Health Notices',
    source: 'CDC Travelers’ Health',
    updateInterval: 60 * 60_000,
    attachDataManager(value) {
      manager = value;
    },
    init(value) {
      viewer = value;
      flags = renderer
        .drawOf(viewer)
        .icons({ id: TRAVEL_ID, horizonCull: true });
    },
    describeHealthScopePick,
    enable() {
      if (active) return;
      active = true;
      state.enabled = true;
      if (state.snapshot) repaint();
      registerPickOwner(TRAVEL_ID, (id) => markers.has(id));
      listeners = [
        watch(
          () => [
            state.level,
            state.type,
            state.destination,
            state.includeUnlisted,
            state.eventView,
          ],
          repaint,
        ),
        renderer.inputFor(viewer).onClick((event) => {
          if (
            (event.gesture && !isTrackingSelectionGesture(event.gesture)) ||
            clickCard(event)
          )
            return;
          describeHealthScopePick(event.hit ?? event.drawHit)?.open();
        }),
      ];
      load();
    },
    disable() {
      active = false;
      request?.abort();
      request = null;
      listeners.forEach((fn) => fn());
      listeners = [];
      unregisterPickOwner(TRAVEL_ID);
      markers.clear();
      flags?.clear();
      state.enabled = false;
      state.loading = false;
      state.selection = null;
      publish();
      render('cdc-travel-notices-off');
    },
    destroy() {
      this.disable();
      flags?.dispose();
    },
    update: load,
    getStats() {
      return {
        count: active ? visibleRecords().length : 0,
        loading: state.loading,
        loadingLabel: state.loading ? 'Loading CDC notices' : null,
        statusMessage: state.status,
        status: state.snapshot ? 'available' : 'unavailable',
        error:
          state.status.includes('failed') ||
          state.status.includes('unavailable')
            ? state.status
            : null,
        stale: Boolean(state.snapshot?.stale),
        source: 'CDC Travelers’ Health · destination references',
        lastUpdate: state.snapshot?.retrievedAt
          ? Date.parse(state.snapshot.retrievedAt)
          : null,
      };
    },
  };
}
