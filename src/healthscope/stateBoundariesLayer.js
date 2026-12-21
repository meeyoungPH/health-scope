import { registerDynamicCredit } from '../data/dataCredits.js';
import {
  registerPickOwner,
  resolvePickId,
  unregisterPickOwner,
} from '../data/pickRegistry.js';
import { cameraOf, canvasOf, drawOf, findQuery } from '../render/rendererOf.js';
import { governorRequestRender } from '../renderGovernor.js';
import {
  coversStateBoundaryView,
  prepareStateBoundaryView,
  stateBoundariesViewport,
  yieldToMap,
} from './stateBoundariesModel.js';
import {
  STATE_BOUNDARY_DATE,
  STATE_BOUNDARY_EDITION,
  STATE_BOUNDARY_ID,
  STATE_BOUNDARY_NAME,
  STATE_BOUNDARY_PUBLISHER,
  STATE_LSIB_URL,
  STATE_WORLD_POLYGONS_URL,
  stateBoundariesState,
} from './stateBoundariesState.js';

const ENDPOINT = '/api/healthscope/state-boundaries';
const IMAGERY_ONLY = new Set(['esri-imagery', 'bing-aerial']);
const SOURCE = `U.S. Department of State · LSIB ${STATE_BOUNDARY_EDITION} / World Polygons ${STATE_BOUNDARY_EDITION} beta`;
const CREDIT = {
  key: STATE_BOUNDARY_ID,
  html: `${STATE_BOUNDARY_PUBLISHER}. <a href="${STATE_LSIB_URL}" target="_blank" rel="noopener">LSIB ${STATE_BOUNDARY_EDITION}</a> and <a href="${STATE_WORLD_POLYGONS_URL}" target="_blank" rel="noopener">World Polygons ${STATE_BOUNDARY_EDITION} beta</a>, published ${STATE_BOUNDARY_DATE}.`,
};
const COARSER_DETAIL = {
  local: new Set(['regional', 'world']),
  regional: new Set(['world']),
  world: new Set(),
};
const DRAW_BATCH_PARTS = 900;
const DRAW_BATCH_VERTICES = 48_000;

function* drawBatches(items) {
  let start = 0;
  let vertices = 0;
  for (const [index, item] of items.entries()) {
    const size =
      item.positions?.length ??
      item.geometry.rings.reduce((count, ring) => count + ring.length, 0);
    if (
      index > start &&
      (index - start === DRAW_BATCH_PARTS ||
        vertices + size > DRAW_BATCH_VERTICES)
    ) {
      yield items.slice(start, index);
      start = index;
      vertices = 0;
    }
    vertices += size;
  }
  if (start < items.length) yield items.slice(start);
}

function labelPosition(paths, title, query, canvas) {
  if (!query || !canvas) return null;
  const { clientWidth: width, clientHeight: height } = canvas;
  // Estimate room for the full label and use only an on-screen, contiguous
  // portion of the source line. The host additionally handles collisions.
  const textWidth = title.length * 7 + 20;
  if (textWidth > width / 2) return null;
  let bestSpan = textWidth;
  let anchor = null;
  for (const path of paths) {
    const last = path.length - 1;
    const stride = Math.max(1, Math.floor(last / 24));
    let previous = null;
    let projectedLength = 0;
    let visible = [];
    for (let index = 0; ; index = Math.min(index + stride, last)) {
      const position = path[index];
      const point = query.project(position);
      if (
        !point ||
        query.isOccluded(position) ||
        point.x < 4 ||
        point.x > width - 4 ||
        point.y < 4 ||
        point.y > height - 4
      ) {
        previous = null;
        projectedLength = 0;
        visible = [];
      } else {
        if (previous)
          projectedLength += Math.hypot(
            point.x - previous.x,
            point.y - previous.y,
          );
        previous = point;
        visible.push(position);
        if (projectedLength > bestSpan) {
          bestSpan = projectedLength;
          anchor = visible[Math.floor((visible.length - 1) / 2)];
        }
      }
      if (index === last) break;
    }
  }
  return anchor;
}

/** Optional reference layer with camera-bounded loading and an imagery guard. */
export function createStateBoundariesLayer({
  overlayHost,
  fetchImpl = fetch,
  state = stateBoundariesState,
  renderer = { cameraOf, canvasOf, drawOf, findQuery },
  render = governorRequestRender,
  credit = registerDynamicCredit,
  settleDelay = 220,
} = {}) {
  let viewer,
    camera,
    mapStack,
    dataManager,
    lease,
    leaseGeneration,
    unsubscribe,
    timer;
  let sets = [];
  let listeners = [];
  let active = false;
  let activation = 0;
  let jumping = false;
  let request = null;
  let requestedView = null;
  let snapshot = null;
  let viewData = null;
  let picks = new Map();
  let phase = 'off';
  let message = '';
  let temporaryBasemap = false;

  function publish(nextPhase, nextMessage) {
    phase = nextPhase;
    message = nextMessage;
    Object.assign(state, { enabled: active, phase, message, temporaryBasemap });
    dataManager?.refreshLayerStats(STATE_BOUNDARY_ID);
  }

  function hasSafeBasemap() {
    return IMAGERY_ONLY.has(mapStack?.getActiveId());
  }

  function paintLabels() {
    if (!viewData || !overlayHost) return;
    const query = renderer.findQuery(viewer);
    const canvas = renderer.canvasOf(viewer);
    const entries = [];
    for (const { id, rank, title, paths } of viewData.labels) {
      const position = labelPosition(paths, title, query, canvas);
      if (position)
        entries.push({
          id,
          title,
          position,
          variant: 'label',
          priority: 4 - rank,
          collisionGroup: 'ambient-label',
          paintLane: 'ambient-label',
          interactive: false,
          horizonCull: true,
          verticalOnly: true,
          placement: 'above',
          gapPx: 4,
        });
    }
    overlayHost.setEntries(STATE_BOUNDARY_ID, entries, {
      cohortLimit: 36,
      collisionCapacity: 22,
      moving: false,
    });
  }

  function clearDrawing() {
    if (!viewData && !sets.length) return;
    viewData = null;
    snapshot = null;
    picks.clear();
    sets.forEach((set) => set.dispose());
    sets = [];
    overlayHost?.clearSource(STATE_BOUNDARY_ID);
    render('state-boundaries-clear');
  }

  async function drawView(prepared, signal) {
    const draw = renderer.drawOf(viewer);
    for (const kind of ['countries', 'shorelines', 'lines']) {
      let index = 0;
      for (const batch of drawBatches(prepared[kind])) {
        signal.throwIfAborted();
        const spec = {
          id: `${STATE_BOUNDARY_ID}:${kind}${index ? `:${index}` : ''}`,
          pickable: kind !== 'shorelines',
          show: false,
        };
        const set = kind === 'countries' ? draw.shapes(spec) : draw.lines(spec);
        sets.push(set);
        set.set(batch);
        index++;
        await yieldToMap();
      }
    }
  }

  function revealView(prepared) {
    sets.forEach((set) => {
      set.show = true;
    });
    picks = prepared.picks;
    viewData = prepared;
    paintLabels();
    credit(viewer, CREDIT);
    render('state-boundaries-loaded');
  }

  function cancel() {
    clearTimeout(timer);
    request?.abort();
    request = null;
    requestedView = null;
  }

  function holdForBasemap() {
    cancel();
    clearDrawing();
    publish(
      'blocked',
      'Choose Esri Satellite or Bing Aerial to show State Department boundaries.',
    );
  }

  async function fetchView(view, signal) {
    const params = new URLSearchParams({
      bounds: view.bounds.join(','),
      detail: view.detail,
    });
    const response = await fetchImpl(`${ENDPOINT}?${params}`, {
      headers: { 'X-HealthScope-Local-Pilot': '1' },
      signal,
    });
    const data = await response.json().catch(() => null);
    if (
      response.status === 413 &&
      COARSER_DETAIL[view.detail].has(data?.fallbackDetail)
    ) {
      signal.throwIfAborted();
      return fetchView({ ...view, detail: data.fallbackDetail }, signal);
    }
    if (!response.ok) throw new Error('State boundary data unavailable');
    return { data, view };
  }

  async function loadView() {
    if (!active || jumping) return;
    if (!hasSafeBasemap()) return holdForBasemap();
    const view = stateBoundariesViewport(camera.viewRectangle());
    if (coversStateBoundaryView(snapshot?.requested, view)) {
      paintLabels();
      return;
    }
    if (request && coversStateBoundaryView(requestedView, view)) return;
    cancel();
    clearDrawing();
    const controller = new AbortController();
    request = controller;
    requestedView = view;
    publish('loading', 'Loading State Department boundaries…');
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(45_000),
    ]);
    try {
      const { data, view: effectiveView } = await fetchView(view, signal);
      if (request !== controller || !active || jumping) return;
      if (signal.aborted) throw signal.reason;
      if (!hasSafeBasemap()) return holdForBasemap();
      if (
        !coversStateBoundaryView(
          view,
          stateBoundariesViewport(camera.viewRectangle()),
        )
      ) {
        schedule();
        return;
      }
      const prepared = await prepareStateBoundaryView(
        data,
        effectiveView,
        signal,
      );
      await drawView(prepared, signal);
      if (request !== controller || !active || jumping) return;
      if (signal.aborted) throw signal.reason;
      if (!hasSafeBasemap()) return holdForBasemap();
      if (
        !coversStateBoundaryView(
          view,
          stateBoundariesViewport(camera.viewRectangle()),
        )
      ) {
        clearDrawing();
        schedule();
        return;
      }
      revealView(prepared);
      snapshot = { requested: { ...view, bounds: data.bounds } };
      const simplified = effectiveView.detail !== view.detail;
      publish(
        'ready',
        prepared.count
          ? simplified
            ? 'Showing generalized State Department boundaries for this view.'
            : 'Showing State Department boundaries.'
          : 'No State Department boundary features in this view.',
      );
    } catch {
      if (request !== controller || !active) return;
      clearDrawing();
      publish(
        'unavailable',
        'State Department boundaries are unavailable for this view. Move the map or toggle the layer to retry.',
      );
    } finally {
      if (request === controller) {
        request = null;
        requestedView = null;
      }
    }
  }

  function schedule() {
    clearTimeout(timer);
    if (!active || jumping) return;
    timer = setTimeout(loadView, settleDelay);
  }

  function basemapSettled() {
    if (!active) return;
    if (!hasSafeBasemap()) {
      temporaryBasemap = false;
      holdForBasemap();
      return;
    }
    if (
      temporaryBasemap &&
      leaseGeneration !== mapStack.getSwitchGeneration()
    ) {
      temporaryBasemap = false;
      publish(phase, message);
    }
    schedule();
  }

  function configureBasemap() {
    if (hasSafeBasemap()) {
      publish('loading', 'Loading State Department boundaries…');
      schedule();
      return;
    }
    if (!mapStack?.acquireImageryComparison) {
      holdForBasemap();
      return;
    }
    publish(
      'loading',
      'Switching to Esri Satellite for State Department boundaries…',
    );
    try {
      const current = mapStack.acquireImageryComparison({
        owner: STATE_BOUNDARY_NAME,
        switchPolicy: 'esri',
      });
      lease = current;
      leaseGeneration = mapStack.getSwitchGeneration();
      current.ready.then(
        ({ status }) => {
          if (!active || lease !== current) return;
          temporaryBasemap =
            status === 'ready' &&
            hasSafeBasemap() &&
            mapStack.getSwitchGeneration() === leaseGeneration;
          if (hasSafeBasemap()) {
            publish('loading', 'Loading State Department boundaries…');
            schedule();
          } else holdForBasemap();
        },
        () => {
          if (active && lease === current) holdForBasemap();
        },
      );
    } catch {
      holdForBasemap();
    }
  }

  const layer = {
    id: STATE_BOUNDARY_ID,
    name: STATE_BOUNDARY_NAME,
    source: SOURCE,
    attachDataManager(manager) {
      dataManager = manager;
    },
    attachMapStackController(controller) {
      mapStack = controller;
    },
    init(scene) {
      viewer = scene;
      camera = renderer.cameraOf(scene);
    },
    enable() {
      if (active) return;
      active = true;
      activation++;
      registerPickOwner(STATE_BOUNDARY_ID, (id) => picks.has(id));
      listeners = [
        camera.on('moveEnd', schedule),
        camera.on('changed', schedule, { threshold: 0.05 }),
      ];
      unsubscribe = mapStack?.subscribe(basemapSettled);
      configureBasemap();
    },
    disable() {
      active = false;
      unsubscribe?.();
      unsubscribe = null;
      listeners.forEach((remove) => remove());
      listeners = [];
      cancel();
      clearDrawing();
      unregisterPickOwner(STATE_BOUNDARY_ID);
      const release = lease?.release();
      lease = null;
      leaseGeneration = null;
      temporaryBasemap = false;
      publish('off', '');
      return release?.catch(() => {});
    },
    destroy() {
      return layer.disable();
    },
    update() {
      // The manager can finish enabling the switch while data loads and can
      // disable it immediately even if the previous request is still pending.
      if (phase !== 'blocked' && hasSafeBasemap()) schedule();
    },
    beginWorldJump() {
      jumping = true;
      cancel();
      clearDrawing();
    },
    endWorldJump() {
      jumping = false;
      schedule();
    },
    describeHealthScopePick(hit) {
      const item = active && picks.get(resolvePickId(hit));
      if (!item) return null;
      const pickedDuring = activation;
      return {
        ...item,
        isCurrent: () => active && pickedDuring === activation,
      };
    },
    getStats() {
      return {
        count: viewData?.count ?? 0,
        loading: phase === 'loading',
        loadingLabel: message,
        statusMessage: message,
        error: phase === 'unavailable' || phase === 'blocked' ? message : null,
        source: SOURCE,
        sourceVerbatim: true,
      };
    },
  };
  return layer;
}
