/**
 * Drugs in shortage now, from the FDA (openFDA, no key, updated daily). The
 * list is national: it does not say where in the country a drug is short.
 */
const URL_BASE = 'https://api.fda.gov/drug/shortages.json';
/** openFDA's most records per answer. */
const PAGE = 1000;
const MAX_PAGES = 5;
/** Past this the FDA's list says nothing about now. */
const CURRENT_MS = 7 * 24 * 60 * 60_000;

/** "10/20/2026" as "2026-10-20", or null. */
function isoDay(value) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value ?? '');
  return match ? `${match[3]}-${match[1]}-${match[2]}` : null;
}

/**
 * FDA lists every package of a drug on its own; a drug counts once here, with
 * the newest update among its packages.
 * @param {{ signal?: AbortSignal, fetchImpl?: typeof fetch, now?: () => number }} [options]
 * @returns {Promise<{ count: number, items: Array<{ name: string, updated: string|null }>, updatedAt: string }>}
 *   `updatedAt` is the day FDA last updated the list. Rejects when the FDA
 *   cannot be read, or its list is more than a week old.
 */
export async function loadDrugShortages({
  signal,
  fetchImpl = (...args) => globalThis.fetch(...args),
  now = Date.now,
} = {}) {
  const drugs = new Map();
  let updatedAt = null;
  let read = 0;
  let total = Infinity;
  for (let page = 0; read < total; page++) {
    if (page === MAX_PAGES) throw new Error('FDA shortage list is too long');
    const response = await fetchImpl(
      `${URL_BASE}?search=status:Current&limit=${PAGE}&skip=${read}`,
      { signal, credentials: 'omit', referrerPolicy: 'no-referrer' },
    );
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { meta, results } = await response.json();
    total = meta?.results?.total;
    updatedAt = meta?.last_updated;
    if (!Number.isInteger(total) || !Array.isArray(results) || !results.length)
      throw new Error('not the FDA shortage list');
    read += results.length;
    for (const { generic_name, update_date } of results) {
      const name = String(generic_name ?? '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const updated = isoDay(update_date);
      const known = drugs.get(key);
      if (!known) drugs.set(key, { name, updated });
      else if (updated && (!known.updated || updated > known.updated))
        known.updated = updated;
    }
  }
  if (!(now() - Date.parse(updatedAt) <= CURRENT_MS))
    throw new Error('FDA shortage list is out of date');
  const items = [...drugs.values()].sort((a, b) =>
    a.name.localeCompare(b.name, 'en'),
  );
  return { count: items.length, items, updatedAt };
}
