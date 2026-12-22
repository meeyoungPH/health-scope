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
