/** The ways into the same data, named by what each one shows. */
export const VIEWS = Object.freeze([
  { id: 'places', label: 'Threats by place' },
  { id: 'conditions', label: 'My conditions' },
]);

/** How much of the world the threats cover before a place is chosen. */
export const REACHES = Object.freeze([
  { id: 'all', label: 'Everywhere' },
  { id: 'us', label: 'US only' },
  { id: 'abroad', label: 'Outside the US' },
]);

const VIEW_KEY = 'healthscope.view';
const PLACE_KEY = 'healthscope.place';
const REACH_KEY = 'healthscope.reach';
/** Views kept by an earlier version that covered the whole world. */
const WORLD_VIEWS = ['threats', 'abroad'];

function read(storage, key) {
  try {
    return storage?.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function write(storage, key, value) {
  try {
    if (value) storage?.setItem(key, value);
    else storage?.removeItem(key);
  } catch {
    // A browser that keeps nothing opens on the first view next time.
  }
}

/** The browser's own store, or null where it is turned off. */
export function browserStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The view used last, so each reader comes back to their own. */
export const lastView = (storage) =>
  VIEWS.find(({ id }) => id === read(storage, VIEW_KEY))?.id ?? VIEWS[0].id;
export const keepView = (storage, id) => write(storage, VIEW_KEY, id);

/** The wording that finds the last place again; empty for the whole world. */
export const lastPlace = (storage) =>
  WORLD_VIEWS.includes(read(storage, VIEW_KEY)) ? '' : read(storage, PLACE_KEY);
export const keepPlace = (storage, place) =>
  write(storage, PLACE_KEY, place?.searchQuery ?? place?.label ?? '');

export const lastReach = (storage) =>
  REACHES.find(({ id }) => id === read(storage, REACH_KEY))?.id ??
  (read(storage, VIEW_KEY) === 'abroad' ? 'abroad' : REACHES[0].id);
export const keepReach = (storage, id) => write(storage, REACH_KEY, id);
