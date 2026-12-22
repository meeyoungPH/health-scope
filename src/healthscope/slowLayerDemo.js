const LAYER_ID = 'air-quality';
const DELAY_SECONDS = 45;

/** The demo runs only on the dev server, and only when the URL asks. */
export function slowLayerDemoEnabled(location) {
  return Boolean(import.meta.env?.DEV) && slowLayerDemoRequested(location);
}

export function slowLayerDemoRequested({ hostname, search }) {
  const params = new URLSearchParams(search);
  return (
    ['localhost', '127.0.0.1', '[::1]'].includes(hostname) &&
    params.get('healthscope') === '1' &&
    params.get('healthscopeSlowLayer') === '1'
  );
}

function waitForDelay(signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, DELAY_SECONDS * 1000);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', abort, { once: true });
  });
}

/** Delay the existing layer only when its normal enable path asks it to load. */
export function installSlowLayerDemo({ catalog, document, signal, defer }) {
  const layer = catalog.get(LAYER_ID);
  if (!layer) return;
  const originalInit = layer.init;
  const notice = document.createElement('div');
  notice.id = 'healthscope-slow-layer-status';
  notice.setAttribute('role', 'status');
  document.body.append(notice);
  notice.textContent = 'Simulation ready. Enable Air quality to start.';

  let waitingForLayer = false;
  let unsubscribe;
  async function delayedInit(...args) {
    const intentSignal = args[1]?.signal;
    const delaySignal = intentSignal
      ? AbortSignal.any([signal, intentSignal])
      : signal;
    waitingForLayer = true;
    notice.textContent = `Simulation: Air quality layer delayed for ${DELAY_SECONDS} seconds`;
    await waitForDelay(delaySignal);
    delaySignal.throwIfAborted();
    notice.textContent = 'Simulation delay complete. Loading air quality data…';
    return originalInit.apply(this, args);
  }
  layer.init = delayedInit;
  defer(() => {
    unsubscribe?.();
    if (layer.init === delayedInit) layer.init = originalInit;
    notice.remove();
  });

  return (dataManager) => {
    unsubscribe = dataManager.subscribe((change) => {
      if (!waitingForLayer || change.layerId !== LAYER_ID) return;
      const message = {
        visibility: change.enabled ? 'Air quality layer loaded.' : undefined,
        'visibility-cancelled': 'Air quality layer loading cancelled.',
        'visibility-failed': 'Air quality layer failed to load.',
      }[change.type];
      if (!message) return;
      waitingForLayer = false;
      notice.textContent = `Simulation: ${message}`;
    });
  };
}
