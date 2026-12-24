import './storageRename.js';
import { createStandaloneApplication } from './standalone/application.js';
import { describeError } from './standalone/errors.js';
import { t } from './i18n/index.js';
import { PHOTON_SETTING as photonSetting } from './search/photonSetting.js';

const localPilot =
  import.meta.env.DEV &&
  ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) &&
  // The original globe interface stays at ?healthscope=0.
  new URLSearchParams(location.search).get('healthscope') !== '0';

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
  console.error('HealthScope initialization failed:', error);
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
