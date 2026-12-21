import { cameraOf, drawOf } from '../render/rendererOf.js';
import { fromDegrees } from '../geo/ellipsoid.js';
import { cssColor } from '../render/color.js';
import { governorRequestRender } from '../renderGovernor.js';
import { inputFor } from '../input/dispatcher.js';
import {
  clickCard,
  registerPickOwner,
  unregisterPickOwner,
  resolvePickId,
} from '../data/pickRegistry.js';
import { FRA_LAYERS, fraRailState, railFeatureName } from './fraRailState.js';

export function fraViewportBounds(rectangle) {
  if (!rectangle) return null;
  const { west, south, east, north } = rectangle;
  if (
    ![west, south, east, north].every(Number.isFinite) ||
    west >= east ||
    south >= north ||
    east - west > 3 ||
    north - south > 3
  )
    return null;
  // Round outward, retaining the complete requested viewport and enabling reuse.
  const floor = (n) => Math.floor(n * 100) / 100;
  const ceil = (n) => Math.ceil(n * 100) / 100;
  const bounds = [floor(west), floor(south), ceil(east), ceil(north)];
  return bounds[2] - bounds[0] <= 3 && bounds[3] - bounds[1] <= 3
    ? bounds.join(',')
    : null;
}

/** Optional context only; construction/init perform no network requests. */
export function createFraRailLayer(
  definition,
  {
    fetchImpl = fetch,
    state = fraRailState,
    renderer = { cameraOf, drawOf, inputFor },
    render = governorRequestRender,
  } = {},
) {
  const { id, kind, name, color } = definition;
  let camera,
    lines,
    active = false,
    timer,
    request,
    key = null,
    snapshot = null,
    status = 'Off',
    listeners = [],
    jumping = false;
  const records = new Map();
  let dataManager;
  const publish = () => {
    state[kind] = { enabled: active, status, snapshot };
    dataManager?.refreshLayerStats(id);
  };
  const clearSelection = () => {
    if (state.selection?.kind === kind) state.selection = null;
  };
  function clearDrawing(retainSelection = false) {
    lines?.clear();
    records.clear();
    if (!retainSelection) clearSelection();
    render('fra-rail-clear');
  }
  function cancel() {
    request?.abort();
    request = null;
    clearTimeout(timer);
  }
  function select(feature) {
    state.selection = { kind, name, feature, snapshot };
  }
  async function load() {
    if (!active || jumping) return;
    const bounds = fraViewportBounds(camera.viewRectangle());
    if (!bounds || camera.pose().height > 200_000) {
      cancel();
      clearDrawing();
      key = null;
      snapshot = null;
      status = 'Zoom in to see FRA rail infrastructure';
      publish();
      return;
    }
    if (bounds === key) return;
    cancel();
    key = null;
    const controller = new AbortController();
    request = controller;
    // An old area is never shown as the current area's completed result.
    clearDrawing(true);
    snapshot = null;
    status = 'Loading FRA infrastructure';
    publish();
    try {
      const response = await fetchImpl(
        `/api/healthscope/fra-rail/${kind}?${new URLSearchParams({ bounds })}`,
        {
          headers: { 'X-HealthScope-Local-Pilot': '1' },
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(65_000),
          ]),
        },
      );
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error || 'FRA rail data unavailable');
      if (request !== controller || !active) return;
      if (
        data.kind !== kind ||
        data.complete !== true ||
        !Array.isArray(data.features)
      )
        throw new Error('Incomplete FRA response');
      const items = [];
      for (const feature of data.features) {
        for (const [part, path] of feature.paths.entries()) {
          const itemId = `${id}:${feature.id}:${part}`;
          records.set(itemId, feature);
          items.push({
            id: itemId,
            positions: path.map(([lon, lat]) => fromDegrees(lon, lat)),
            mode: 'draped',
            widthPx: kind === 'yards' ? 7 : 5,
            style: {
              kind: 'solid',
              color: cssColor(color),
              // One material/pass keeps the casing behind its color and gives
              // the entire stroke one pick identity. Separate ground lines can
              // be reordered by the renderer's batching and cover one another.
              outline: {
                color: cssColor(kind === 'yards' ? '#FFFFFF' : '#101820'),
                widthPx: 3,
              },
            },
          });
        }
      }
      lines.set(items);
      snapshot = data;
      if (state.selection?.kind === kind) {
        const retained = data.features.find(
          (feature) => feature.id === state.selection.feature.id,
        );
        if (retained) select(retained);
        else clearSelection();
      }
      key = bounds;
      status = data.stale
        ? 'Stale cached retrieval; source unavailable'
        : data.count
          ? 'Reference infrastructure in this view'
          : 'No mapped features returned for this view; completeness is not established';
      publish();
      render('fra-rail-loaded');
    } catch (error) {
      if (request !== controller || !active) return;
      clearSelection();
      key = null;
      status =
        error.name === 'TimeoutError'
          ? 'FRA retrieval timed out; move the map or toggle to retry'
          : `${error.message}; move the map or toggle to retry`;
      publish();
    }
  }
  const schedule = () => {
    clearTimeout(timer);
    if (active && !jumping) timer = setTimeout(load, 300);
  };
  return {
    id,
    name,
    source: 'FRA / BTS · reference infrastructure',
    describeHealthScopePick(hit) {
      const feature = active && records.get(resolvePickId(hit));
      return feature
        ? {
            id: feature.id,
            title: railFeatureName(feature, kind),
            source: name,
            description:
              'FRA / BTS reference infrastructure; current operations are not established.',
            open: () => {
              if (active && [...records.values()].includes(feature))
                select(feature);
            },
          }
        : null;
    },
    updateInterval: 600_000,
    attachDataManager(manager) {
      dataManager = manager;
    },
    init(viewer) {
      camera = renderer.cameraOf(viewer);
      lines = renderer
        .drawOf(viewer)
        .lines({ id, clampTo: 'both', pickable: true });
      this.viewer = viewer;
    },
    enable() {
      if (active) return;
      active = true;
      publish();
      registerPickOwner(id, (picked) => records.has(picked));
      listeners = [
        camera.on('moveEnd', schedule),
        camera.on('changed', schedule, { threshold: 0.05 }),
        renderer.inputFor(this.viewer).onClick((event) => {
          if (!active || clickCard(event)) return;
          const feature = records.get(
            resolvePickId(event.hit ?? event.drawHit),
          );
          if (feature) select(feature);
        }),
      ];
      schedule();
    },
    disable() {
      active = false;
      cancel();
      listeners.forEach((remove) => remove());
      listeners = [];
      unregisterPickOwner(id);
      clearDrawing();
      key = null;
      snapshot = null;
      status = 'Off';
      publish();
    },
    destroy() {
      this.disable();
      lines?.dispose();
    },
    update() {
      key = null;
      return load();
    },
    beginWorldJump() {
      jumping = true;
      cancel();
      clearDrawing();
      key = null;
    },
    endWorldJump() {
      jumping = false;
      schedule();
    },
    getStats() {
      return {
        count: snapshot?.count ?? 0,
        loading: status.startsWith('Loading'),
        loadingLabel: status,
        status: status.startsWith('Zoom')
          ? 'zoom-in'
          : snapshot?.stale
            ? 'stale'
            : snapshot
              ? 'mapped'
              : active
                ? 'unavailable'
                : 'idle',
        statusMessage: status,
        error:
          active &&
          !snapshot &&
          !status.startsWith('Zoom') &&
          !status.startsWith('Loading')
            ? status
            : null,
        stale: Boolean(snapshot?.stale),
        source: `FRA / BTS · source ${snapshot?.sourceDate || 'Unknown'}`,
        lastUpdate: snapshot?.retrievedAt
          ? Date.parse(snapshot.retrievedAt)
          : null,
      };
    },
  };
}

export const createFraRailLayers = () =>
  FRA_LAYERS.map((definition) => createFraRailLayer(definition));
