import { createStandaloneApplication } from './standalone/application.js';
import { describeError } from './standalone/errors.js';
import { setMessageOverrides, t } from './i18n/index.js';
import { PHOTON_SETTING as photonSetting } from './search/photonSetting.js';

const localPilot =
  import.meta.env.DEV &&
  ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) &&
  // The original globe interface stays at ?healthscope=0.
  new URLSearchParams(location.search).get('healthscope') !== '0';

if (localPilot) {
  setMessageOverrides({
    en: {
      'Search places, layers and things on the map, or ask GEV':
        'Search places, layers and things on the map, or ask HealthScope',
      'Search places, layers, flights… or ask GEV  ·  > for commands':
        'Search places, layers, flights… or ask HealthScope  ·  > for commands',
      'Talk to GEV': 'Talk to HealthScope',
      'Ask GEV: “{query}”': 'Ask HealthScope: “{query}”',
      'Ask GEV about {name}': 'Ask HealthScope about {name}',
    },
  });
}

const application = createStandaloneApplication({
  googleApiKey: import.meta.env.GOOGLE_MAPS_API_KEY,
  cesiumToken: import.meta.env.CESIUM_ION_TOKEN,
  geospatial:
    photonSetting === undefined ? {} : { endpoints: { photon: photonSetting } },
  allowQaRegistration: import.meta.env.DEV,
  quietStartup: localPilot,
  healthScopePilot: localPilot,
});

const started = application.start();
started.catch((error) => {
  console.error("God's Eye View initialization failed:", error);
  const loaderStatus = document.querySelector('#loading-screen .loader-status');
  loaderStatus.textContent = t('Error: {message}', {
    message: describeError(error),
  });
  loaderStatus.style.color = '#ff4444';
});

if (localPilot) {
  import('./healthscope/localPilot.js')
    .then(({ mountLocalPilot }) => mountLocalPilot(application, started))
    .catch((error) =>
      console.error('Local HealthScope pilot failed to load:', error),
    );
}

export { application };
