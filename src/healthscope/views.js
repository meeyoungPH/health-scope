/** The four ways into the same data, named by what each one shows. */
export const VIEWS = Object.freeze([
  { id: 'threats', label: 'All threats' },
  { id: 'conditions', label: 'My conditions' },
  { id: 'place', label: 'One place' },
  { id: 'abroad', label: 'Outside the US' },
]);

const VIEW_KEY = 'healthscope.view';
const PLACE_KEY = 'healthscope.place';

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

/** The wording that finds the last place again. */
export const lastPlace = (storage) => read(storage, PLACE_KEY);
export const keepPlace = (storage, place) =>
  write(storage, PLACE_KEY, place?.searchQuery ?? place?.label ?? '');
