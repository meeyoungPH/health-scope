import { createApp, h, shallowRef, watch } from 'vue';
import { createEventMap } from './countryContext.js';
import { searchedAreaState } from './searchedAreaState.js';
import { stateBoundariesState } from './stateBoundariesState.js';
import LocalPilot from './LocalPilot.vue';
import MapTools from './MapTools.vue';
import { installMapTools } from './mapTools.js';
import { applicationPinia } from '../ui/vueRuntime.js';
import { applicationI18n } from '../ui/i18n.js';
import { installLinkedFeatures } from './linkedFeatures.js';
import { findGlobe, rendererOf } from '../render/rendererOf.js';
import { screenDensity } from './iconArt.js';
import { setScopeMaskAvailable } from '../scopeMask.js';
import { useGlobeActionsStore } from '../ui/stores/globeActions.js';

/**
 * Offer the globe actions' Flat map / Globe button when the renderer can
 * draw a flat map, and answer it.
 * @param {import('../render/contract/globe').GlobePort | null} globe
 * @returns {(() => void) | undefined} Stop offering it.
 */
export function offerFlatMap(
  globe,
  store = useGlobeActionsStore(applicationPinia()),
) {
  if (typeof globe?.setFlat !== 'function') return undefined;
  const token = store.connect({
    flat: () => {
      globe.setFlat(!globe.isFlat());
      store.publishFlatMap(globe.isFlat());
    },
  });
  store.publishFlatMap(globe.isFlat());
  return () => {
    if (store.owns(token, 'flat')) store.publishFlatMap(null);
    store.detach(token);
  };
}

/**
 * Draw the map at the screen's own pixels. Left alone it is drawn at one
 * pixel for each CSS pixel and stretched, which leaves symbols and names
 * grainy on a display scaled to 150%.
 * @param {{ set?: (settings: object) => unknown } | null | undefined} quality
 * @returns {() => void} Stop following the screen.
 */
export function drawAtScreenDensity(quality) {
  let screen;
  const update = () => {
    screen?.removeEventListener('change', update);
    quality?.set?.({ pixelRatio: screenDensity() });
    // Another display or browser zoom changes it, once per query.
    screen = globalThis.matchMedia?.(
      `(resolution: ${globalThis.devicePixelRatio}dppx)`,
    );
    screen?.addEventListener('change', update);
  };
  update();
  return () => screen?.removeEventListener('change', update);
}

/** The list can load even while the renderer is initializing or unavailable. */
export function mountLocalPilot(application, started) {
  const title = document.title;
  document.title = 'HealthScope layer dashboard';
  document.body.classList.add('healthscope-local');
  // The map fills the screen, without the dark ring around its edges.
  setScopeMaskAvailable(false);
  const host = document.createElement('div');
  document.body.append(host);
  const mapContext = shallowRef(null);
  const mapUnavailable = shallowRef(false);
  const view = createApp({
    render: () => [
      h(LocalPilot, {
        mapContext: mapContext.value,
        mapUnavailable: mapUnavailable.value,
      }),
      h(MapTools),
    ],
  });
  view.use(applicationPinia()).use(applicationI18n());
  view.mount(host);
  let stopLinkedFeatures;
  let stopBoundaryVisibility;
  let stopFlatMap;
  let stopMapTools;
  let stopSearchedArea;
  let stopDensity;
  // Keep the compact dashboard and status messages above the search results.
  const omnibar = document.getElementById('gev-omnibar');
  const inputEvents = new AbortController();
  const options = { capture: true, signal: inputEvents.signal };
  let dashboardPointer = null;
  let releaseFrame;
  const updateSearchHeight = () => {
    // Search blurs on pointerdown. Leave the target in place through its click.
    if (!omnibar || dashboardPointer !== null) return;
    const height = Math.ceil(omnibar.getBoundingClientRect().height);
    document.body.style.setProperty('--hs-search-height', `${height}px`);
  };
  host.addEventListener(
    'pointerdown',
    (event) => {
      if (event.isPrimary && omnibar?.contains(document.activeElement)) {
        cancelAnimationFrame(releaseFrame);
        dashboardPointer = event.pointerId;
      }
    },
    options,
  );
  const releaseDashboardPointer = (event) => {
    if (event.type !== 'blur' && event.pointerId !== dashboardPointer) return;
    cancelAnimationFrame(releaseFrame);
    releaseFrame = requestAnimationFrame(() => {
      dashboardPointer = null;
      updateSearchHeight();
    });
  };
  window.addEventListener('pointerup', releaseDashboardPointer, options);
  window.addEventListener('pointercancel', releaseDashboardPointer, options);
  window.addEventListener('blur', releaseDashboardPointer, {
    signal: inputEvents.signal,
  });
  const trackOmnibar =
    omnibar && typeof ResizeObserver === 'function'
      ? new ResizeObserver(updateSearchHeight)
      : null;
  trackOmnibar?.observe(omnibar);
  const stop = application.subscribe(({ status }) => {
    if (status === 'destroying') {
      inputEvents.abort();
      cancelAnimationFrame(releaseFrame);
      trackOmnibar?.disconnect();
      document.body.style.removeProperty('--hs-search-height');
      view.unmount();
      stopLinkedFeatures?.();
      stopBoundaryVisibility?.();
      stopFlatMap?.();
      stopMapTools?.();
      stopSearchedArea?.();
      stopDensity?.();
      mapContext.value?.dispose();
      host.remove();
      document.title = title;
      document.body.classList.remove('healthscope-local');
      setScopeMaskAvailable(true);
      stop();
    }
  });
  started
    .then(({ scene, controls, data }) => {
      if (application.getState().status !== 'ready') return;
      mapContext.value = createEventMap(scene.viewer, controls.styleManager);
      stopBoundaryVisibility = watch(
        () => stateBoundariesState.enabled,
        (enabled) => mapContext.value.setBoundaryOutlinesVisible(!enabled),
        { immediate: true, flush: 'sync' },
      );
      stopSearchedArea = watch(
        () => searchedAreaState.area ?? searchedAreaState.countedArea,
        (area) => mapContext.value.setSearchedArea(area),
        { immediate: true },
      );
      stopLinkedFeatures = installLinkedFeatures(
        scene.viewer,
        data.dataManager,
        mapContext.value,
      );
      stopDensity = drawAtScreenDensity(rendererOf(scene.viewer)?.quality);
      // Sharpening is for photos: it breaks up small symbols and names.
      controls.styleManager._setSharpenEnabled?.(false);
      const globe = findGlobe(scene.viewer);
      // Stars behind the globe compete with the event symbols on it.
      globe?.sky?.set({ stars: false, milkyWay: 0 });
      stopFlatMap = offerFlatMap(globe);
      stopMapTools = installMapTools({
        viewer: scene.viewer,
        globe,
        basemap: scene.mapStackController,
      });
    })
    .catch(() => {
      mapUnavailable.value = true;
    });
}
