/**
 * Keep browser settings saved before the app was renamed HealthScope. Imported
 * first in `src/main.js`, because other modules read their settings on load.
 */

/** The storage prefix of the app's former name: the one place it remains. */
const FORMER_PREFIX = 'godsEyeView.';
const PREFIX = 'healthScope.';

/**
 * Move every setting under the former prefix to the current one. A setting
 * already saved under the current name wins.
 * @param {Storage} storage
 */
export function renameStoredSettings(storage) {
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
  for (const key of keys) {
    if (!key?.startsWith(FORMER_PREFIX)) continue;
    const renamed = PREFIX + key.slice(FORMER_PREFIX.length);
    const value = storage.getItem(key);
    // Removed first: a large saved scene may not fit in storage twice.
    storage.removeItem(key);
    if (storage.getItem(renamed) !== null) continue;
    try {
      storage.setItem(renamed, value);
    } catch (error) {
      storage.setItem(key, value);
      throw error;
    }
  }
}

try {
  if (globalThis.window?.localStorage)
    renameStoredSettings(window.localStorage);
} catch (error) {
  console.warn('Saved settings could not be carried over:', error);
}
