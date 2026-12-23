/**
 * The box to fly to so an area lands in the open part of the map: right of
 * the dashboard and above the search field, not behind them.
 */

/** Wider or taller than this, the globe's curve matters more than the panel. */
const MAX_SPAN_DEG = 25;

/** Where the map is uncovered, in pixels, or null when nothing covers it. */
function openMap() {
  const width = globalThis.innerWidth;
  const height = globalThis.innerHeight;
  const panel = globalThis.document
    ?.querySelector('.healthscope')
    ?.getBoundingClientRect();
  if (!(width > 0 && height > 0) || !panel) return null;
  // On a phone the dashboard is a sheet at the bottom, not a side panel.
  if (panel.right > width * 0.6) return null;
  const search = document
    .getElementById('gev-omnibar')
    ?.getBoundingClientRect();
  const bottom = search?.top > height / 2 ? search.top : height;
  return { width, height, left: Math.max(0, panel.right), bottom };
}

/** Land farther than this from the rest of a country is not framed with it. */
const FAR_DEG = 20;

/**
 * The box around a country's main land: France without French Guiana, but the
 * United States with Alaska and Hawaii. Its outline still shows every part.
 * @param {number[][][][]} polygons largest first, `[lon, lat]` rings
 * @returns {number[]} `[west, south, east, north]` in degrees
 */
export function mainBox(polygons) {
  const reference = polygons[0][0][0][0];
  let rest = polygons.map(([outer]) => {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [lon, lat] of outer) {
      const x = lon - 360 * Math.round((lon - reference) / 360);
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], lat);
      box[2] = Math.max(box[2], x);
      box[3] = Math.max(box[3], lat);
    }
    return box;
  });
  const main = rest.shift();
  const near = (box) =>
    box[0] - main[2] <= FAR_DEG &&
    main[0] - box[2] <= FAR_DEG &&
    box[1] - main[3] <= FAR_DEG &&
    main[1] - box[3] <= FAR_DEG;
  // Each part taken in can bring the next one near.
  for (let found = true; found;) {
    found = false;
    rest = rest.filter((box) => {
      if (!near(box)) return true;
      main[0] = Math.min(main[0], box[0]);
      main[1] = Math.min(main[1], box[1]);
      main[2] = Math.max(main[2], box[2]);
      main[3] = Math.max(main[3], box[3]);
      found = true;
      return false;
    });
  }
  return main;
}

/**
 * @param {number[]} bbox `[west, south, east, north]` in degrees
 * @param {{width: number, height: number, left: number, bottom: number}|null} [open]
 * @returns {number[]} the box, widened to the whole screen around it
 */
export function frameInOpenMap(bbox, open = openMap()) {
  const [west, south, east, north] = bbox;
  if (!open || east - west > MAX_SPAN_DEG || north - south > MAX_SPAN_DEG)
    return bbox;
  const lat = (south + north) / 2;
  const shrink = Math.max(0.05, Math.cos((lat * Math.PI) / 180));
  // Degrees of latitude a pixel covers once the area fits the open part.
  const scale = Math.max(
    ((east - west) * shrink) / (open.width - open.left),
    (north - south) / open.bottom,
  );
  const across = scale / shrink;
  const x = (open.left + open.width) / 2;
  const y = open.bottom / 2;
  const lon = (west + east) / 2;
  return [
    lon - x * across,
    Math.max(-89, lat - (open.height - y) * scale),
    lon + (open.width - x) * across,
    Math.min(89, lat + y * scale),
  ];
}
