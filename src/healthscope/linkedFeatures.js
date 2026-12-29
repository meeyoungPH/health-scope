import {
  pickGroundPosition,
  inputFor,
  isPointerFree,
} from '../input/dispatcher.js';
import { isFollowing } from '../data/followed.js';
import { canvasOf, findCamera, findQuery } from '../render/rendererOf.js';
import { resolvePickedContext } from '../data/pickedContext.js';
import { clickCard } from '../data/pickRegistry.js';
import { isTrackingSelectionGesture } from '../data/trackingClickGesture.js';
import { isTrackingClickGesture } from '../data/trackingClickGesture.js';
import { hitTestWorldOverlay } from '../overlays/worldOverlay.js';
import { fromDegrees } from '../geo/index.js';
import { applicationPinia } from '../ui/vueRuntime.js';
import { useEntityCardStore } from '../ui/stores/entityCard.js';
import { linkedFeaturesState as state } from './linkedFeaturesState.js';

/** For the dashboard to lay out what a click opened. */
const SETTLE_MS = 60;

/** Resolve only enabled source features, never a raster pixel or guessed position. */
export function describeLinkedFeature(
  hit,
  position,
  dataManager,
  eventMap,
  clickEvent,
) {
  const imported =
    hit?.set?.startsWith('geo-import:') && hit.meta?.healthScopeFeature;
  if (imported && imported.isCurrent?.())
    return { ...imported, id: `${hit.set}:${hit.id}` };
  const event = eventMap?.describeHealthScopePick?.(hit, position);
  if (event) return { ...event, dedicated: true };
  for (const [layerId, layer] of dataManager?.layers ?? []) {
    if (!dataManager.isEnabled(layerId)) continue;
    const descriptor = layer.module?.describeHealthScopePick?.(
      hit,
      position,
      clickEvent,
    );
    if (descriptor)
      return { ...descriptor, layerId, dedicated: Boolean(descriptor.open) };
  }
  let identity;
  const overlay = hit?.overlay;
  if (
    overlay?.sourceId === 'ais-live-vessels' &&
    overlay.entryId?.startsWith('vessel:') &&
    !overlay.entryId.startsWith('vessel:unkeyed:')
  ) {
    identity = {
      layerId: 'ais-live-vessels',
      id: overlay.entryId.slice(7),
      label: overlay.entry?.title,
    };
  } else if (overlay?.sourceId === 'tracked') {
    const separator = overlay.entryId?.indexOf(':') ?? -1;
    const layerId = separator > 0 ? overlay.entryId.slice(0, separator) : null;
    if (layerId && dataManager?.layers.has(layerId))
      identity = {
        layerId,
        id: overlay.entryId.slice(separator + 1),
        label: overlay.entry?.title,
      };
  }
  identity ??= resolvePickedContext(hit, { dataManager });
  if (!identity && overlay?.entry?.interactive) {
    const layerId = {
      'bhote-koshi-locator-callout': 'bhote-koshi-locator',
      'bhote-koshi-witnesses': 'bhote-koshi-2026',
    }[overlay.sourceId];
    if (layerId && dataManager.isEnabled(layerId))
      return {
        id: overlay.entryId,
        layerId,
        title: overlay.entry.title,
        source: dataManager.layers.get(layerId)?.name || layerId,
        description: overlay.entry.details?.join(' · '),
        sourceAction: overlay.entry.activate,
      };
  }
  if (identity && !dataManager?.isEnabled(identity.layerId)) return null;
  if (!identity || identity.layerId === 'healthscope-source-points')
    return null;
  const layer = dataManager?.layers.get(identity.layerId);
  return {
    id: identity.id,
    title: identity.label,
    source: layer?.name ?? identity.layerId,
    layerId: identity.layerId,
    identity,
  };
}

/** A source's own point this near the click is the symbol clicked, in pixels. */
const SYMBOL_PX = 40;

/**
 * Where the map should turn to for a click on a feature: its own point where
 * it was clicked, or the ground clicked on a long line or a wide area.
 */
export function placeOfClick(descriptor, position, query, ground) {
  if (descriptor.at) return descriptor.at;
  const { lon, lat } = descriptor.identity ?? {};
  if (Number.isFinite(lon) && Number.isFinite(lat)) {
    const drawn = query?.project?.(fromDegrees(lon, lat));
    if (
      drawn &&
      Math.hypot(drawn.x - position.x, drawn.y - position.y) <= SYMBOL_PX
    )
      return { lon, lat };
  }
  return ground?.() ?? null;
}

export function installLinkedFeatures(viewer, dataManager, eventMap) {
  const input = inputFor(viewer),
    query = findQuery(viewer),
    canvas = canvasOf(viewer);
  const store = useEntityCardStore(applicationPinia());
  let timer, expireTimer, centerTimer, hoverHit, hoverPosition;
  state.hosted = true;
  function clearHover() {
    clearTimeout(timer);
    clearTimeout(expireTimer);
    state.hover = null;
  }
  function resolve(hit, position, clickEvent) {
    const overlay =
      (clickEvent && clickCard(clickEvent)) ??
      hitTestWorldOverlay(position?.x, position?.y);
    return describeLinkedFeature(
      overlay ? { id: overlay.entryId, meta: overlay.entry, overlay } : hit,
      position,
      dataManager,
      eventMap,
      clickEvent,
    );
  }
  /**
   * After the click's own work: what it opens can cover part of the map, and
   * another handler may have set off for somewhere else.
   */
  function center(place) {
    clearTimeout(centerTimer);
    if (!place || !eventMap?.center) return;
    centerTimer = setTimeout(() => {
      // An aircraft or ship being followed comes to the middle by itself.
      if (!isFollowing(viewer)) eventMap.center(place);
    }, SETTLE_MS);
  }
  function open(descriptor) {
    if (state.hover?.descriptor === descriptor)
      descriptor = resolve(hoverHit, hoverPosition);
    clearHover();
    if (
      !descriptor ||
      (descriptor.layerId && !dataManager.isEnabled(descriptor.layerId))
    )
      return;
    if (descriptor.identity) {
      state.selected = null;
      store.select(descriptor.identity, { follow: false });
    } else if (descriptor.dedicated) {
      state.selected = null;
      store.clear();
      descriptor.open?.();
    } else {
      store.clear();
      state.selected = descriptor;
    }
    state.revision++;
  }
  // From the card shown over a feature under the pointer.
  state.open = (descriptor) => {
    const place =
      descriptor &&
      hoverPosition &&
      placeOfClick(descriptor, hoverPosition, query, () =>
        pickGroundPosition(viewer, hoverPosition),
      );
    open(descriptor);
    center(place);
  };
  const off = [
    input.onPointer('move', ({ endPosition, pickPosition }) => {
      clearTimeout(timer);
      if (!isPointerFree()) return clearHover();
      timer = setTimeout(() => {
        let descriptor, candidateHit;
        try {
          candidateHit = query?.pick(pickPosition.x, pickPosition.y, {
            purpose: 'hover',
          });
          descriptor = resolve(candidateHit, endPosition);
        } catch {
          descriptor = null;
        }
        if (!descriptor) {
          // Give the pointer time to cross the small gap into the interactive card.
          clearTimeout(expireTimer);
          expireTimer = setTimeout(() => {
            const popup = document.querySelector('.hs-feature-popover');
            if (
              !popup ||
              (!popup.contains(document.activeElement) &&
                !popup.matches(':hover'))
            )
              state.hover = null;
          }, 350);
          return;
        }
        clearTimeout(expireTimer);
        hoverHit = candidateHit;
        hoverPosition = endPosition;
        const rect = canvas.getBoundingClientRect();
        state.hover = {
          descriptor,
          x: endPosition.x + rect.left,
          y: endPosition.y + rect.top,
        };
      }, 120);
    }),
    input.onClick((event) => {
      clearHover();
      if (document.body.classList.contains('cockpit-mode')) return;
      if (!isTrackingSelectionGesture(event.gesture)) return;
      const descriptor = resolve(
        event.hit ?? event.drawHit,
        event.screenPosition,
        event,
      );
      if (descriptor)
        center(
          placeOfClick(descriptor, event.screenPosition, query, event.ground),
        );
      // Dedicated layers already select and handle overlap choices themselves.
      if (descriptor && !descriptor.dedicated) open(descriptor);
      else if (descriptor?.dedicated) {
        store.clear();
        state.selected = null;
      } else if (event.surface && isTrackingClickGesture(event.gesture)) {
        store.clear();
        state.selected = null;
      }
    }),
    findCamera(viewer)?.on('moveStart', clearHover),
  ];
  const escape = (event) => {
    if (event.key === 'Escape') clearHover();
  };
  document.addEventListener('keydown', escape);
  const check = setInterval(() => {
    if (state.hover) {
      const descriptor = resolve(hoverHit, hoverPosition);
      state.hover = descriptor ? { ...state.hover, descriptor } : null;
    }
    for (const key of ['hover', 'selected']) {
      const value = key === 'hover' ? state.hover?.descriptor : state.selected;
      if (
        (value?.layerId && !dataManager.isEnabled(value.layerId)) ||
        value?.isCurrent?.() === false
      )
        state[key] = null;
    }
  }, 500);
  return () => {
    clearHover();
    clearTimeout(centerTimer);
    clearInterval(check);
    off.forEach((fn) => fn?.());
    document.removeEventListener('keydown', escape);
    state.selected = null;
    state.hosted = false;
    state.open = null;
  };
}
