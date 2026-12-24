import assert from 'node:assert/strict';
import test from 'node:test';
import { renameStoredSettings } from './storageRename.js';

function fakeStorage(entries, { refuse } = {}) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (key) => map.get(key) ?? null,
    removeItem: (key) => map.delete(key),
    setItem(key, value) {
      if (key === refuse) throw new Error('QuotaExceededError');
      map.set(key, value);
    },
  };
}

test('settings saved under the former name move to the current name', () => {
  const storage = fakeStorage({
    'godsEyeView.voiceCost.tier': 'mini',
    'godsEyeView.sceneProject.v2': '{"scenes":[]}',
    'gev:layer-state:v1': 'kept',
  });
  renameStoredSettings(storage);
  assert.deepEqual(Object.fromEntries(storage.map), {
    'gev:layer-state:v1': 'kept',
    'healthScope.voiceCost.tier': 'mini',
    'healthScope.sceneProject.v2': '{"scenes":[]}',
  });
});

test('a setting already saved under the current name wins', () => {
  const storage = fakeStorage({
    'godsEyeView.viewSky': 'old',
    'healthScope.viewSky': 'new',
  });
  renameStoredSettings(storage);
  assert.deepEqual(Object.fromEntries(storage.map), {
    'healthScope.viewSky': 'new',
  });
});

test('a setting that cannot be written stays under its former name', () => {
  const storage = fakeStorage(
    { 'godsEyeView.sceneProject.v2': 'scenes' },
    { refuse: 'healthScope.sceneProject.v2' },
  );
  assert.throws(() => renameStoredSettings(storage), /Quota/);
  assert.equal(storage.getItem('godsEyeView.sceneProject.v2'), 'scenes');
});
